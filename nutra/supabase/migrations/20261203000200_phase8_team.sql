-- =====================================================================
-- Nutra · Fase 8 · Equipe
-- Tarefas, notificações, metas, premiações, comissões versionadas e desempenho.
-- Notificações nascem por gatilho na MESMA transação do fato (não dependem do worker).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Notificações (cada usuário só vê as próprias)
-- ---------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,
  title text not null check (length(title) <= 200),
  body text check (body is null or length(body) <= 1000),
  link text check (link is null or (link ~ '^/[A-Za-z0-9/_?=&%.-]*$' and length(link) <= 300)),
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user on public.notifications (user_id, created_at desc);
create index notifications_unread on public.notifications (user_id) where read_at is null;

create or replace function private.notify(org uuid, uid uuid, k text, t text, b text, l text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if uid is null or not private.is_active_member(org, uid) then return; end if;
  insert into public.notifications (organization_id, user_id, kind, title, body, link) values (org, uid, k, t, b, l);
  perform private.emit_event(org, 'notification.created', 'notifications', uid::text,
    jsonb_build_object('user_id', uid, 'kind', k), 'notif:' || gen_random_uuid());
end $$;

-- Só a marcação de leitura pode mudar
create or replace function private.notifications_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.user_id <> old.user_id or new.organization_id <> old.organization_id or new.kind <> old.kind
     or new.title <> old.title or new.body is distinct from old.body or new.link is distinct from old.link then
    raise exception 'só é possível marcar como lida' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger notifications_guard before update on public.notifications for each row execute function private.notifications_guard();

alter table public.notifications enable row level security;
create policy notif_select on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notif_update on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke insert, delete on public.notifications from anon, authenticated;

-- ---------------------------------------------------------------------
-- Tarefas
-- ---------------------------------------------------------------------
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  title text not null check (length(trim(title)) between 2 and 200),
  description text check (description is null or length(description) <= 4000),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  status text not null default 'open' check (status in ('open', 'done', 'canceled')),
  due_at timestamptz,
  assignee_user_id uuid references public.profiles(id),
  customer_id uuid,
  order_id uuid,
  deal_id uuid,
  completed_at timestamptz,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, customer_id) references public.customers(organization_id, id) on delete set null (customer_id),
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete set null (order_id),
  foreign key (organization_id, deal_id) references public.deals(organization_id, id) on delete set null (deal_id)
);
create index tasks_assignee on public.tasks (organization_id, assignee_user_id, status);
create trigger tasks_touch before update on public.tasks for each row execute function private.touch_updated_at();

create or replace function private.tasks_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.assignee_user_id is not null and not private.is_active_member(new.organization_id, new.assignee_user_id) then
    raise exception 'responsável não é membro ativo da organização' using errcode = '23514';
  end if;
  if new.status = 'done' and (tg_op = 'INSERT' or old.status <> 'done') then new.completed_at := now(); end if;
  if new.status <> 'done' then new.completed_at := null; end if;
  -- Quem só é responsável (sem tasks.manage) pode apenas mudar a situação
  if tg_op = 'UPDATE' and auth.uid() is not null and not private.has_permission(new.organization_id, 'tasks.manage')
     and (new.title <> old.title or new.description is distinct from old.description or new.priority <> old.priority
          or new.due_at is distinct from old.due_at or new.assignee_user_id is distinct from old.assignee_user_id) then
    raise exception 'sem permissão para editar a tarefa' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger tasks_before before insert or update on public.tasks for each row execute function private.tasks_before();

create or replace function private.tasks_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.assignee_user_id is not null and new.assignee_user_id is distinct from auth.uid()
     and (tg_op = 'INSERT' or new.assignee_user_id is distinct from old.assignee_user_id) then
    perform private.notify(new.organization_id, new.assignee_user_id, 'task.assigned',
      'Nova tarefa: ' || left(new.title, 150), null, '/tarefas');
  end if;
  return new;
end $$;
create trigger tasks_after after insert or update on public.tasks for each row execute function private.tasks_after();
create trigger tasks_audit after insert or update or delete on public.tasks for each row execute function private.audit_emit('task');

