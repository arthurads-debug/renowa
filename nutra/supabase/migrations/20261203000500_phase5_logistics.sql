-- =====================================================================
-- Nutra · Fase 5 · Logística (parte interna, sem Paylog)
-- Código de rastreio e transportadora no pedido, eventos de rastreio lançados pela equipe,
-- ocorrências e devoluções com estados próprios. Quando a Paylog for conectada, os eventos
-- passam a chegar com source = 'paylog' na mesma tabela.
-- =====================================================================

alter table public.orders
  add column carrier text check (carrier is null or length(trim(carrier)) between 2 and 60),
  add column tracking_code text check (tracking_code is null or tracking_code ~ '^[A-Za-z0-9-]{4,40}$'),
  add column posted_at timestamptz,
  add column last_tracking_at timestamptz;
create index orders_logistics on public.orders (organization_id, logistics_status) where commercial_status = 'confirmed';

-- Data de postagem registrada na transição para "postado"
create or replace function private.orders_logistics_dates() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.logistics_status = 'posted' and old.logistics_status <> 'posted' and new.posted_at is null then
    new.posted_at := now();
  end if;
  if new.logistics_status is distinct from old.logistics_status then
    new.last_tracking_at := greatest(coalesce(new.last_tracking_at, now()), now());
  end if;
  return new;
end $$;
create trigger orders_logistics_dates before update on public.orders
  for each row execute function private.orders_logistics_dates();

-- ---------------------------------------------------------------------
-- Eventos de rastreio (histórico do envio)
-- ---------------------------------------------------------------------
create table public.tracking_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  order_id uuid not null,
  description text not null check (length(trim(description)) between 2 and 300),
  location text check (location is null or length(location) <= 120),
  source text not null default 'manual' check (source in ('manual', 'paylog')),
  occurred_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete cascade
);
create index tracking_events_order on public.tracking_events (order_id, occurred_at desc);

-- ---------------------------------------------------------------------
-- Ocorrências
-- ---------------------------------------------------------------------
create table public.logistics_incidents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  order_id uuid not null,
  kind text not null check (kind in ('address_issue', 'recipient_absent', 'refused', 'damaged', 'lost', 'delayed', 'other')),
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved', 'canceled')),
  description text not null check (length(trim(description)) between 2 and 2000),
  resolution text check (resolution is null or length(resolution) <= 2000),
  assignee_user_id uuid references public.profiles(id),
  due_at timestamptz,
  opened_by uuid references public.profiles(id) default auth.uid(),
  opened_at timestamptz not null default now(),
  resolved_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete cascade
);
create unique index incidents_one_active on public.logistics_incidents (order_id) where status in ('open', 'in_progress');
create index incidents_org_status on public.logistics_incidents (organization_id, status, opened_at desc);
create trigger incidents_touch before update on public.logistics_incidents for each row execute function private.touch_updated_at();
create trigger incidents_audit after insert or update or delete on public.logistics_incidents
  for each row execute function private.audit_emit('logistics.incident');

-- ---------------------------------------------------------------------
-- Devoluções
-- ---------------------------------------------------------------------
create table public.order_returns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  order_id uuid not null,
  reason text not null check (reason in ('refused', 'not_found', 'customer_request', 'damaged', 'wrong_item', 'other')),
  status text not null default 'requested' check (status in ('requested', 'in_transit', 'received', 'closed', 'canceled')),
  outcome text check (outcome is null or outcome in ('restocked', 'discarded', 'resent', 'refunded')),
  notes text check (notes is null or length(notes) <= 2000),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  received_at timestamptz,
  closed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  check (status <> 'closed' or outcome is not null),
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete cascade
);
create unique index returns_one_active on public.order_returns (order_id) where status not in ('closed', 'canceled');
create index returns_org_status on public.order_returns (organization_id, status, created_at desc);
create trigger returns_touch before update on public.order_returns for each row execute function private.touch_updated_at();
create trigger returns_audit after insert or update or delete on public.order_returns
  for each row execute function private.audit_emit('logistics.return');

-- ---------------------------------------------------------------------
-- RLS: leitura com logistics.read; escrita só pelas funções abaixo
-- ---------------------------------------------------------------------
alter table public.tracking_events enable row level security;
alter table public.logistics_incidents enable row level security;
alter table public.order_returns enable row level security;
create policy trk_select on public.tracking_events for select to authenticated
  using (private.has_permission(organization_id, 'logistics.read') or private.has_permission(organization_id, 'orders.read'));
create policy inc_select on public.logistics_incidents for select to authenticated using (private.has_permission(organization_id, 'logistics.read'));
create policy ret_select on public.order_returns for select to authenticated using (private.has_permission(organization_id, 'logistics.read'));
revoke insert, update, delete on public.tracking_events, public.logistics_incidents, public.order_returns from anon, authenticated;

