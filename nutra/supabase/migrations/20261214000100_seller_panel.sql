-- =====================================================================
-- Painel do vendedor: metas recorrentes por vendedor (dia, semana, mês), faixas de faturamento com premiação
-- (como as placas dos gateways de pagamento) e o resumo do que o vendedor precisa fazer agora.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Metas recorrentes: o proprietário define uma meta diária, semanal e mensal para cada vendedor.
-- Valem todo dia/semana/mês (semana de segunda a domingo, no fuso da organização).
-- ---------------------------------------------------------------------
create table public.seller_targets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  user_id uuid not null references public.profiles(id),
  period text not null check (period in ('day', 'week', 'month')),
  metric text not null check (metric in ('orders_confirmed_count', 'orders_confirmed_cents', 'orders_delivered_count', 'orders_received_cents')),
  target bigint not null check (target > 0),
  updated_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id, period)
);
create trigger seller_targets_touch before update on public.seller_targets for each row execute function private.touch_updated_at();
create trigger seller_targets_audit after insert or update or delete on public.seller_targets for each row execute function private.audit_emit('seller_target');
create or replace function private.seller_targets_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_active_member(new.organization_id, new.user_id) then
    raise exception 'o vendedor não é membro ativo da organização' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger seller_targets_member before insert or update on public.seller_targets for each row execute function private.seller_targets_check();

alter table public.seller_targets enable row level security;
create policy seller_target_select on public.seller_targets for select to authenticated
  using (private.is_member(organization_id) and (user_id = auth.uid() or private.has_permission(organization_id, 'team.read')
         or private.has_permission(organization_id, 'goals.manage')));
create policy seller_target_write on public.seller_targets for all to authenticated
  using (private.has_permission(organization_id, 'goals.manage')) with check (private.has_permission(organization_id, 'goals.manage'));

-- ---------------------------------------------------------------------
-- Faixas de faturamento (ex.: 10 mil, 50 mil, 100 mil): ao atingir, o vendedor conquista a faixa e o prêmio.
-- scope: 'month' recomeça todo mês; 'all' é o acumulado de sempre. metric: vendas agendadas ou valor recebido.
-- ---------------------------------------------------------------------
create table public.revenue_tiers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  name text not null check (length(trim(name)) between 2 and 80),
  threshold_cents bigint not null check (threshold_cents > 0),
  reward text check (reward is null or length(reward) <= 300),
  scope text not null default 'all' check (scope in ('month', 'all')),
  metric text not null default 'orders_received_cents' check (metric in ('orders_confirmed_cents', 'orders_received_cents')),
  active boolean not null default true,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, scope, metric, threshold_cents)
);
create trigger revenue_tiers_touch before update on public.revenue_tiers for each row execute function private.touch_updated_at();
create trigger revenue_tiers_audit after insert or update or delete on public.revenue_tiers for each row execute function private.audit_emit('revenue_tier');
alter table public.revenue_tiers enable row level security;
create policy revenue_tier_select on public.revenue_tiers for select to authenticated using (private.is_member(organization_id));
create policy revenue_tier_write on public.revenue_tiers for all to authenticated
  using (private.has_permission(organization_id, 'goals.manage')) with check (private.has_permission(organization_id, 'goals.manage'));

-- Conquistas: gravadas só pela rotina (uma por faixa, vendedor e período).
create table public.revenue_tier_achievements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  tier_id uuid not null,
  user_id uuid not null references public.profiles(id),
  period_key text not null check (period_key = 'all' or period_key ~ '^[0-9]{4}-[0-9]{2}$'),
  value_cents bigint not null,
  reached_at timestamptz not null default now(),
  unique (tier_id, user_id, period_key),
  foreign key (organization_id, tier_id) references public.revenue_tiers(organization_id, id) on delete cascade
);
create index revenue_tier_achievements_org on public.revenue_tier_achievements (organization_id, reached_at desc);
alter table public.revenue_tier_achievements enable row level security;
create policy revenue_tier_ach_select on public.revenue_tier_achievements for select to authenticated
  using (private.is_member(organization_id) and (user_id = auth.uid() or private.has_permission(organization_id, 'team.read')
         or private.has_permission(organization_id, 'goals.manage')));
revoke insert, update, delete on public.revenue_tier_achievements from anon, authenticated;

-- Funil por conversa (lead urgente = último funil da conversa passou para a atendente)
create index if not exists funnel_runs_conversation on public.funnel_runs (conversation_id, started_at desc);

