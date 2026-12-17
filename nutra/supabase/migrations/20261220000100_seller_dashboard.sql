-- =====================================================================
-- Painel da vendedora (estilo Kiwify): gráfico de vendas e recebidos, comissão (liberada, prevista, perdida),
-- gasto com anúncios das campanhas dela, CPA e ROAS, produtos mais vendidos e últimos pedidos.
-- O gasto de anúncio chega à vendedora pela campanha: o proprietário marca de quem é cada campanha do Facebook.
-- =====================================================================

alter table public.ad_platform_campaigns add column seller_user_id uuid references public.profiles(id);
create index ad_platform_campaigns_seller on public.ad_platform_campaigns (organization_id, seller_user_id) where seller_user_id is not null;

-- Marca (ou desmarca, com p_user nulo) a vendedora dona de uma campanha.
create or replace function public.ad_campaign_set_seller(p_org uuid, p_campaign uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_user is not null and not private.is_active_member(p_org, p_user) then
    raise exception 'a vendedora não é membro ativo da organização' using errcode = '23514';
  end if;
  update public.ad_platform_campaigns set seller_user_id = p_user, updated_at = now()
   where organization_id = p_org and id = p_campaign;
  if not found then raise exception 'campanha não encontrada' using errcode = 'P0002'; end if;
end $$;
revoke execute on function public.ad_campaign_set_seller(uuid, uuid, uuid) from public, anon;
grant execute on function public.ad_campaign_set_seller(uuid, uuid, uuid) to authenticated, service_role;

-- Percentual de comissão (pontos-base) de uma pessoa numa data: plano dela, senão o plano geral (mesma regra do relatório).
create or replace function private.seller_rate_bp(p_org uuid, p_uid uuid, p_day date) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select v.rate_bp from public.commission_plans pl join public.commission_plan_versions v on v.plan_id = pl.id
     where pl.organization_id = p_org and pl.active and (pl.user_id = p_uid or pl.user_id is null) and v.effective_from <= p_day
     order by (pl.user_id is null), v.effective_from desc limit 1), 0);
$$;
revoke execute on function private.seller_rate_bp(uuid, uuid, date) from public, anon, authenticated;

-- Comissão liberada (pedidos recebidos) entre duas datas, pela data do recebimento.
create or replace function private.seller_commission(p_org uuid, p_uid uuid, d1 date, d2 date) returns bigint
language sql stable security definer set search_path = '' as $$
  with tz as (select private.org_tz(p_org) as z)
  select coalesce(sum(private.apply_bp(o.received_cents, private.seller_rate_bp(p_org, p_uid, (o.received_at at time zone tz.z)::date))), 0)::bigint
    from public.orders o, tz
   where o.organization_id = p_org and o.seller_user_id = p_uid and o.financial_status = 'received'
     and (o.received_at at time zone tz.z)::date between d1 and d2;