alter table public.tasks enable row level security;
create policy task_select on public.tasks for select to authenticated
  using (private.has_permission(organization_id, 'tasks.read')
         and (private.has_permission(organization_id, 'tasks.manage') or assignee_user_id = auth.uid() or created_by = auth.uid()));
create policy task_insert on public.tasks for insert to authenticated with check (private.has_permission(organization_id, 'tasks.manage'));
create policy task_update on public.tasks for update to authenticated
  using (private.has_permission(organization_id, 'tasks.manage') or (private.has_permission(organization_id, 'tasks.read') and assignee_user_id = auth.uid()))
  with check (private.has_permission(organization_id, 'tasks.read'));

-- ---------------------------------------------------------------------
-- Notificações por fatos de pedidos, negócios e equipe
-- ---------------------------------------------------------------------
create or replace function private.orders_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.logistics_status = 'delivered' and old.logistics_status <> 'delivered' then
    perform private.notify(new.organization_id, new.seller_user_id, 'order.delivered',
      'Pedido #' || new.number || ' entregue', 'O cliente recebeu o pedido.', '/pedidos/' || new.id);
  elsif new.logistics_status = 'incident' and old.logistics_status <> 'incident' then
    perform private.notify(new.organization_id, new.seller_user_id, 'order.incident',
      'Ocorrência no pedido #' || new.number, null, '/pedidos/' || new.id);
  end if;
  if new.financial_status = 'received' and old.financial_status <> 'received' then
    perform private.notify(new.organization_id, new.seller_user_id, 'order.received',
      'Pedido #' || new.number || ' recebido', 'Pagamento integral registrado.', '/pedidos/' || new.id);
  end if;
  return new;
end $$;
create trigger orders_notify after update on public.orders for each row execute function private.orders_notify();

create or replace function private.deals_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.owner_user_id is not null and new.owner_user_id is distinct from auth.uid()
     and (tg_op = 'INSERT' or new.owner_user_id is distinct from old.owner_user_id) then
    perform private.notify(new.organization_id, new.owner_user_id, 'deal.assigned',
      'Negócio atribuído a você: ' || left(new.title, 140), null, '/crm');
  end if;
  return new;
end $$;
create trigger deals_notify after insert or update on public.deals for each row execute function private.deals_notify();

create or replace function private.memberships_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.user_id is distinct from auth.uid() then
    perform private.notify(new.organization_id, new.user_id, 'membership.created',
      'Você foi adicionado à organização', null, '/');
  elsif tg_op = 'UPDATE' and new.role_key <> old.role_key then
    perform private.notify(new.organization_id, new.user_id, 'membership.role_changed',
      'Seu cargo foi alterado', null, '/');
  end if;
  return new;
end $$;
create trigger memberships_notify after insert or update on public.memberships for each row execute function private.memberships_notify();

-- ---------------------------------------------------------------------
-- Metas e premiações
-- ---------------------------------------------------------------------
create table public.goals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  name text not null check (length(trim(name)) between 2 and 120),
  metric text not null check (metric in ('orders_confirmed_count', 'orders_confirmed_cents', 'orders_delivered_count', 'orders_received_cents')),
  user_id uuid references public.profiles(id),          -- null = meta da equipe
  period_start date not null,
  period_end date not null,
  target bigint not null check (target > 0),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (period_end >= period_start),
  unique (organization_id, id)
);
create trigger goals_touch before update on public.goals for each row execute function private.touch_updated_at();
create trigger goals_audit after insert or update or delete on public.goals for each row execute function private.audit_emit('goal');

alter table public.goals enable row level security;
create policy goal_select on public.goals for select to authenticated
  using (private.is_member(organization_id) and (user_id is null or user_id = auth.uid()
         or private.has_permission(organization_id, 'team.read') or private.has_permission(organization_id, 'goals.manage')));
create policy goal_write on public.goals for all to authenticated
  using (private.has_permission(organization_id, 'goals.manage')) with check (private.has_permission(organization_id, 'goals.manage'));

