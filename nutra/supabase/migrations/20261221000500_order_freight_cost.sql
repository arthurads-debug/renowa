-- =====================================================================
-- Custo do frete por pedido: quanto a empresa paga para entregar (não é o frete cobrado do cliente, shipping_cents).
-- null = ainda não informado. Entra no lucro da DRE, do relatório completo e do tráfego.
-- Quem lança: finance.manage. A API da 123log não informa esse valor.
-- =====================================================================
alter table public.orders add column freight_cost_cents bigint check (freight_cost_cents is null or freight_cost_cents between 0 and 100000000);

create or replace function public.order_freight_cost(p_org uuid, p_order uuid, p_cents bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'finance.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.orders set freight_cost_cents = p_cents where id = p_order and organization_id = p_org and commercial_status = 'confirmed';
  if not found then raise exception 'pedido confirmado não encontrado' using errcode = 'P0002'; end if;
end $$;
revoke execute on function public.order_freight_cost(uuid, uuid, bigint) from public, anon;
grant execute on function public.order_freight_cost(uuid, uuid, bigint) to authenticated, service_role;

create or replace function public.dre(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
begin
  if not private.has_permission(p_org, 'finance.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  return (
    with o as (
      select * from public.orders where organization_id = p_org and commercial_status = 'confirmed'
         and (confirmed_at at time zone tz)::date between p_from and p_to
    ), rec as (
      select x.seller_user_id as uid, x.received_cents, (x.received_at at time zone tz)::date as d
        from public.orders x where x.organization_id = p_org and x.financial_status = 'received' and x.seller_user_id is not null
         and (x.received_at at time zone tz)::date between p_from and p_to
    ), comm as (
      select coalesce(sum(private.apply_bp(r.received_cents, coalesce((
        select v.rate_bp from public.commission_plans pl join public.commission_plan_versions v on v.plan_id = pl.id
         where pl.organization_id = p_org and pl.active and (pl.user_id = r.uid or pl.user_id is null) and v.effective_from <= r.d
         order by (pl.user_id is null), v.effective_from desc limit 1), 0))), 0) as c from rec r
    ), exp as (
      select category, sum(amount_cents) as c from public.payables
       where organization_id = p_org and status <> 'canceled' and competence_date between p_from and p_to group by category
    )
    select jsonb_build_object(
      'orders', (select count(*) from o),
      'gross_cents', (select coalesce(sum(subtotal_cents), 0) from o),
      'discounts_cents', (select coalesce(sum(discount_cents), 0) from o),
      'shipping_cents', (select coalesce(sum(shipping_cents), 0) from o),
      'frustrated_cents', (select coalesce(sum(total_cents - received_cents), 0) from o where financial_status = 'frustrated'),
      'refunded_cents', (select coalesce(sum(total_cents), 0) from o where financial_status = 'refunded'),
      'returned_cents', (select coalesce(sum(total_cents - received_cents), 0) from o where logistics_status = 'returned' and financial_status not in ('frustrated', 'refunded')),
      'cogs_cents', (select coalesce(sum(i.unit_cost_cents * i.quantity), 0) from public.order_items i join o on o.id = i.order_id
                       where o.logistics_status <> 'returned'),
      -- devolvido também paga o transporte, então entra aqui (ao contrário do custo da mercadoria, que volta)
      'freight_cost_cents', (select coalesce(sum(freight_cost_cents), 0) from o),
      'freight_missing', (select count(*) from o where freight_cost_cents is null),
      'commissions_cents', (select c from comm),
      'expenses', (select coalesce(jsonb_object_agg(category, c), '{}'::jsonb) from exp where category <> 'commission'),
      'commission_payables_cents', (select coalesce(sum(c), 0) from exp where category = 'commission'),
      'cash_in_cents', (select coalesce(sum(amount_cents), 0) from public.order_payments where organization_id = p_org
                          and (paid_at at time zone tz)::date between p_from and p_to),
      'cash_out_cents', (select coalesce(sum(paid_cents), 0) from public.payables where organization_id = p_org and status = 'paid'
                           and (paid_at at time zone tz)::date between p_from and p_to)
    ));
end $$;

create or replace function public.owner_report(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  tz text := private.org_tz(p_org);
  len int; pf date; pt date;
begin
  if not private.has_permission(p_org, 'reports.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  len := p_to - p_from + 1; pt := p_from - 1; pf := p_from - len;

  return (
    with o as (
      select x.id, x.customer_id, x.seller_user_id, x.external_seller_code, x.total_cents, x.received_cents,
             x.logistics_status, x.financial_status, x.shipping_address,
             (x.confirmed_at at time zone tz) as at_l, (x.confirmed_at at time zone tz)::date as d,
             (coalesce(x.received_at, x.updated_at) at time zone tz)::date as rd,
             coalesce((select sum(i.quantity * i.unit_cost_cents) from public.order_items i where i.order_id = x.id), 0)::bigint as cost, x.freight_cost_cents as freight
        from public.orders x
       where x.organization_id = p_org and x.commercial_status = 'confirmed'
         and (x.confirmed_at at time zone tz)::date between pf and p_to
    ),
    cur as (select * from o where d between p_from and p_to),
    prev as (select * from o where d between pf and pt),
    paid_cur as (
      select coalesce(sum(x.received_cents), 0)::bigint as cents, count(*) as n
        from public.orders x
       where x.organization_id = p_org and x.commercial_status = 'confirmed' and x.financial_status in ('received', 'partially_received')
         and (coalesce(x.received_at, x.updated_at) at time zone tz)::date between p_from and p_to
    ),
    paid_prev as (
      select coalesce(sum(x.received_cents), 0)::bigint as cents
        from public.orders x
       where x.organization_id = p_org and x.commercial_status = 'confirmed' and x.financial_status in ('received', 'partially_received')
         and (coalesce(x.received_at, x.updated_at) at time zone tz)::date between pf and pt
    ),
    spend as (
      select d.day, sum(d.spend_cents)::bigint as cents, sum(d.conversations)::bigint as conv
        from public.ad_platform_daily d
        join public.ad_platform_campaigns pc on pc.id = d.platform_campaign_id
        join public.ad_accounts a on a.id = pc.ad_account_id
       where d.organization_id = p_org and a.enabled and d.day between pf and p_to
       group by d.day
    ),
    kpi as (
      select
        (select coalesce(sum(total_cents), 0) from cur) as sold, (select count(*) from cur) as orders,
        (select coalesce(sum(total_cents), 0) from prev) as p_sold, (select count(*) from prev) as p_orders,
        (select cents from paid_cur) as paid, (select n from paid_cur) as paid_n, (select cents from paid_prev) as p_paid,
        (select coalesce(sum(cost), 0) from cur) as cost,
        (select coalesce(sum(freight), 0) from cur) as freight, (select count(*) from cur where freight is null) as freight_missing,
        (select count(*) from cur where financial_status = 'frustrated') as frustrated,
        (select coalesce(sum(total_cents), 0) from cur where financial_status = 'frustrated') as frustrated_cents,
        (select count(*) from prev where financial_status = 'frustrated') as p_frustrated,
        (select count(*) from cur where logistics_status = 'delivered') as delivered,
        (select count(*) from prev where logistics_status = 'delivered') as p_delivered,
        (select coalesce(sum(total_cents - received_cents), 0) from cur where financial_status in ('to_receive', 'partially_received')
            and logistics_status not in ('returning', 'returned')) as to_receive,
        (select coalesce(sum(cents), 0) from spend where day between p_from and p_to) as spend,
        (select coalesce(sum(cents), 0) from spend where day between pf and pt) as p_spend,
        (select coalesce(sum(conv), 0) from spend where day between p_from and p_to) as conversations,
        (select count(distinct customer_id) from cur) as customers,
        (select count(distinct c.customer_id) from cur c where exists (
            select 1 from public.orders y where y.organization_id = p_org and y.customer_id = c.customer_id and y.commercial_status = 'confirmed'
               and (y.confirmed_at at time zone tz)::date < p_from)) as returning
    )
    select jsonb_build_object(
      'from', p_from, 'to', p_to, 'prev_from', pf, 'prev_to', pt,
      'kpi', (select to_jsonb(k) from kpi k),
      'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', g::date,
            'sold', coalesce((select sum(total_cents) from cur where d = g::date), 0),
            'orders', (select count(*) from cur where d = g::date),
            'paid', coalesce((select sum(x.received_cents) from public.orders x where x.organization_id = p_org and x.commercial_status = 'confirmed'
                       and x.financial_status in ('received', 'partially_received') and (coalesce(x.received_at, x.updated_at) at time zone tz)::date = g::date), 0),
            'spend', coalesce((select cents from spend s where s.day = g::date), 0)) order by g), '[]'::jsonb)
          from generate_series(p_from, p_to, interval '1 day') g),
      'funnel', (select jsonb_build_object(
            'confirmed', count(*),
            'shipped', count(*) filter (where logistics_status <> 'awaiting_shipment'),
            'delivered', count(*) filter (where logistics_status = 'delivered'),
            'paid', count(*) filter (where financial_status in ('received', 'partially_received')),
            'returned', count(*) filter (where logistics_status in ('returning', 'returned')),
            'incident', count(*) filter (where logistics_status = 'incident')) from cur),
      'financial', (select coalesce(jsonb_agg(jsonb_build_object('status', financial_status, 'n', n, 'cents', cents) order by n desc), '[]'::jsonb)
          from (select financial_status, count(*) as n, sum(total_cents)::bigint as cents from cur group by 1) f),
      'logistics', (select coalesce(jsonb_agg(jsonb_build_object('status', logistics_status, 'n', n) order by n desc), '[]'::jsonb)
          from (select logistics_status, count(*) as n from cur group by 1) f),
      'heat', (select coalesce(jsonb_agg(jsonb_build_object('dow', dow, 'h', h, 'n', n)), '[]'::jsonb)
          from (select extract(isodow from at_l)::int as dow, extract(hour from at_l)::int as h, count(*) as n from cur group by 1, 2) hh),
      'states', (select coalesce(jsonb_agg(jsonb_build_object('uf', uf, 'n', n, 'cents', cents, 'paid', paid) order by n desc), '[]'::jsonb)
          from (select upper(nullif(trim(shipping_address->>'state'), '')) as uf, count(*) as n, sum(total_cents)::bigint as cents,
                       count(*) filter (where financial_status in ('received', 'partially_received')) as paid
                  from cur group by 1 order by 2 desc limit 12) s),
      'products', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'qty', qty, 'cents', cents, 'cost', cost) order by cents desc), '[]'::jsonb)
          from (select i.description as name, sum(i.quantity)::bigint as qty, sum(i.total_cents)::bigint as cents, sum(i.quantity * i.unit_cost_cents)::bigint as cost
                  from public.order_items i join cur c on c.id = i.order_id group by i.description order by 3 desc limit 10) p),
      'sellers', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'orders', n, 'cents', cents, 'paid', paid, 'frustrated', fr) order by cents desc), '[]'::jsonb)
          from (select coalesce(nullif(trim(pr.full_name), ''), pr.email, case when c.external_seller_code is not null then 'AfterPay · ' || c.external_seller_code end, 'Sem vendedora') as name,
                       count(*) as n, sum(c.total_cents)::bigint as cents, sum(c.received_cents)::bigint as paid,
                       count(*) filter (where c.financial_status = 'frustrated') as fr
                  from cur c left join public.profiles pr on pr.id = coalesce(c.seller_user_id,
                       (select ap.user_id from public.afterpay_people ap where ap.organization_id = p_org and ap.code = c.external_seller_code))
                 group by 1 order by 3 desc limit 12) s)
    )
  );
