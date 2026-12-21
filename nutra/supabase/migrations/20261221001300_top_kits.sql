-- =====================================================================
-- Mais vendidos agrupados por kit. A 123log manda "UROVIX - VENDA DIRETA" com 4 ou 6 frascos; quando a empresa tem um kit
-- cadastrado com exatamente esse produto nessa quantidade, a venda conta como esse kit ("Kit 4 frascos…", "Kit 6 frascos…")
-- no painel da vendedora, na visão geral e nos relatórios (nome do kit guardado no item).
-- =====================================================================
create or replace function private.item_kit_match(p_org uuid, p_product uuid, p_kit uuid, p_qty integer)
returns table (kit_id uuid, name text, per integer)
language sql stable security definer set search_path = '' as $$
  -- kit escolhido no lançamento
  select k.id, k.name, greatest(1, coalesce((select sum(x.quantity) from public.kit_items x where x.kit_id = k.id), 1))::int
    from public.kits k where p_kit is not null and k.organization_id = p_org and k.id = p_kit
  union all
  -- produto avulso na quantidade exata de um kit de um produto só (ex.: 4 ou 6 frascos de Urovix)
  (select k.id, k.name, p_qty
     from public.kits k
    where p_kit is null and p_product is not null and k.organization_id = p_org
      and (select count(*) from public.kit_items x where x.kit_id = k.id) = 1
      and exists (select 1 from public.kit_items x where x.kit_id = k.id and x.product_id = p_product and x.quantity = p_qty)
    order by k.active desc, k.created_at limit 1)
$$;
revoke execute on function private.item_kit_match(uuid, uuid, uuid, integer) from public, anon, authenticated;

-- nome do kit guardado no item (relatórios de lucro "Por kit" e "Kits vendidos")
create or replace function private.item_kit(p_org uuid, p_product uuid, p_kit uuid, p_desc text, p_qty integer, out label text, out units integer)
language plpgsql stable security definer set search_path = '' as $$
declare f record;
begin
  if p_kit is not null then
    select k.name, greatest(1, coalesce((select sum(x.quantity) from public.kit_items x where x.kit_id = k.id), 1))::int as n into f
      from public.kits k where k.organization_id = p_org and k.id = p_kit;
    label := left(coalesce(f.name, p_desc), 200); units := coalesce(f.n, 1) * p_qty; return;
  end if;
  select m.name into f from private.item_kit_match(p_org, p_product, null, p_qty) m limit 1;
  if found then label := left(f.name, 200); units := p_qty; return; end if;
  -- oferta própria da 123log (conteúdo fixo): vale o nome dela
  select o.name, coalesce(o.stock_units, 1) as n into f from public.log123_offers o
   where o.organization_id = p_org and not o.per_unit and o.name = p_desc and coalesce(o.stock_units, 1) > 1 limit 1;
  if found then label := left(f.name, 200); units := f.n * p_qty; return; end if;
  units := p_qty;
  label := case when p_qty in (4, 6) then 'Kit ' || p_qty || ' unidades' else 'Oferta personalizada · ' || p_qty || ' un.' end;
end $$;
update public.order_items i set (kit_label, kit_units) = (select k.label, k.units from private.item_kit(i.organization_id, i.product_id, i.kit_id, i.description, i.quantity) k)
 where i.kit_id is null and i.product_id is not null;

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
                              sum(i.total_cents) as cents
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
                 sum(i.total_cents)::bigint as cents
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
