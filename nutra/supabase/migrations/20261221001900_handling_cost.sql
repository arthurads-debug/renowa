-- =====================================================================
-- Logística da 123log (separar e despachar): custo por pedido, cobrado à parte do frete no relatório deles (coluna Logística).
-- null = ainda não informado. Entra no lucro dos relatórios, na DRE e no lucro por anúncio, sempre separado do frete.
-- =====================================================================
alter table public.orders add column handling_cost_cents bigint check (handling_cost_cents is null or handling_cost_cents between 0 and 100000000);

drop function private.profit_orders(uuid, date, date);
create or replace function private.profit_orders(p_org uuid, p_from date, p_to date)
returns table (id uuid, number bigint, code text, d date, seller uuid, seller_code text, kit text, units bigint, sold bigint, net bigint, received bigint,
               product bigint, freight bigint, freight_state text, commission bigint, tax bigint, logistics text, financial text, handling bigint)
language sql stable security definer set search_path = '' as $$
  with o as (
    select x.*, (x.confirmed_at at time zone private.org_tz(p_org))::date as day,
           (case when x.financial_status = 'refunded' then 0
                 when x.financial_status = 'frustrated' or x.logistics_status = 'returned' then x.received_cents else x.total_cents end)::bigint as expected
      from public.orders x
     where x.organization_id = p_org and x.commercial_status = 'confirmed'
       and (x.confirmed_at at time zone private.org_tz(p_org))::date between p_from and p_to
  )
  select o.id, o.number::bigint, o.external_code, o.day, o.seller_user_id, o.external_seller_code, coalesce(i.kit, 'Sem itens'), coalesce(i.units, 0), o.total_cents::bigint, o.expected,
         o.received_cents::bigint, case when o.logistics_status = 'returned' then 0 else coalesce(i.cost, 0) end, coalesce(o.freight_cost_cents, 0),
         case when o.freight_cost_cents is not null then 'ok' when o.logistics_status = 'awaiting_shipment' then 'waiting' else 'missing' end,
         case when o.seller_user_id is null then 0 else private.apply_bp(o.expected, coalesce((
           select v.rate_bp from public.commission_plans pl join public.commission_plan_versions v on v.plan_id = pl.id
            where pl.organization_id = p_org and pl.active and (pl.user_id = o.seller_user_id or pl.user_id is null) and v.effective_from <= o.day
            order by (pl.user_id is null), v.effective_from desc limit 1), 0)) end,
         private.apply_bp(o.expected, coalesce((select s.value::int from public.cost_settings s where s.organization_id = p_org and s.kind = 'tax'
            and s.effective_from <= o.day order by s.effective_from desc limit 1), 0)),
         o.logistics_status, o.financial_status, o.handling_cost_cents
    from o left join lateral (
      select string_agg(coalesce(it.kit_label, it.description), ' + ' order by it.total_cents desc, it.id) as kit, sum(coalesce(it.kit_units, it.quantity))::bigint as units,
             sum(it.unit_cost_cents * it.quantity)::bigint as cost
        from public.order_items it where it.order_id = o.id) i on true
$$;

