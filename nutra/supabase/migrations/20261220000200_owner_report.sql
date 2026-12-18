-- =====================================================================
-- Relatório completo do proprietário: indicadores com comparação ao período anterior, evolução diária
-- (vendido, recebido, anúncio), funil do pedido, situação dos pagamentos, dia da semana × hora,
-- estados, produtos, vendedoras (inclusive códigos da AfterPay sem login) e clientes novos × recorrentes.
-- Sem dados pessoais de clientes: só agregados.
-- =====================================================================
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
             coalesce((select sum(i.quantity * i.unit_cost_cents) from public.order_items i where i.order_id = x.id), 0)::bigint as cost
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
revoke execute on function public.owner_report(uuid, date, date) from public, anon;
grant execute on function public.owner_report(uuid, date, date) to authenticated, service_role;