end $$;

create or replace function public.traffic_ads(p_org uuid, p_from date, p_to date, p_accounts uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
  camps uuid[] := case when p_accounts is null then null else array(select distinct pc.campaign_id from public.ad_platform_campaigns pc join public.ad_accounts a on a.id = pc.ad_account_id where a.organization_id = p_org and a.id = any(p_accounts) and pc.campaign_id is not null) end;
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  return (
    with oc as (
      select o.id, o.campaign_id, o.conversation_id, o.total_cents, o.received_cents,
             coalesce((select sum(i.quantity * i.unit_cost_cents) from public.order_items i
                        where i.organization_id = p_org and i.order_id = o.id), 0)::bigint + coalesce(o.freight_cost_cents, 0) as cost_cents
        from public.orders o
       where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
         and (p_accounts is null or o.campaign_id = any(camps))
    ), sel_ads as (
      select a.external_id from public.ad_platform_ads a join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
       where p_accounts is not null and a.organization_id = p_org and pc.ad_account_id = any(p_accounts)
    ), costs as (
      select coalesce(campaign_id::text, 'none') as k, sum(cost_cents) as cost from oc group by 1
    ), sp as (
      select a.external_id as ad, max(a.name) as name, max(a.adset_name) as adset, max(pc.name) as pcampaign,
             sum(d.spend_cents)::bigint as spend, sum(d.impressions)::bigint as imp, sum(d.clicks)::bigint as clk, sum(d.conversations)::bigint as mconv
        from public.ad_platform_ad_daily d
        join public.ad_platform_ads a on a.id = d.platform_ad_id
        join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
        join public.ad_accounts acc on acc.id = pc.ad_account_id
       where d.organization_id = p_org and d.day between p_from and p_to and acc.enabled
         and (p_accounts is null or acc.id = any(p_accounts))
         and pc.campaign_id is not null
       group by a.external_id
    ), cv as (
      select v.ad_source_id as ad, count(*) as n, max(v.ad_headline) as headline from public.conversations v
       where v.organization_id = p_org and v.ad_source_id is not null
         and (v.created_at at time zone tz)::date between p_from and p_to
         and (p_accounts is null or v.ad_source_id in (select external_id from sel_ads))
       group by 1
    ), od as (
      select v.ad_source_id as ad, count(*) as n, sum(oc.total_cents) as rev, sum(oc.received_cents) as rec, sum(oc.cost_cents) as cost
        from oc join public.conversations v on v.id = oc.conversation_id and v.organization_id = p_org
       where v.ad_source_id is not null and (p_accounts is null or v.ad_source_id in (select external_id from sel_ads)) group by 1
    ), keys as (
      select ad from sp union select ad from cv union select ad from od
    ), rows as (
      select k.ad, sp.name, sp.adset, sp.pcampaign, cv.headline,
             coalesce(sp.spend, 0) as spend, coalesce(sp.imp, 0) as imp, coalesce(sp.clk, 0) as clk,
             greatest(coalesce(cv.n, 0), coalesce(sp.mconv, 0)) as conversations, coalesce(od.n, 0) as orders, coalesce(od.rev, 0) as rev,
             coalesce(od.rec, 0) as rec, coalesce(od.cost, 0) as cost
        from keys k left join sp on sp.ad = k.ad left join cv on cv.ad = k.ad left join od on od.ad = k.ad
       order by coalesce(sp.spend, 0) desc, coalesce(od.rev, 0) desc, greatest(coalesce(cv.n, 0), coalesce(sp.mconv, 0)) desc
       limit 100
    )
    select jsonb_build_object(
      'costs', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'cost_cents', cost)) from costs), '[]'::jsonb),
      'ads', coalesce((select jsonb_agg(jsonb_build_object(
          'ad_id', r.ad,
          'name', coalesce(r.name, (select a.name from public.ad_platform_ads a where a.organization_id = p_org and a.external_id = r.ad order by a.updated_at desc limit 1), r.headline),
          'adset', coalesce(r.adset, (select a.adset_name from public.ad_platform_ads a where a.organization_id = p_org and a.external_id = r.ad order by a.updated_at desc limit 1)),
          'campaign', coalesce((select c.name from public.campaigns c where c.id = private.ad_campaign_for(p_org, r.ad)), r.pcampaign),
          'spend_cents', r.spend, 'impressions', r.imp, 'clicks', r.clk,
          'conversations', r.conversations, 'orders', r.orders, 'revenue_cents', r.rev, 'received_cents', r.rec, 'cost_cents', r.cost,
          'profit_cents', r.rev - r.cost - r.spend,
          'roas', case when r.spend > 0 then round(r.rec::numeric / r.spend, 2) end)) from rows r), '[]'::jsonb)
    )
  );
end $$;