create or replace function public.profit_report(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.has_permission(p_org, 'reports.read') and private.has_permission(p_org, 'finance.read')) then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  return (
    with o as materialized (select * from private.profit_orders(p_org, p_from, p_to)),
    c as materialized (select * from private.cost_days(p_org, p_from, p_to)),
    s as (
      select o.*, case when o.seller is not null then o.seller::text else coalesce(o.seller_code, 'none') end as skey,
             coalesce(nullif(trim(pr.full_name), ''), pr.email, case when o.seller_code is not null then 'AfterPay · ' || o.seller_code end, 'Sem vendedora') as sname
        from o left join public.profiles pr on pr.id = o.seller
    ),
    od as (select d, count(*) as orders, sum(units) as units, sum(sold) as sold, sum(net) as net, sum(received) as received, sum(product) as product, sum(freight) as freight, coalesce(sum(handling), 0) as handling,
                  sum(commission) as commission, count(*) filter (where freight_state = 'waiting') as waiting, count(*) filter (where freight_state = 'missing') as missing from o group by d),
    cd as (select day, coalesce(sum(cents) filter (where kind = 'ads'), 0) as ads, coalesce(sum(cents) filter (where kind = 'salary'), 0) as salary,
                  coalesce(sum(cents) filter (where kind = 'tools'), 0) as tools, coalesce(sum(cents) filter (where kind = 'tax'), 0) as tax,
                  coalesce(sum(cents) filter (where kind = 'other'), 0) as other from c group by day),
    g as (select x::date as key, x::date::text as label, coalesce(od.orders, 0) as orders, coalesce(od.units, 0) as units, coalesce(od.sold, 0) as sold, coalesce(od.net, 0) as net,
                 coalesce(od.received, 0) as received, coalesce(od.product, 0) as product, coalesce(od.freight, 0) as freight, coalesce(od.handling, 0) as handling, coalesce(od.commission, 0) as commission,
                 coalesce(od.waiting, 0) as waiting, coalesce(od.missing, 0) as missing, coalesce(cd.ads, 0) as ads, coalesce(cd.salary, 0) as salary,
                 coalesce(cd.tools, 0) as tools, coalesce(cd.tax, 0) as tax, coalesce(cd.other, 0) as other
            from generate_series(p_from, p_to, interval '1 day') x left join od on od.d = x::date left join cd on cd.day = x::date),
    kits as (select kit as key, kit as label, count(*) as orders, sum(units) as units, sum(sold) as sold, sum(net) as net, sum(received) as received, sum(product) as product,
                    sum(freight) as freight, coalesce(sum(handling), 0) as handling, sum(commission) as commission, sum(tax) as tax, count(*) filter (where freight_state = 'waiting') as waiting,
                    count(*) filter (where freight_state = 'missing') as missing, min(sold) as min_sold, max(sold) as max_sold from o group by kit),
    sel as (select skey as key, max(sname) as label, count(*) as orders, sum(units) as units, sum(sold) as sold, sum(net) as net, sum(received) as received, sum(product) as product,
                   sum(freight) as freight, coalesce(sum(handling), 0) as handling, sum(commission) as commission, sum(tax) as tax, count(*) filter (where freight_state = 'waiting') as waiting,
                   count(*) filter (where freight_state = 'missing') as missing from s group by skey)
    select jsonb_build_object(
      'total', (select jsonb_build_object('orders', sum(orders), 'units', sum(units), 'sold', sum(sold), 'net', sum(net), 'received', sum(received), 'product', sum(product),
                  'freight', sum(freight), 'handling', sum(handling), 'ads', sum(ads), 'salary', sum(salary), 'commission', sum(commission), 'tools', sum(tools), 'tax', sum(tax), 'other', sum(other),
                  'waiting', sum(waiting), 'missing', sum(missing),
                  'handling_missing', (select count(*) from o where o.handling is null and o.freight_state <> 'waiting')) from g),
      'configured', to_jsonb(private.cost_overrides(p_org)),
      'settings', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'from', effective_from, 'value', value) order by kind, effective_from desc), '[]'::jsonb)
                     from public.cost_settings where organization_id = p_org),
      'commission_bp', (select v.rate_bp from public.commission_plans pl join public.commission_plan_versions v on v.plan_id = pl.id
                         where pl.organization_id = p_org and pl.active and pl.user_id is null and v.effective_from <= (now() at time zone private.org_tz(p_org))::date
                         order by v.effective_from desc limit 1),
      'commission_plans', (select count(*) from public.commission_plans where organization_id = p_org and active),
      'no_seller', (select count(*) from o where seller is null),
      'days', (select coalesce(jsonb_agg(to_jsonb(g) order by key), '[]'::jsonb) from g),
      'kits', (select coalesce(jsonb_agg(to_jsonb(k) order by sold desc, key), '[]'::jsonb) from kits k),
      'sellers', (select coalesce(jsonb_agg(to_jsonb(x) order by sold desc, key), '[]'::jsonb) from sel x),
      'orders', (select coalesce(jsonb_agg(to_jsonb(x) order by x.d desc, x.number desc), '[]'::jsonb) from (
          select id, number, code, d, sname as seller, kit, units, sold, net, received, product, freight, handling, freight_state, commission, tax, logistics, financial
            from s order by d desc, number desc limit 1000) x)
    )
  );
