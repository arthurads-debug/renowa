-- =====================================================================
-- Nutra · Etapas do pedido devolvidas para a Meta (API de Conversões para mensagens)
-- Além da compra (Purchase, na venda fechada, sem mudança), a Meta passa a saber o que aconteceu depois:
--   OrderShipped (enviado), OrderDelivered (entregue), OrderCanceled (cancelado ou frustrado) e
--   OrderReturned (devolvido ou estornado). Documentação: INTEGRATIONS.md, "Etapas do pedido".
-- Regras: só pedidos de conversa com clique de anúncio (ctwa_clid), fora da demonstração, e só depois que a
-- compra do mesmo pedido entrou na fila. Um evento de cada tipo por pedido (a Meta não deduplica).
-- Tabela própria: a fila de compras, a jornada e a demonstração continuam iguais.
-- =====================================================================

create table public.ad_order_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  order_id uuid not null,
  event_name text not null check (event_name in ('OrderShipped', 'OrderDelivered', 'OrderCanceled', 'OrderReturned')),
  status text not null default 'pending' check (status in ('pending', 'sent', 'waiting', 'failed', 'skipped')),
  reason text check (reason is null or length(reason) <= 600),
  event_time timestamptz not null default now(),
  attempts integer not null default 0,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id, event_name),
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete cascade
);
create index ad_order_events_org on public.ad_order_events (organization_id, created_at desc);
create index ad_order_events_retry on public.ad_order_events (status, updated_at) where status in ('pending', 'waiting', 'failed');
create trigger ad_order_events_touch before update on public.ad_order_events for each row execute function private.touch_updated_at();
alter table public.ad_order_events enable row level security;
create policy ad_order_events_select on public.ad_order_events for select to authenticated using (private.has_permission(organization_id, 'marketing.read'));
grant select on public.ad_order_events to authenticated;
grant all on public.ad_order_events to service_role;