-- Pedido confirmado da organização (trava a linha)
create or replace function private.logistics_order(p_org uuid, p_order uuid) returns public.orders
language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  if not private.has_permission(p_org, 'logistics.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order and organization_id = p_org for update;
  if o.id is null then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  if o.commercial_status <> 'confirmed' then raise exception 'o pedido precisa estar confirmado' using errcode = '23514'; end if;
  return o;
end $$;

-- Transportadora e código de rastreio
create or replace function public.set_tracking(p_org uuid, p_order uuid, p_carrier text, p_code text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.logistics_order(p_org, p_order);
  update public.orders set carrier = nullif(trim(p_carrier), ''), tracking_code = nullif(upper(trim(p_code)), '')
   where id = p_order;
end $$;

-- Evento de rastreio lançado pela equipe
create or replace function public.add_tracking_event(p_org uuid, p_order uuid, p_description text, p_location text default null,
  p_occurred_at timestamptz default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  eid bigint;
  at timestamptz := coalesce(p_occurred_at, now());
begin
  perform private.logistics_order(p_org, p_order);
  if at > now() + interval '5 minutes' then raise exception 'a data do evento não pode estar no futuro' using errcode = '23514'; end if;
  insert into public.tracking_events (organization_id, order_id, description, location, occurred_at)
  values (p_org, p_order, trim(p_description), nullif(trim(p_location), ''), at) returning id into eid;
  update public.orders set last_tracking_at = greatest(coalesce(last_tracking_at, at), at) where id = p_order;
  return eid;
end $$;

-- Abre ocorrência (opcionalmente marca o pedido como "Ocorrência")
create or replace function public.open_incident(p_org uuid, p_order uuid, p_kind text, p_description text,
  p_assignee uuid default null, p_due_at timestamptz default null, p_mark_order boolean default true) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  iid uuid;
begin
  o := private.logistics_order(p_org, p_order);
  if p_assignee is not null and not private.is_active_member(p_org, p_assignee) then
    raise exception 'responsável não é membro ativo da organização' using errcode = '23514';
  end if;
  if exists (select 1 from public.logistics_incidents where order_id = p_order and status in ('open', 'in_progress')) then
    raise exception 'este pedido já tem uma ocorrência em aberto' using errcode = '23505';
  end if;
  insert into public.logistics_incidents (organization_id, order_id, kind, description, assignee_user_id, due_at)
  values (p_org, p_order, p_kind, trim(p_description), p_assignee, p_due_at) returning id into iid;
  if p_mark_order and o.logistics_status <> 'incident'
     and exists (select 1 from public.order_transitions where axis = 'logistics' and from_status = o.logistics_status and to_status = 'incident') then
    perform public.order_transition(p_org, p_order, 'logistics', 'incident', 'Ocorrência aberta');
  end if;
  if p_assignee is not null and p_assignee is distinct from auth.uid() then
    perform private.notify(p_org, p_assignee, 'logistics.incident', 'Ocorrência no pedido #' || o.number, left(trim(p_description), 200), '/ocorrencias');
  end if;
  return iid;
end $$;

create or replace function public.update_incident(p_org uuid, p_id uuid, p_status text, p_resolution text default null,
  p_assignee uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.logistics_incidents;
begin
  if not private.has_permission(p_org, 'logistics.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into i from public.logistics_incidents where id = p_id and organization_id = p_org for update;
  if i.id is null then raise exception 'ocorrência não encontrada' using errcode = 'P0002'; end if;
  if not ((i.status = 'open' and p_status in ('open', 'in_progress', 'resolved', 'canceled'))
       or (i.status = 'in_progress' and p_status in ('in_progress', 'resolved', 'canceled'))) then
    raise exception 'ocorrência já encerrada' using errcode = '23514';
  end if;
  if p_status = 'resolved' and coalesce(trim(p_resolution), '') = '' then
    raise exception 'descreva como a ocorrência foi resolvida' using errcode = '23514';
  end if;
  if p_assignee is not null and not private.is_active_member(p_org, p_assignee) then
    raise exception 'responsável não é membro ativo da organização' using errcode = '23514';
  end if;
  update public.logistics_incidents set status = p_status,
    resolution = coalesce(nullif(trim(p_resolution), ''), resolution),
    assignee_user_id = coalesce(p_assignee, assignee_user_id),
    resolved_at = case when p_status in ('resolved', 'canceled') then now() else null end
   where id = p_id;
end $$;

-- Devoluções
create or replace function public.open_return(p_org uuid, p_order uuid, p_reason text, p_notes text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  rid uuid;
begin
  o := private.logistics_order(p_org, p_order);
  if exists (select 1 from public.order_returns where order_id = p_order and status not in ('closed', 'canceled')) then
    raise exception 'este pedido já tem uma devolução em andamento' using errcode = '23505';
  end if;
  insert into public.order_returns (organization_id, order_id, reason, notes)
  values (p_org, p_order, p_reason, nullif(trim(p_notes), '')) returning id into rid;
  if o.logistics_status not in ('returning', 'returned')
     and exists (select 1 from public.order_transitions where axis = 'logistics' and from_status = o.logistics_status and to_status = 'returning') then
    perform public.order_transition(p_org, p_order, 'logistics', 'returning', 'Devolução aberta');
  end if;
  return rid;
end $$;

create or replace function public.advance_return(p_org uuid, p_id uuid, p_to text, p_outcome text default null, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.order_returns;
  ostatus text;
begin
  if not private.has_permission(p_org, 'logistics.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into r from public.order_returns where id = p_id and organization_id = p_org for update;
  if r.id is null then raise exception 'devolução não encontrada' using errcode = 'P0002'; end if;
  if not ((r.status = 'requested' and p_to in ('in_transit', 'received', 'canceled'))
       or (r.status = 'in_transit' and p_to in ('received', 'canceled'))
       or (r.status = 'received' and p_to = 'closed')) then
    raise exception 'mudança de situação não permitida' using errcode = '23514';
  end if;
  if p_to = 'closed' and p_outcome is null then raise exception 'informe o destino da mercadoria' using errcode = '23514'; end if;
  update public.order_returns set status = p_to,
    outcome = coalesce(p_outcome, outcome),
    notes = case when nullif(trim(p_note), '') is null then notes else left(concat_ws(E'\n', notes, trim(p_note)), 2000) end,
    received_at = case when p_to = 'received' then now() else received_at end,
    closed_at = case when p_to in ('closed', 'canceled') then now() else closed_at end
   where id = p_id;
  if p_to = 'received' then
    select logistics_status into ostatus from public.orders where id = r.order_id;
    if ostatus = 'returning' then
      perform public.order_transition(p_org, r.order_id, 'logistics', 'returned', 'Devolução recebida');
    end if;
  end if;
end $$;

-- Painel da logística (calculado ao vivo)
create or replace function public.logistics_summary(p_org uuid, p_stalled_days integer default 5) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'logistics.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (
    with conf as (select * from public.orders where organization_id = p_org and commercial_status = 'confirmed')
    select jsonb_build_object(
      'by_status', (select coalesce(jsonb_object_agg(logistics_status, n), '{}'::jsonb) from (select logistics_status, count(*) n from conf group by 1) x),
      'in_route', (select count(*) from conf where logistics_status in ('posted', 'in_transit', 'out_for_delivery', 'awaiting_pickup')),
      'stalled', (select count(*) from conf where logistics_status not in ('delivered', 'returned')
                    and coalesce(last_tracking_at, posted_at, confirmed_at) < now() - make_interval(days => p_stalled_days)),
      'without_code', (select count(*) from conf where tracking_code is null and logistics_status not in ('awaiting_shipment', 'delivered', 'returned')),
      'delivered_30d', (select count(*) from conf where delivered_at > now() - interval '30 days'),
      'avg_delivery_days', (select round(avg(extract(epoch from delivered_at - confirmed_at)) / 86400, 1)
                              from conf where delivered_at > now() - interval '30 days'),
      'delivery_rate_30d', (select case when count(*) = 0 then null else round(100.0 * count(*) filter (where logistics_status = 'delivered') / count(*), 1) end
                              from conf where confirmed_at between now() - interval '40 days' and now() - interval '10 days'),
      'incidents_open', (select count(*) from public.logistics_incidents where organization_id = p_org and status in ('open', 'in_progress')),
      'incidents_overdue', (select count(*) from public.logistics_incidents where organization_id = p_org and status in ('open', 'in_progress') and due_at < now()),
      'returns_active', (select count(*) from public.order_returns where organization_id = p_org and status not in ('closed', 'canceled')),
      'stalled_days', p_stalled_days
    ));
end $$;

revoke execute on function public.set_tracking(uuid, uuid, text, text) from public, anon;
revoke execute on function public.add_tracking_event(uuid, uuid, text, text, timestamptz) from public, anon;
revoke execute on function public.open_incident(uuid, uuid, text, text, uuid, timestamptz, boolean) from public, anon;
revoke execute on function public.update_incident(uuid, uuid, text, text, uuid) from public, anon;
revoke execute on function public.open_return(uuid, uuid, text, text) from public, anon;
revoke execute on function public.advance_return(uuid, uuid, text, text, text) from public, anon;
revoke execute on function public.logistics_summary(uuid, integer) from public, anon;
grant execute on function public.set_tracking(uuid, uuid, text, text) to authenticated, service_role;
grant execute on function public.add_tracking_event(uuid, uuid, text, text, timestamptz) to authenticated, service_role;
grant execute on function public.open_incident(uuid, uuid, text, text, uuid, timestamptz, boolean) to authenticated, service_role;
grant execute on function public.update_incident(uuid, uuid, text, text, uuid) to authenticated, service_role;
grant execute on function public.open_return(uuid, uuid, text, text) to authenticated, service_role;
grant execute on function public.advance_return(uuid, uuid, text, text, text) to authenticated, service_role;
grant execute on function public.logistics_summary(uuid, integer) to authenticated, service_role;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema private to service_role;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.has_permission(uuid, text) to authenticated;
grant execute on function private.my_rank(uuid) to authenticated;
grant execute on function private.shares_org(uuid) to authenticated;