-- ---------------------------------------------------------------------
-- Rotina (serviço): quem atingiu uma faixa vira conquista e recebe o aviso; gestores também são avisados.
-- ---------------------------------------------------------------------
create or replace function public.revenue_tiers_check() returns int
language plpgsql security definer set search_path = '' as $$
declare
  r record; tz text; today date; d1 date; k text; v bigint; n int := 0; mgr uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  for r in
    select t.*, m.user_id as uid
      from public.revenue_tiers t
      join public.memberships m on m.organization_id = t.organization_id and m.status = 'active'
     where t.active
       and exists (select 1 from public.orders o where o.organization_id = t.organization_id and o.seller_user_id = m.user_id and o.commercial_status = 'confirmed')
  loop
    tz := private.org_tz(r.organization_id);
    today := (now() at time zone tz)::date;
    if r.scope = 'month' then d1 := date_trunc('month', today::timestamp)::date; k := to_char(d1, 'YYYY-MM');
    else d1 := date '2000-01-01'; k := 'all'; end if;
    continue when exists (select 1 from public.revenue_tier_achievements a where a.tier_id = r.id and a.user_id = r.uid and a.period_key = k);
    v := private.metric_value(r.organization_id, r.metric, r.uid, d1, today);
    continue when v < r.threshold_cents;
    insert into public.revenue_tier_achievements (organization_id, tier_id, user_id, period_key, value_cents)
    values (r.organization_id, r.id, r.uid, k, v) on conflict do nothing;
    if not found then continue; end if;
    n := n + 1;
    perform private.notify(r.organization_id, r.uid, 'tier.reached', 'Você conquistou a faixa ' || r.name || '!',
      coalesce('Prêmio: ' || r.reward, 'Parabéns pelo resultado.'), '/vendedor');
    for mgr in
      select m2.user_id from public.memberships m2 join public.role_permissions rp on rp.role_key = m2.role_key
       where m2.organization_id = r.organization_id and m2.status = 'active' and rp.permission_key = 'goals.manage' and m2.user_id <> r.uid
    loop
      perform private.notify(r.organization_id, mgr, 'tier.reached.team',
        coalesce((select nullif(trim(p.full_name), '') from public.profiles p where p.id = r.uid), 'Um vendedor') || ' conquistou a faixa ' || r.name,
        coalesce('Prêmio a entregar: ' || r.reward, null), '/equipe/premiacoes');
    end loop;
  end loop;
  return n;
end $$;
revoke execute on function public.revenue_tiers_check() from public, anon, authenticated;
grant execute on function public.revenue_tiers_check() to service_role;