-- Valor realizado de uma métrica no período (dias no fuso da organização)
create or replace function private.metric_value(org uuid, metric text, uid uuid, d1 date, d2 date) returns bigint
language sql stable security definer set search_path = '' as $$
  with tz as (select private.org_tz(org) as z)
  select coalesce(case metric
    when 'orders_confirmed_count' then (select count(*) from public.orders o, tz where o.organization_id = org
       and o.commercial_status = 'confirmed' and (uid is null or o.seller_user_id = uid)
       and (o.confirmed_at at time zone tz.z)::date between d1 and d2)
    when 'orders_confirmed_cents' then (select sum(o.total_cents) from public.orders o, tz where o.organization_id = org
       and o.commercial_status = 'confirmed' and (uid is null or o.seller_user_id = uid)
       and (o.confirmed_at at time zone tz.z)::date between d1 and d2)
    when 'orders_delivered_count' then (select count(*) from public.orders o, tz where o.organization_id = org
       and o.commercial_status = 'confirmed' and o.logistics_status = 'delivered' and (uid is null or o.seller_user_id = uid)
       and (o.delivered_at at time zone tz.z)::date between d1 and d2)
    when 'orders_received_cents' then (select sum(o.received_cents) from public.orders o, tz where o.organization_id = org
       and o.commercial_status = 'confirmed' and o.financial_status in ('received', 'partially_received') and (uid is null or o.seller_user_id = uid)
       and (coalesce(o.received_at, o.updated_at) at time zone tz.z)::date between d1 and d2)
  end, 0)::bigint;
$$;