-- Mudança de situação do pedido → qual evento da Meta (null = nenhum)
create or replace function private.capi_order_event_for(p_axis text, p_to text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_axis = 'logistics' and p_to = 'posted' then 'OrderShipped'
    when p_axis = 'logistics' and p_to = 'delivered' then 'OrderDelivered'
    when p_axis = 'logistics' and p_to = 'returned' then 'OrderReturned'
    when p_axis = 'commercial' and p_to = 'canceled' then 'OrderCanceled'
    when p_axis = 'financial' and p_to = 'frustrated' then 'OrderCanceled'
    when p_axis = 'financial' and p_to = 'refunded' then 'OrderReturned'
  end;
$$;

-- Serviço: coloca a etapa na fila (idempotente). Devolve o nome do evento ou o motivo de não entrar.
create or replace function public.capi_order_event_enqueue(p_org uuid, p_order uuid, p_axis text, p_to text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare ev text := private.capi_order_event_for(p_axis, p_to); o public.orders; v public.conversations; demo boolean; buy text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if ev is null then return jsonb_build_object('skip', 'etapa sem evento'); end if;
  select * into o from public.orders where id = p_order and organization_id = p_org;
  if o.id is null then return jsonb_build_object('skip', 'pedido não encontrado'); end if;
  select is_demo into demo from public.organizations where id = p_org;
  if demo then return jsonb_build_object('skip', 'organização de demonstração'); end if;
  if o.conversation_id is not null then select * into v from public.conversations where id = o.conversation_id and organization_id = p_org; end if;
  if v.id is null or v.ad_ctwa_clid is null then return jsonb_build_object('skip', 'pedido sem clique de anúncio do WhatsApp'); end if;
  select status into buy from public.ad_conversion_events where order_id = p_order and event_name = 'Purchase';
  if buy is null or buy = 'skipped' then return jsonb_build_object('skip', 'a compra deste pedido não foi para a Meta'); end if;
  insert into public.ad_order_events (organization_id, order_id, event_name) values (p_org, p_order, ev)
  on conflict (order_id, event_name) do nothing;
  return jsonb_build_object('event_name', ev);
end $$;

-- Serviço: o que o envio precisa. "hold" = esperar a compra do pedido sair primeiro.
create or replace function public.capi_order_event_prepare(p_org uuid, p_order uuid, p_event text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e public.ad_order_events; o public.orders; v public.conversations; cfg jsonb; buy text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into e from public.ad_order_events where organization_id = p_org and order_id = p_order and event_name = p_event;
  if e.id is null then return jsonb_build_object('skip', 'evento não encontrado'); end if;
  if e.status = 'sent' then return jsonb_build_object('skip', 'já enviado'); end if;
  select * into o from public.orders where id = p_order and organization_id = p_org;
  if o.conversation_id is not null then select * into v from public.conversations where id = o.conversation_id and organization_id = p_org; end if;
  if v.id is null or v.ad_ctwa_clid is null then return jsonb_build_object('skip', 'pedido sem clique de anúncio do WhatsApp'); end if;
  select status into buy from public.ad_conversion_events where order_id = p_order and event_name = 'Purchase';
  if buy is null or buy = 'skipped' then return jsonb_build_object('skip', 'a compra deste pedido não foi para a Meta'); end if;
  if buy <> 'sent' then return jsonb_build_object('hold', 'Aguardando a compra deste pedido ser enviada.'); end if;
  select config into cfg from public.integration_connections where organization_id = p_org and provider = 'whatsapp_cloud' and status = 'connected';
  return jsonb_build_object('order_id', o.id, 'event_name', e.event_name, 'event_time', floor(extract(epoch from e.event_time))::bigint,
    'ctwa_clid', v.ad_ctwa_clid, 'waba_id', cfg->>'waba_id', 'dataset_id', cfg->>'capi_dataset_id', 'attempts', e.attempts);
end $$;

create or replace function public.capi_order_event_result(p_org uuid, p_order uuid, p_event text, p_status text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_status not in ('sent', 'waiting', 'failed', 'skipped') then raise exception 'situação inválida' using errcode = '23514'; end if;
  update public.ad_order_events
     set status = p_status, reason = left(nullif(p_reason, ''), 600), attempts = attempts + case when p_status in ('sent', 'failed') then 1 else 0 end,
         sent_at = case when p_status = 'sent' then now() else sent_at end
   where organization_id = p_org and order_id = p_order and event_name = p_event and status <> 'sent';
end $$;

-- Serviço: etapas a enviar (até 7 dias depois do acontecido, 8 tentativas)
create or replace function public.capi_order_event_targets(p_limit integer default 50) returns table (organization_id uuid, order_id uuid, event_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query select e.organization_id, e.order_id, e.event_name from public.ad_order_events e
   where e.status in ('pending', 'waiting', 'failed') and e.event_time > now() - interval '7 days' and e.attempts < 8
   order by e.updated_at limit least(greatest(p_limit, 1), 200);
end $$;

-- Resumo para a tela: mesmo de antes + etapas do pedido enviadas (últimos 30 dias)
create or replace function public.capi_summary(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select jsonb_build_object(
      'sent', count(*) filter (where status = 'sent'),
      'sent_value_cents', coalesce(sum(value_cents) filter (where status = 'sent'), 0),
      'waiting', count(*) filter (where status in ('pending', 'waiting')),
      'failed', count(*) filter (where status = 'failed'),
      'last_reason', (select reason from public.ad_conversion_events x where x.organization_id = p_org and x.status in ('waiting', 'failed')
                       order by x.updated_at desc limit 1),
      'last_sent_at', max(sent_at))
    into r from public.ad_conversion_events where organization_id = p_org and created_at > now() - interval '30 days';
  return r || (select jsonb_build_object(
      'order_events', jsonb_build_object(
        'OrderShipped', count(*) filter (where event_name = 'OrderShipped' and status = 'sent'),
        'OrderDelivered', count(*) filter (where event_name = 'OrderDelivered' and status = 'sent'),
        'OrderCanceled', count(*) filter (where event_name = 'OrderCanceled' and status = 'sent'),
        'OrderReturned', count(*) filter (where event_name = 'OrderReturned' and status = 'sent')),
      'order_events_waiting', count(*) filter (where status in ('pending', 'waiting')),
      'order_events_failed', count(*) filter (where status = 'failed'))
    from public.ad_order_events where organization_id = p_org and created_at > now() - interval '30 days');
end $$;

revoke execute on function private.capi_order_event_for(text, text) from public, anon, authenticated;
revoke execute on function public.capi_order_event_enqueue(uuid, uuid, text, text), public.capi_order_event_prepare(uuid, uuid, text),
  public.capi_order_event_result(uuid, uuid, text, text, text), public.capi_order_event_targets(integer) from public, anon, authenticated;
grant execute on function public.capi_order_event_enqueue(uuid, uuid, text, text), public.capi_order_event_prepare(uuid, uuid, text),
  public.capi_order_event_result(uuid, uuid, text, text, text), public.capi_order_event_targets(integer) to service_role;