-- ---------------------------------------------------------------------
-- Painel do vendedor (sempre da própria pessoa logada).
-- Lead urgente: conversa aberta, sem atendente ou com a própria pessoa, cujo último funil terminou passando
-- para a atendente e ninguém da equipe respondeu depois (mesma regra do painel Tempo real).
-- ---------------------------------------------------------------------
create or replace function public.seller_panel(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  tz text := private.org_tz(p_org);
  today date := (now() at time zone private.org_tz(p_org))::date;
  wk date;
  mo date;
  conv boolean := private.has_permission(p_org, 'conversations.read');
begin
  if me is null or not private.is_active_member(p_org, me) then raise exception 'sem permissão' using errcode = '42501'; end if;
  wk := date_trunc('week', today::timestamp)::date;
  mo := date_trunc('month', today::timestamp)::date;
  return jsonb_build_object(
    'today', today, 'week_start', wk, 'month_start', mo,
    'sales', jsonb_build_object(
      'today_orders', private.metric_value(p_org, 'orders_confirmed_count', me, today, today),
      'today_cents', private.metric_value(p_org, 'orders_confirmed_cents', me, today, today),
      'yesterday_cents', private.metric_value(p_org, 'orders_confirmed_cents', me, today - 1, today - 1),
      'month_orders', private.metric_value(p_org, 'orders_confirmed_count', me, mo, today),
      'month_cents', private.metric_value(p_org, 'orders_confirmed_cents', me, mo, today),
      'month_received_cents', private.metric_value(p_org, 'orders_received_cents', me, mo, today)),
    'targets', (
      select coalesce(jsonb_agg(jsonb_build_object('period', t.period, 'metric', t.metric, 'target', t.target, 'from', b.d1, 'to', b.d2,
               'actual', private.metric_value(p_org, t.metric, me, b.d1, b.d2))
             order by array_position(array['day', 'week', 'month'], t.period)), '[]'::jsonb)
        from public.seller_targets t
        cross join lateral (select case t.period when 'day' then today when 'week' then wk else mo end as d1,
                                   case t.period when 'day' then today when 'week' then wk + 6 else (mo + interval '1 month' - interval '1 day')::date end as d2) b
       where t.organization_id = p_org and t.user_id = me),
    'urgent', case when conv then (
      with u as (
        select c.id, coalesce(nullif(trim(c.contact_name), ''), nullif(trim(cu.name), ''), 'Contato') as name, c.assignee_user_id = me as mine,
               r.finished_at as since, c.last_preview, c.unread_count
          from public.conversations c
          join lateral (select x.status, x.finished_at from public.funnel_runs x where x.conversation_id = c.id order by x.started_at desc limit 1) r on true
          left join public.customers cu on cu.id = c.customer_id
         where c.organization_id = p_org and c.status <> 'closed' and (c.assignee_user_id is null or c.assignee_user_id = me)
           and r.status = 'handed_off' and r.finished_at is not null
           and not exists (select 1 from public.conversation_messages m where m.conversation_id = c.id and m.direction = 'out'
                             and m.author_user_id is not null and m.occurred_at >= r.finished_at)
      )
      select jsonb_build_object('count', (select count(*) from u),
        'items', (select coalesce(jsonb_agg(to_jsonb(x) order by x.since), '[]'::jsonb) from (select * from u order by since limit 8) x))) end,
    'service', case when conv then (
      select jsonb_build_object(
        'mine_unread', count(*) filter (where c.assignee_user_id = me and c.unread_count > 0),
        'mine_open', count(*) filter (where c.assignee_user_id = me),
        'queue', count(*) filter (where c.assignee_user_id is null))
        from public.conversations c where c.organization_id = p_org and c.status <> 'closed' and (c.assignee_user_id is null or c.assignee_user_id = me)) end,
    'follow', (
      select jsonb_build_object(
        'unpaid', count(*) filter (where o.logistics_status = 'delivered' and o.financial_status in ('to_receive', 'partially_received')),
        'unpaid_cents', coalesce(sum(o.total_cents - o.received_cents) filter (where o.logistics_status = 'delivered' and o.financial_status in ('to_receive', 'partially_received')), 0),
        'drafts', count(*) filter (where o.commercial_status = 'draft'),
        'incidents', count(*) filter (where o.commercial_status = 'confirmed' and o.logistics_status = 'incident'),
        'awaiting_shipment', count(*) filter (where o.commercial_status = 'confirmed' and o.logistics_status = 'awaiting_shipment'))
        from public.orders o where o.organization_id = p_org and o.seller_user_id = me and o.commercial_status <> 'canceled'),
    'tiers', (
      select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'threshold', t.threshold_cents, 'reward', t.reward,
               'scope', t.scope, 'metric', t.metric,
               'actual', private.metric_value(p_org, t.metric, me, case when t.scope = 'month' then mo else date '2000-01-01' end, today),
               'reached_at', (select a.reached_at from public.revenue_tier_achievements a where a.tier_id = t.id and a.user_id = me
                               and a.period_key = case when t.scope = 'month' then to_char(mo, 'YYYY-MM') else 'all' end))
             order by t.scope, t.threshold_cents), '[]'::jsonb)
        from public.revenue_tiers t where t.organization_id = p_org and t.active),
    'rank', (
      with s as (
        select o.seller_user_id as u, sum(o.total_cents) as v from public.orders o
         where o.organization_id = p_org and o.commercial_status = 'confirmed' and o.seller_user_id is not null
           and (o.confirmed_at at time zone tz)::date between mo and today
         group by 1)
      select jsonb_build_object('position', 1 + (select count(*) from s where v > coalesce((select v from s where u = me), 0)),
                                'sellers', greatest((select count(*) from s), 1 + (select count(*) from s where v > coalesce((select v from s where u = me), 0)))))
  );
end $$;
revoke execute on function public.seller_panel(uuid) from public, anon;
grant execute on function public.seller_panel(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Visão do proprietário: metas de cada vendedor com o realizado no período atual.
-- ---------------------------------------------------------------------
create or replace function public.seller_targets_overview(p_org uuid)
returns table (user_id uuid, user_name text, period text, metric text, target bigint, actual bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  today date := (now() at time zone private.org_tz(p_org))::date;
  wk date := date_trunc('week', ((now() at time zone private.org_tz(p_org))::date)::timestamp)::date;
  mo date := date_trunc('month', ((now() at time zone private.org_tz(p_org))::date)::timestamp)::date;
begin
  if not (private.has_permission(p_org, 'goals.manage') or private.has_permission(p_org, 'team.read')) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  return query
    select t.user_id, coalesce(nullif(trim(p.full_name), ''), p.email), t.period, t.metric, t.target,
           private.metric_value(p_org, t.metric, t.user_id,
             case t.period when 'day' then today when 'week' then wk else mo end,
             case t.period when 'day' then today when 'week' then wk + 6 else (mo + interval '1 month' - interval '1 day')::date end)
      from public.seller_targets t join public.profiles p on p.id = t.user_id
     where t.organization_id = p_org;
end $$;
revoke execute on function public.seller_targets_overview(uuid) from public, anon;
grant execute on function public.seller_targets_overview(uuid) to authenticated, service_role;