-- Progresso das metas visíveis ao usuário
create or replace function public.goal_progress(p_org uuid)
returns table (goal_id uuid, name text, metric text, user_id uuid, user_name text, period_start date, period_end date, target bigint, actual bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_member(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query
    select g.id, g.name, g.metric, g.user_id, coalesce(p.full_name, p.email), g.period_start, g.period_end, g.target,
           private.metric_value(p_org, g.metric, g.user_id, g.period_start, g.period_end)
      from public.goals g left join public.profiles p on p.id = g.user_id
     where g.organization_id = p_org
       and (g.user_id is null or g.user_id = auth.uid() or private.has_permission(p_org, 'team.read') or private.has_permission(p_org, 'goals.manage'))
     order by g.period_end desc, g.name;
end $$;

create table public.awards (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  goal_id uuid,
  user_id uuid not null references public.profiles(id),
  title text not null check (length(trim(title)) between 2 and 160),
  description text check (description is null or length(description) <= 2000),
  value_cents bigint check (value_cents is null or value_cents >= 0),
  granted_by uuid references public.profiles(id) default auth.uid(),
  granted_at timestamptz not null default now(),
  foreign key (organization_id, goal_id) references public.goals(organization_id, id) on delete set null (goal_id)
);
create or replace function private.awards_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_active_member(new.organization_id, new.user_id) then
    raise exception 'premiado não é membro ativo da organização' using errcode = '23514';
  end if;
  perform private.notify(new.organization_id, new.user_id, 'award.granted', 'Você recebeu uma premiação: ' || left(new.title, 140), null, '/equipe/premiacoes');
  perform private.emit_event(new.organization_id, 'award.granted', 'awards', new.id::text,
    jsonb_build_object('user_id', new.user_id, 'goal_id', new.goal_id), 'award:' || new.id);
  return new;
end $$;
create trigger awards_after after insert on public.awards for each row execute function private.awards_after();
create trigger awards_audit after insert or update or delete on public.awards for each row execute function private.audit_emit('award');

alter table public.awards enable row level security;
create policy award_select on public.awards for select to authenticated
  using (private.is_member(organization_id) and (user_id = auth.uid() or private.has_permission(organization_id, 'team.read')
         or private.has_permission(organization_id, 'goals.manage')));
create policy award_insert on public.awards for insert to authenticated with check (private.has_permission(organization_id, 'goals.manage'));
revoke update, delete on public.awards from anon, authenticated;

-- ---------------------------------------------------------------------
-- Comissões versionadas
-- Base: recebimentos registrados (financeiro). O percentual usado é o da versão
-- vigente na data do recebimento; versões novas não reescrevem o passado.
-- ---------------------------------------------------------------------
create table public.commission_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  name text not null check (length(trim(name)) between 2 and 120),
  user_id uuid references public.profiles(id),    -- null = padrão para todos os vendedores
  active boolean not null default true,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create unique index commission_plans_one_default on public.commission_plans (organization_id) where user_id is null and active;
create unique index commission_plans_one_per_user on public.commission_plans (organization_id, user_id) where user_id is not null and active;
create trigger commission_plans_touch before update on public.commission_plans for each row execute function private.touch_updated_at();
create trigger commission_plans_audit after insert or update or delete on public.commission_plans for each row execute function private.audit_emit('commission.plan');

create table public.commission_plan_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  plan_id uuid not null,
  rate_bp integer not null check (rate_bp between 0 and 10000),
  effective_from date not null,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  unique (plan_id, effective_from),
  foreign key (organization_id, plan_id) references public.commission_plans(organization_id, id) on delete restrict
);
create or replace function private.immutable_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'registro imutável: crie uma nova versão' using errcode = '42501';
end $$;
create trigger commission_versions_immutable before update or delete on public.commission_plan_versions
  for each row execute function private.immutable_row();
create trigger commission_versions_audit after insert on public.commission_plan_versions for each row execute function private.audit_emit('commission.version');

alter table public.commission_plans enable row level security;
alter table public.commission_plan_versions enable row level security;
create policy cplan_select on public.commission_plans for select to authenticated using (private.has_permission(organization_id, 'commissions.read'));
create policy cplan_write on public.commission_plans for all to authenticated
  using (private.has_permission(organization_id, 'commissions.manage')) with check (private.has_permission(organization_id, 'commissions.manage'));
create policy cver_select on public.commission_plan_versions for select to authenticated using (private.has_permission(organization_id, 'commissions.read'));
create policy cver_insert on public.commission_plan_versions for insert to authenticated with check (private.has_permission(organization_id, 'commissions.manage'));

-- Pontos-base com arredondamento bancário (meio para o par), igual a applyBasisPoints do código
create or replace function private.apply_bp(amount bigint, bp integer) returns bigint
language plpgsql immutable set search_path = '' as $$
declare
  num numeric := amount::numeric * bp;
  q bigint := trunc(num / 10000);
  r numeric := num - q::numeric * 10000;
begin
  if abs(r) * 2 > 10000 or (abs(r) * 2 = 10000 and q % 2 <> 0) then return q + sign(num)::bigint; end if;
  return q;
end $$;

-- Relatório de comissões por vendedor no período (datas de recebimento no fuso da org).
-- Sem commissions.manage/team.read, o usuário vê apenas a própria linha.
create or replace function public.commission_report(p_org uuid, p_from date, p_to date)
returns table (user_id uuid, user_name text, orders_count bigint, base_cents bigint, commission_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  see_all boolean;
  tz text := private.org_tz(p_org);
begin
  if not private.has_permission(p_org, 'commissions.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  see_all := private.has_permission(p_org, 'commissions.manage') or private.has_permission(p_org, 'team.read');
  return query
  with base as (
    select o.seller_user_id as uid, o.received_cents, (o.received_at at time zone tz)::date as d
      from public.orders o
     where o.organization_id = p_org and o.financial_status = 'received' and o.seller_user_id is not null
       and (o.received_at at time zone tz)::date between p_from and p_to
       and (see_all or o.seller_user_id = auth.uid())
  ), rated as (
    select b.uid, b.received_cents,
      coalesce((
        select v.rate_bp from public.commission_plans pl join public.commission_plan_versions v on v.plan_id = pl.id
         where pl.organization_id = p_org and pl.active and (pl.user_id = b.uid or pl.user_id is null) and v.effective_from <= b.d
         order by (pl.user_id is null), v.effective_from desc limit 1), 0) as bp
      from base b
  )
  select r.uid, coalesce(p.full_name, p.email), count(*)::bigint, sum(r.received_cents)::bigint,
         sum(private.apply_bp(r.received_cents, r.bp))::bigint
    from rated r join public.profiles p on p.id = r.uid
   group by r.uid, p.full_name, p.email
   order by 5 desc;
end $$;

-- ---------------------------------------------------------------------
-- Desempenho da equipe (sem dados de clientes)
-- ---------------------------------------------------------------------
create or replace function public.team_performance(p_org uuid, p_from date, p_to date)
returns table (user_id uuid, user_name text, role_key text, orders_confirmed bigint, confirmed_cents bigint,
               orders_delivered bigint, received_cents bigint, deals_won bigint, tasks_done bigint, tasks_open bigint)
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
begin
  if not private.has_permission(p_org, 'team.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query
  select m.user_id, coalesce(p.full_name, p.email), m.role_key,
    (select count(*) from public.orders o where o.organization_id = p_org and o.seller_user_id = m.user_id and o.commercial_status = 'confirmed'
       and (o.confirmed_at at time zone tz)::date between p_from and p_to),
    (select coalesce(sum(o.total_cents), 0) from public.orders o where o.organization_id = p_org and o.seller_user_id = m.user_id
       and o.commercial_status = 'confirmed' and (o.confirmed_at at time zone tz)::date between p_from and p_to)::bigint,
    (select count(*) from public.orders o where o.organization_id = p_org and o.seller_user_id = m.user_id and o.logistics_status = 'delivered'
       and (o.delivered_at at time zone tz)::date between p_from and p_to),
    (select coalesce(sum(o.received_cents), 0) from public.orders o where o.organization_id = p_org and o.seller_user_id = m.user_id
       and o.financial_status = 'received' and (o.received_at at time zone tz)::date between p_from and p_to)::bigint,
    (select count(*) from public.deals d where d.organization_id = p_org and d.owner_user_id = m.user_id and d.status = 'won'
       and (d.closed_at at time zone tz)::date between p_from and p_to),
    (select count(*) from public.tasks t where t.organization_id = p_org and t.assignee_user_id = m.user_id and t.status = 'done'
       and (t.completed_at at time zone tz)::date between p_from and p_to),
    (select count(*) from public.tasks t where t.organization_id = p_org and t.assignee_user_id = m.user_id and t.status = 'open')
  from public.memberships m join public.profiles p on p.id = m.user_id
  where m.organization_id = p_org and m.status = 'active'
  order by 5 desc, 2;
end $$;

revoke execute on function public.goal_progress(uuid) from public, anon;
revoke execute on function public.commission_report(uuid, date, date) from public, anon;
revoke execute on function public.team_performance(uuid, date, date) from public, anon;
grant execute on function public.goal_progress(uuid) to authenticated, service_role;
grant execute on function public.commission_report(uuid, date, date) to authenticated, service_role;
grant execute on function public.team_performance(uuid, date, date) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Diretório da equipe: colegas da mesma organização se enxergam pelo nome
-- (necessário para responsáveis de tarefas/negócios e vendedores dos pedidos).
-- ---------------------------------------------------------------------
create or replace function private.shares_org(uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships mine join public.memberships them on them.organization_id = mine.organization_id
     where mine.user_id = auth.uid() and mine.status = 'active' and them.user_id = uid);
$$;
create policy profile_select_coworkers on public.profiles for select to authenticated using (private.shares_org(id));

create or replace function public.member_directory(p_org uuid)
returns table (user_id uuid, name text, role_key text)
language sql stable security definer set search_path = '' as $$
  select m.user_id, coalesce(p.full_name, p.email), m.role_key
    from public.memberships m join public.profiles p on p.id = m.user_id
   where m.organization_id = p_org and m.status = 'active' and private.is_member(p_org)
   order by 2;
$$;
revoke execute on function public.member_directory(uuid) from public, anon;
grant execute on function public.member_directory(uuid) to authenticated, service_role;
