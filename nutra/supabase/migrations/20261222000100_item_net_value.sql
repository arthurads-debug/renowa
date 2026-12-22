-- =====================================================================
-- Valor real de cada item nos relatórios por produto e kit: a parte dele no que foi vendido no pedido, já com o desconto.
-- Antes somavam o preço dos itens, que arredonda para cima (6 frascos por R$ 688 viravam R$ 688,02) e ignora desconto.
-- Diferença entre acumulados arredondados: a soma dos itens fecha sempre com o pedido, sem sobrar nem faltar centavo.
-- =====================================================================
create or replace function private.item_net(p_item uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select (case when w.whole > 0 then round((o.total_cents - o.shipping_cents)::numeric * w.upto / w.whole)
                                   - round((o.total_cents - o.shipping_cents)::numeric * (w.upto - i.total_cents) / w.whole) else 0 end)::bigint
    from public.order_items i join public.orders o on o.id = i.order_id
   cross join lateral (select sum(x.total_cents) as whole, sum(x.total_cents) filter (where x.id <= i.id) as upto
                         from public.order_items x where x.order_id = i.order_id) w
   where i.id = p_item
$$;
revoke execute on function private.item_net(uuid) from public, anon, authenticated;
grant execute on function private.item_net(uuid) to service_role;

create or replace function public.dashboard_summary(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  tz text := private.org_tz(p_org);
  today date := (now() at time zone tz)::date;
  f date := least(p_from, p_to);
  t date := greatest(p_from, p_to);
  out jsonb;
begin
  if not private.has_permission(p_org, 'dashboard.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if f is null or t is null then raise exception 'período inválido' using errcode = '22023'; end if;
  if t - f > 400 then f := t - 400; end if;
  with conf as (
    select o.*, (o.confirmed_at at time zone tz)::date as d from public.orders o
     where o.organization_id = p_org and o.commercial_status = 'confirmed'
  )
  select jsonb_build_object(
    'today', jsonb_build_object(
      'orders', (select count(*) from conf where d = today),
      'cents', (select coalesce(sum(total_cents), 0) from conf where d = today)),
    'month', jsonb_build_object(
      'orders', (select count(*) from conf where d between f and t),
      'cents', (select coalesce(sum(total_cents), 0) from conf where d between f and t),
      'delivered', (select count(*) from conf where logistics_status = 'delivered' and (delivered_at at time zone tz)::date between f and t),
      'received_cents', (select coalesce(sum(received_cents), 0) from conf where financial_status in ('received', 'partially_received')
                           and (coalesce(received_at, updated_at) at time zone tz)::date between f and t),
      'canceled', (select count(*) from public.orders o where o.organization_id = p_org and o.commercial_status = 'canceled'
                     and (o.canceled_at at time zone tz)::date between f and t)),
    'drafts', (select count(*) from public.orders o where o.organization_id = p_org and o.commercial_status = 'draft'),
    'to_receive_cents', (select coalesce(sum(total_cents - received_cents), 0) from conf where financial_status in ('to_receive', 'partially_received')),
    'logistics', (select coalesce(jsonb_object_agg(logistics_status, n), '{}'::jsonb)
                    from (select logistics_status, count(*) n from conf where d between f and t group by 1) x),
    'financial', (select coalesce(jsonb_object_agg(financial_status, n), '{}'::jsonb)
                    from (select financial_status, count(*) n from conf where d between f and t group by 1) x),
    'series', (select coalesce(jsonb_agg(jsonb_build_object('day', g::date, 'orders', coalesce(s.n, 0), 'cents', coalesce(s.c, 0)) order by g), '[]'::jsonb)
                 from generate_series(f, t, interval '1 day') g
                 left join (select d, count(*) n, sum(total_cents) c from conf where d between f and t group by d) s on s.d = g::date),
    'top_products', (select coalesce(jsonb_agg(x order by x.cents desc), '[]'::jsonb) from (
                       select coalesce(km.name, i.description) as name,
                              sum(case when km.kit_id is null or i.kit_id is not null then i.quantity else greatest(1, i.quantity / km.per) end) as qty,
                              sum(private.item_net(i.id)) as cents
                         from public.order_items i join conf on conf.id = i.order_id
                         left join lateral private.item_kit_match(i.organization_id, i.product_id, i.kit_id, i.quantity) km on true
                        where conf.d between f and t group by 1 order by 3 desc limit 5) x),
    'sellers', (select coalesce(jsonb_agg(x order by x.cents desc), '[]'::jsonb) from (
                  select coalesce(p.full_name, split_part(p.email, '@', 1)) as name, count(*) as orders, sum(conf.total_cents) as cents
                    from conf join public.profiles p on p.id = conf.seller_user_id
                   where conf.d between f and t group by p.full_name, p.email order by 3 desc limit 5) x),
    'pipeline_open_cents', (select coalesce(sum(value_cents), 0) from public.deals where organization_id = p_org and status = 'open'),
    'pipeline_open', (select count(*) from public.deals where organization_id = p_org and status = 'open'),
    'tasks_open', (select count(*) from public.tasks where organization_id = p_org and status = 'open'),
    'tasks_overdue', (select count(*) from public.tasks where organization_id = p_org and status = 'open' and due_at < now()),
    'customers', (select count(*) from public.customers where organization_id = p_org),
    'timezone', tz, 'today_date', today, 'month_start', f, 'period_end', t
  ) into out;
  return out;
end $$;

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
      'top_products', (select coalesce(jsonb_agg(x order by x.qty desc, x.cents desc), '[]'::jsonb) from (
          select coalesce(km.name, i.description) as name,
                 sum(case when km.kit_id is null or i.kit_id is not null then i.quantity else greatest(1, i.quantity / km.per) end)::bigint as qty,
                 sum(private.item_net(i.id))::bigint as cents
            from public.order_items i join o on o.id = i.order_id
            left join lateral private.item_kit_match(i.organization_id, i.product_id, i.kit_id, i.quantity) km on true
           where i.organization_id = p_org and o.conf_l::date between p_from and p_to
           group by 1 order by 2 desc, 3 desc limit 6) x),
      'recent', (select coalesce(jsonb_agg(x order by x.at desc), '[]'::jsonb) from (
          select r.id, r.number, r.total_cents, r.commercial_status, r.logistics_status, r.financial_status, r.created_at as at,
                 (select c.name from public.customers c where c.id = r.customer_id) as customer
            from public.orders r where r.organization_id = p_org and r.seller_user_id = uid and r.commercial_status <> 'canceled'
           order by r.created_at desc limit 8) x)
    )
  );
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
          from (select i.description as name, sum(i.quantity)::bigint as qty, sum(private.item_net(i.id))::bigint as cents, sum(i.quantity * i.unit_cost_cents)::bigint as cost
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

create or replace function public.sales_report(p_org uuid, p_from date, p_to date, p_group text)
returns table (key text, label text, orders bigint, quantity bigint, total_cents bigint, received_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
begin
  if not private.has_permission(p_org, 'reports.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  if p_group = 'day' then
    return query
      select d::text, to_char(d, 'DD/MM/YYYY'), count(*)::bigint,
             (select coalesce(sum(i.quantity), 0) from public.order_items i where i.order_id = any(array_agg(o.id)))::bigint,
             sum(o.total_cents)::bigint, sum(o.received_cents)::bigint
        from (select o.*, (o.confirmed_at at time zone tz)::date d from public.orders o
               where o.organization_id = p_org and o.commercial_status = 'confirmed') o
       where o.d between p_from and p_to group by d order by d;
  elsif p_group = 'seller' then
    return query
      select coalesce(o.seller_user_id::text, '-'), coalesce(p.full_name, p.email, 'Sem vendedor'), count(*)::bigint,
             (select coalesce(sum(i.quantity), 0) from public.order_items i where i.order_id = any(array_agg(o.id)))::bigint,
             sum(o.total_cents)::bigint, sum(o.received_cents)::bigint
        from public.orders o left join public.profiles p on p.id = o.seller_user_id
       where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
       group by o.seller_user_id, p.full_name, p.email order by 5 desc;
  elsif p_group = 'product' then
    return query
      select coalesce(i.product_id, i.kit_id)::text, i.description, count(distinct o.id)::bigint, sum(i.quantity)::bigint,
             sum(private.item_net(i.id))::bigint, null::bigint
        from public.order_items i join public.orders o on o.id = i.order_id
       where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
       group by coalesce(i.product_id, i.kit_id), i.description order by 5 desc;
  else
    raise exception 'agrupamento inválido' using errcode = '23514';
  end if;
end $$;

create or replace function public.stock_report(p_org uuid, p_from date, p_to date)
returns table (product_id uuid, sku text, name text, tracked boolean, sold bigint, revenue_cents bigint, canceled bigint, returned bigint,
               purchased bigint, losses bigint, adjustments bigint, balance integer, stock_value_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
begin
  if not (private.has_permission(p_org, 'reports.read') or private.has_permission(p_org, 'products.read')) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  return query
    with sales as (
      select coalesce(i.product_id, ki.product_id) as pid, sum(i.quantity * coalesce(ki.quantity, 1))::bigint as q,
             -- receita do item rateada entre os produtos do kit pelo preço avulso
             round(sum(case when ki.product_id is null then private.item_net(i.id)
                            else private.item_net(i.id) * (ki.quantity * pp.price_cents)::numeric
                                 / nullif((select sum(k2.quantity * p2.price_cents) from public.kit_items k2 join public.products p2 on p2.id = k2.product_id where k2.kit_id = i.kit_id), 0) end))::bigint as rev
        from public.orders o join public.order_items i on i.order_id = o.id
        left join public.kit_items ki on ki.kit_id = i.kit_id left join public.products pp on pp.id = ki.product_id
       where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
       group by 1
    ), mv as (
      select m.product_id as pid,
             coalesce(sum(m.quantity) filter (where m.kind = 'cancel'), 0)::bigint as canc,
             coalesce(sum(m.quantity) filter (where m.kind = 'return'), 0)::bigint as ret,
             coalesce(sum(m.quantity) filter (where m.kind = 'purchase'), 0)::bigint as pur,
             coalesce(-sum(m.quantity) filter (where m.kind = 'loss'), 0)::bigint as los,
             coalesce(sum(m.quantity) filter (where m.kind in ('adjustment', 'count')), 0)::bigint as adj
        from public.stock_movements m
       where m.organization_id = p_org and (m.created_at at time zone tz)::date between p_from and p_to
       group by 1
    )
    select p.id, p.sku, p.name, s.product_id is not null, coalesce(sa.q, 0), coalesce(sa.rev, 0), coalesce(mv.canc, 0), coalesce(mv.ret, 0),
           coalesce(mv.pur, 0), coalesce(mv.los, 0), coalesce(mv.adj, 0), coalesce(s.quantity, 0),
           (greatest(coalesce(s.quantity, 0), 0) * p.cost_cents)::bigint
      from public.products p left join public.stock_items s on s.product_id = p.id
      left join sales sa on sa.pid = p.id left join mv on mv.pid = p.id
     where p.organization_id = p_org and (p.active or sa.q is not null or mv.pid is not null)
     order by coalesce(sa.q, 0) desc, p.name;
end $$;

-- A versão sem período (painéis antigos) recebe a mesma troca, sobre a definição vigente
do $mig$
declare def text := pg_get_functiondef('public.dashboard_summary(uuid)'::regprocedure); a text := 'sum(i.total_cents) as cents';
begin
  if (length(def) - length(replace(def, a, ''))) / length(a) <> 1 then raise exception 'trecho não encontrado em dashboard_summary(uuid)'; end if;
  execute replace(def, a, 'sum(private.item_net(i.id)) as cents');
end $mig$;