end $$;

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
       where organization_id = p_org and status <> 'canceled' and competence_date between p_from and p_to
         and not (category = any(private.cost_overrides(p_org))) group by category
      union all
      -- anúncios importados e valores definidos em Relatórios › Custos e lucro ocupam o lugar das despesas da mesma categoria
      select case kind when 'ads' then 'marketing' when 'salary' then 'payroll' when 'tools' then 'software' else 'taxes' end, sum(cents)::bigint
        from private.cost_days(p_org, p_from, p_to) where configured and cents <> 0 group by 1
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
      'handling_cost_cents', (select coalesce(sum(handling_cost_cents), 0) from o),
      'commissions_cents', (select c from comm),
      'expenses', (select coalesce(jsonb_object_agg(category, c), '{}'::jsonb) from exp where category <> 'commission'),
      'commission_payables_cents', (select coalesce(sum(c), 0) from exp where category = 'commission'),
      'cash_in_cents', (select coalesce(sum(amount_cents), 0) from public.order_payments where organization_id = p_org
                          and (paid_at at time zone tz)::date between p_from and p_to),
      'cash_out_cents', (select coalesce(sum(paid_cents), 0) from public.payables where organization_id = p_org and status = 'paid'
                           and (paid_at at time zone tz)::date between p_from and p_to)
    ));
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
      select o.id, o.campaign_id, o.conversation_id, o.ad_code_id, o.total_cents, o.received_cents,
             coalesce((select sum(i.quantity * i.unit_cost_cents) from public.order_items i
                        where i.organization_id = p_org and i.order_id = o.id), 0)::bigint + coalesce(o.freight_cost_cents, 0) + coalesce(o.handling_cost_cents, 0) as cost_cents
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
      select x.ad, count(*) as n, sum(x.total_cents) as rev, sum(x.received_cents) as rec, sum(x.cost_cents) as cost
        from (select coalesce(ac.ad_external_id, v.ad_source_id) as ad, oc.total_cents, oc.received_cents, oc.cost_cents
                from oc left join public.ad_codes ac on ac.id = oc.ad_code_id
                left join public.conversations v on v.id = oc.conversation_id and v.organization_id = p_org) x
       where x.ad is not null and (p_accounts is null or x.ad in (select external_id from sel_ads)) group by 1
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

create or replace function public.log123_freight_save(p_org uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r record; oid uuid; saved int := 0; same int := 0; unknown text[] := '{}';
begin
  if not private.has_permission(p_org, 'finance.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then raise exception 'lista inválida' using errcode = '23514'; end if;
  for r in select x ->> 'number' as num, (x ->> 'cents')::bigint as cents, (x ->> 'handling')::bigint as handling from jsonb_array_elements(p_rows) x loop
    select h.order_id into oid from public.log123_shipments h where h.organization_id = p_org and h.remote_number = r.num;
    if oid is null then unknown := unknown || r.num; continue; end if;
    -- tabela sem a coluna Logística não apaga o que já estava gravado
    update public.orders set freight_cost_cents = r.cents, handling_cost_cents = coalesce(r.handling, handling_cost_cents)
     where id = oid and organization_id = p_org and (freight_cost_cents is distinct from r.cents or handling_cost_cents is distinct from coalesce(r.handling, handling_cost_cents));
    if found then saved := saved + 1; else same := same + 1; end if;
  end loop;
  return jsonb_build_object('saved', saved, 'same', same, 'unknown', to_jsonb(unknown));
end $$;

revoke execute on function private.profit_orders(uuid, date, date) from public, anon, authenticated;
grant execute on function private.profit_orders(uuid, date, date) to service_role;