$$;
revoke execute on function private.seller_commission(uuid, uuid, date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Painel completo de uma vendedora num período. Sem p_user: a própria pessoa logada.
-- Ver outra pessoa exige team.read (gestores). Período de um dia = gráfico por hora.
-- ---------------------------------------------------------------------
create or replace function public.seller_dashboard(p_org uuid, p_user uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  uid uuid := coalesce(p_user, auth.uid());
  tz text := private.org_tz(p_org);
  today date := (now() at time zone private.org_tz(p_org))::date;
  wk date; mo date;
  len int; pf date; pt date;
  hourly boolean := p_from = p_to;
begin
  if me is null or not private.is_active_member(p_org, me) then raise exception 'sem permissão' using errcode = '42501'; end if;
  if uid <> me and not private.has_permission(p_org, 'team.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 366 then raise exception 'período inválido (máximo 1 ano)' using errcode = '23514'; end if;
  wk := date_trunc('week', today::timestamp)::date;
  mo := date_trunc('month', today::timestamp)::date;
  len := p_to - p_from + 1;
  pt := p_from - 1; pf := p_from - len;

  return (
    with o as (
      select x.id, x.number, x.total_cents, x.received_cents, x.financial_status, x.logistics_status, x.customer_id,
             (x.confirmed_at at time zone tz) as conf_l,
             case when x.financial_status in ('received', 'partially_received') then (coalesce(x.received_at, x.updated_at) at time zone tz) end as paid_l
        from public.orders x
       where x.organization_id = p_org and x.seller_user_id = uid and x.commercial_status = 'confirmed'
    ),
    buckets as (
      select b as k from generate_series(0, case when hourly then 23 else len - 1 end) b
    ),
    series as (
      select bk.k,
        coalesce((select sum(total_cents) from o where case when hourly then conf_l::date = p_from and extract(hour from conf_l) = bk.k else conf_l::date = p_from + bk.k end), 0) as sold,
        coalesce((select count(*) from o where case when hourly then conf_l::date = p_from and extract(hour from conf_l) = bk.k else conf_l::date = p_from + bk.k end), 0) as orders,
        coalesce((select sum(received_cents) from o where paid_l is not null and case when hourly then paid_l::date = p_from and extract(hour from paid_l) = bk.k else paid_l::date = p_from + bk.k end), 0) as paid
        from buckets bk
    ),
    tot as (
      select
        coalesce(sum(total_cents) filter (where conf_l::date between p_from and p_to), 0) as sold_cents,
        count(*) filter (where conf_l::date between p_from and p_to) as sold_count,
        coalesce(sum(received_cents) filter (where paid_l::date between p_from and p_to), 0) as paid_cents,
        count(*) filter (where paid_l::date between p_from and p_to) as paid_count,
        count(*) filter (where conf_l::date between p_from and p_to and financial_status = 'frustrated') as frustrated,
        count(*) filter (where conf_l::date between p_from and p_to and logistics_status = 'delivered') as delivered,
        coalesce(sum(total_cents) filter (where conf_l::date between pf and pt), 0) as prev_sold_cents,
        count(*) filter (where conf_l::date between pf and pt) as prev_sold_count,
        coalesce(sum(received_cents) filter (where paid_l::date between pf and pt), 0) as prev_paid_cents
        from o
    ),
    ads as (
      select coalesce(sum(d.spend_cents), 0)::bigint as spend, coalesce(sum(d.impressions), 0)::bigint as imp,
             coalesce(sum(d.clicks), 0)::bigint as clk, coalesce(sum(d.conversations), 0)::bigint as conv,
             coalesce(sum(d.spend_cents) filter (where d.day between pf and pt), 0)::bigint as prev_spend
        from public.ad_platform_daily d
        join public.ad_platform_campaigns pc on pc.id = d.platform_campaign_id
        join public.ad_accounts a on a.id = pc.ad_account_id
       where d.organization_id = p_org and pc.seller_user_id = uid and a.enabled and d.day between pf and p_to
         and (d.day between p_from and p_to or d.day between pf and pt)
    ),
    ads_cur as (
      select coalesce(sum(d.spend_cents), 0)::bigint as spend, coalesce(sum(d.impressions), 0)::bigint as imp,
             coalesce(sum(d.clicks), 0)::bigint as clk, coalesce(sum(d.conversations), 0)::bigint as conv
        from public.ad_platform_daily d
        join public.ad_platform_campaigns pc on pc.id = d.platform_campaign_id
        join public.ad_accounts a on a.id = pc.ad_account_id
       where d.organization_id = p_org and pc.seller_user_id = uid and a.enabled and d.day between p_from and p_to
    )
    select jsonb_build_object(
      'user_id', uid,
      'user_name', (select coalesce(nullif(trim(p.full_name), ''), p.email) from public.profiles p where p.id = uid),
      'today', today, 'from', p_from, 'to', p_to, 'hourly', hourly,
      'series', (select coalesce(jsonb_agg(jsonb_build_object('k', s.k, 'sold', s.sold, 'orders', s.orders, 'paid', s.paid,
                   'spend', case when hourly then null else coalesce((select sum(d.spend_cents) from public.ad_platform_daily d
                       join public.ad_platform_campaigns pc on pc.id = d.platform_campaign_id join public.ad_accounts a on a.id = pc.ad_account_id
                      where d.organization_id = p_org and pc.seller_user_id = uid and a.enabled and d.day = p_from + s.k), 0) end)
                   order by s.k), '[]'::jsonb) from series s),
      'totals', (select to_jsonb(t) from tot t),
      'ads', (select jsonb_build_object('spend', c.spend, 'impressions', c.imp, 'clicks', c.clk, 'conversations', c.conv,
                'prev_spend', a.prev_spend,
                'campaigns', (select count(*) from public.ad_platform_campaigns pc where pc.organization_id = p_org and pc.seller_user_id = uid),
                'by_campaign', (select coalesce(jsonb_agg(x order by x.spend desc), '[]'::jsonb) from (
                    select pc.name, sum(d.spend_cents)::bigint as spend, sum(d.conversations)::bigint as conversations
                      from public.ad_platform_daily d
                      join public.ad_platform_campaigns pc on pc.id = d.platform_campaign_id
                      join public.ad_accounts ac on ac.id = pc.ad_account_id
                     where d.organization_id = p_org and pc.seller_user_id = uid and ac.enabled and d.day between p_from and p_to
                     group by pc.id, pc.name having sum(d.spend_cents) > 0 limit 10) x))
                from ads_cur c, ads a),
      'commission', jsonb_build_object(
        'rate_bp', private.seller_rate_bp(p_org, uid, today),
        'period', private.seller_commission(p_org, uid, p_from, p_to),
        'today', private.seller_commission(p_org, uid, today, today),
        'week', private.seller_commission(p_org, uid, wk, today),
        'month', private.seller_commission(p_org, uid, mo, today),
        'all', private.seller_commission(p_org, uid, date '2000-01-01', today),
        -- prevista: pedidos confirmados ainda a receber que não voltaram
        'forecast', (select coalesce(sum(private.apply_bp(x.total_cents - x.received_cents, private.seller_rate_bp(p_org, uid, today))), 0)
                       from public.orders x where x.organization_id = p_org and x.seller_user_id = uid and x.commercial_status = 'confirmed'
                        and x.financial_status in ('to_receive', 'partially_received') and x.logistics_status not in ('returning', 'returned')),
        'forecast_orders', (select count(*) from public.orders x where x.organization_id = p_org and x.seller_user_id = uid and x.commercial_status = 'confirmed'
                        and x.financial_status in ('to_receive', 'partially_received') and x.logistics_status not in ('returning', 'returned')),
        -- perdida: pedidos do período que frustraram ou foram estornados
        'lost', (select coalesce(sum(private.apply_bp(x.total_cents, private.seller_rate_bp(p_org, uid, (x.confirmed_at at time zone tz)::date))), 0)
                   from public.orders x where x.organization_id = p_org and x.seller_user_id = uid and x.commercial_status = 'confirmed'
                    and x.financial_status in ('frustrated', 'refunded') and (x.confirmed_at at time zone tz)::date between p_from and p_to)),
      'tiers', (
        select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'threshold', t.threshold_cents, 'reward', t.reward,
                 'scope', t.scope, 'metric', t.metric,
                 'actual', private.metric_value(p_org, t.metric, uid, case when t.scope = 'month' then mo else date '2000-01-01' end, today),
                 'reached_at', (select a.reached_at from public.revenue_tier_achievements a where a.tier_id = t.id and a.user_id = uid
                                 and a.period_key = case when t.scope = 'month' then to_char(mo, 'YYYY-MM') else 'all' end))
               order by t.scope, t.threshold_cents), '[]'::jsonb)
          from public.revenue_tiers t where t.organization_id = p_org and t.active),
      'top_products', (select coalesce(jsonb_agg(x order by x.qty desc), '[]'::jsonb) from (
          select i.description as name, sum(i.quantity)::bigint as qty, sum(i.total_cents)::bigint as cents
            from public.order_items i join o on o.id = i.order_id
           where i.organization_id = p_org and o.conf_l::date between p_from and p_to
           group by i.description order by 2 desc limit 6) x),
      'recent', (select coalesce(jsonb_agg(x order by x.at desc), '[]'::jsonb) from (
          select r.id, r.number, r.total_cents, r.commercial_status, r.logistics_status, r.financial_status, r.created_at as at,
                 (select c.name from public.customers c where c.id = r.customer_id) as customer
            from public.orders r where r.organization_id = p_org and r.seller_user_id = uid and r.commercial_status <> 'canceled'
           order by r.created_at desc limit 8) x)
    )
  );
end $$;
revoke execute on function public.seller_dashboard(uuid, uuid, date, date) from public, anon;
grant execute on function public.seller_dashboard(uuid, uuid, date, date) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Placas de faturamento acumulado (como as premiações dos gateways), em pedidos pagos.
-- Primeira meta: R$ 10 mil. Só para organizações reais que ainda não têm placas acumuladas de valor recebido;
-- o proprietário edita ou desativa em Equipe › Premiações.
-- ---------------------------------------------------------------------
insert into public.revenue_tiers (organization_id, name, threshold_cents, scope, metric)
select o.id, v.name, v.cents, 'all', 'orders_received_cents'
  from public.organizations o
  cross join (values ('Placa 10K', 1000000::bigint), ('Placa 50K', 5000000), ('Placa 100K', 10000000), ('Placa 250K', 25000000), ('Placa 500K', 50000000), ('Placa 1 Milhão', 100000000)) v(name, cents)
 where not o.is_demo
   and not exists (select 1 from public.revenue_tiers t where t.organization_id = o.id and t.scope = 'all' and t.metric = 'orders_received_cents')
on conflict do nothing;
