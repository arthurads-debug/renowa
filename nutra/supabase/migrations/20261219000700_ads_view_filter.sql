-- =====================================================================
-- Visualização por perfil/conta de anúncio: os relatórios aceitam uma lista de contas (p_accounts).
-- null = todas as contas marcadas (como antes). Com contas escolhidas: investimento só delas (importado;
-- lançamento manual não pertence a uma conta), e conversas/pedidos só das campanhas ligadas a elas.
-- =====================================================================

drop function public.marketing_report(uuid, date, date, text);
drop function public.traffic_ads(uuid, date, date);
drop function public.traffic_hours(uuid, date, date);

create or replace function public.marketing_report(p_org uuid, p_from date, p_to date, p_group text default 'campaign', p_accounts uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
  camps uuid[] := case when p_accounts is null then null else array(select distinct pc.campaign_id from public.ad_platform_campaigns pc join public.ad_accounts a on a.id = pc.ad_account_id where a.organization_id = p_org and a.id = any(p_accounts) and pc.campaign_id is not null) end;
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  if p_group not in ('campaign', 'platform', 'day') then raise exception 'agrupamento inválido' using errcode = '23514'; end if;
  return (
    with sp as (
      select s.campaign_id, s.day, s.spend_cents, coalesce(s.impressions, 0) as impressions, coalesce(s.clicks, 0) as clicks, coalesce(s.conversations, 0) as conversations
        from public.ad_spend s where s.organization_id = p_org and s.day between p_from and p_to
         -- lançamento manual do mesmo dia e campanha é substituído pelo importado da plataforma (não soma duas vezes)
         and not (s.source = 'manual' and exists (select 1 from public.ad_spend x where x.campaign_id = s.campaign_id and x.day = s.day and x.source <> 'manual'))
         and p_accounts is null
      union all
      -- contas escolhidas: só o importado delas (o manual não pertence a uma conta)
      select pc.campaign_id, d.day, d.spend_cents, d.impressions, d.clicks, d.conversations
        from public.ad_platform_daily d
        join public.ad_platform_campaigns pc on pc.id = d.platform_campaign_id
        join public.ad_accounts a on a.id = pc.ad_account_id
       where p_accounts is not null and d.organization_id = p_org and a.id = any(p_accounts) and a.enabled
         and pc.campaign_id is not null and d.day between p_from and p_to
    ), cv as (
      select c.campaign_id, (c.created_at at time zone tz)::date as day from public.conversations c
       where c.organization_id = p_org and (c.created_at at time zone tz)::date between p_from and p_to
         and (p_accounts is null or c.campaign_id = any(camps))
    ), od as (
      select o.campaign_id, (o.confirmed_at at time zone tz)::date as day, o.total_cents, o.received_cents, o.financial_status, o.logistics_status
        from public.orders o where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
         and (p_accounts is null or o.campaign_id = any(camps))
    ), keys as (
      select case p_group when 'campaign' then coalesce(campaign_id::text, 'none')
                          when 'platform' then coalesce((select platform from public.campaigns where id = campaign_id), 'none')
                          else day::text end as k, 'sp' as t, spend_cents as v1, impressions as v2, clicks as v3, conversations::bigint as v4, null::text as fs, null::text as ls
        from sp
      union all
      select case p_group when 'campaign' then coalesce(campaign_id::text, 'none')
                          when 'platform' then coalesce((select platform from public.campaigns where id = campaign_id), 'none')
                          else day::text end, 'cv', 0, 0, 0, 0, null, null from cv
      union all
      select case p_group when 'campaign' then coalesce(campaign_id::text, 'none')
                          when 'platform' then coalesce((select platform from public.campaigns where id = campaign_id), 'none')
                          else day::text end, 'od', total_cents, 0, 0, received_cents, financial_status, logistics_status from od
    ), agg as (
      select k,
             sum(v1) filter (where t = 'sp') as spend, sum(v2) filter (where t = 'sp') as impressions, sum(v3) filter (where t = 'sp') as clicks,
             greatest(count(*) filter (where t = 'cv'), coalesce(sum(v4) filter (where t = 'sp'), 0)) as conversations,
             count(*) filter (where t = 'od') as orders, sum(v1) filter (where t = 'od') as revenue, sum(v4) filter (where t = 'od') as received,
             sum(v1 - v4) filter (where t = 'od' and fs = 'frustrated') as frustrated,
             count(*) filter (where t = 'od' and ls = 'delivered') as delivered
        from keys group by k
    )
    select jsonb_build_object(
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'key', a.k,
          'label', case when a.k = 'none' then null when p_group = 'campaign' then (select name from public.campaigns where id = a.k::uuid) else a.k end,
          'platform', case when p_group = 'campaign' and a.k <> 'none' then (select platform from public.campaigns where id = a.k::uuid) end,
          'status', case when p_group = 'campaign' and a.k <> 'none' then (select status from public.campaigns where id = a.k::uuid) end,
          'spend_cents', coalesce(a.spend, 0), 'impressions', coalesce(a.impressions, 0), 'clicks', coalesce(a.clicks, 0),
          'conversations', a.conversations, 'orders', a.orders, 'revenue_cents', coalesce(a.revenue, 0), 'received_cents', coalesce(a.received, 0),
          'frustrated_cents', coalesce(a.frustrated, 0), 'delivered', a.delivered,
          'cpa_cents', case when a.orders > 0 and coalesce(a.spend, 0) > 0 then round(a.spend::numeric / a.orders)::bigint end,
          'roas', case when coalesce(a.spend, 0) > 0 then round(coalesce(a.received, 0)::numeric / a.spend, 2) end,
          'roas_booked', case when coalesce(a.spend, 0) > 0 then round(coalesce(a.revenue, 0)::numeric / a.spend, 2) end)
          order by case when p_group = 'day' then a.k end, coalesce(a.spend, 0) desc, coalesce(a.revenue, 0) desc) from agg a), '[]'::jsonb),
      'totals', (select jsonb_build_object('spend_cents', coalesce(sum(spend), 0), 'conversations', coalesce(sum(conversations), 0),
                   'orders', coalesce(sum(orders), 0), 'revenue_cents', coalesce(sum(revenue), 0), 'received_cents', coalesce(sum(received), 0),
                   'attributed_orders', coalesce(sum(orders) filter (where k <> 'none'), 0),
                   'attributed_revenue_cents', coalesce(sum(revenue) filter (where k <> 'none'), 0),
                   'attributed_received_cents', coalesce(sum(received) filter (where k <> 'none'), 0),
                   'cpa_cents', case when coalesce(sum(orders) filter (where k <> 'none'), 0) > 0 and coalesce(sum(spend), 0) > 0
                                     then round(sum(spend)::numeric / sum(orders) filter (where k <> 'none'))::bigint end,
                   'roas', case when coalesce(sum(spend), 0) > 0 then round(coalesce(sum(received) filter (where k <> 'none'), 0)::numeric / sum(spend), 2) end,
                   'roas_booked', case when coalesce(sum(spend), 0) > 0 then round(coalesce(sum(revenue) filter (where k <> 'none'), 0)::numeric / sum(spend), 2) end) from agg)
    ));
end $$;
revoke execute on function public.marketing_report(uuid, date, date, text, uuid[]) from public, anon;
grant execute on function public.marketing_report(uuid, date, date, text, uuid[]) to authenticated, service_role;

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
                        where i.organization_id = p_org and i.order_id = o.id), 0)::bigint as cost_cents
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
revoke execute on function public.traffic_ads(uuid, date, date, uuid[]) from public, anon;
grant execute on function public.traffic_ads(uuid, date, date, uuid[]) to authenticated, service_role;

create or replace function public.traffic_hours(p_org uuid, p_from date, p_to date, p_accounts uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
  camps uuid[] := case when p_accounts is null then null else array(select distinct pc.campaign_id from public.ad_platform_campaigns pc join public.ad_accounts a on a.id = pc.ad_account_id where a.organization_id = p_org and a.id = any(p_accounts) and pc.campaign_id is not null) end;
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  return (
    with cv as (
      select (c.created_at at time zone tz) as t from public.conversations c
       where c.organization_id = p_org and (c.created_at at time zone tz)::date between p_from and p_to
         and (p_accounts is null or c.campaign_id = any(camps))
    ), od as (
      select (o.confirmed_at at time zone tz) as t, o.total_cents from public.orders o
       where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
         and (p_accounts is null or o.campaign_id = any(camps))
    )
    select jsonb_build_object(
      'hours', (select jsonb_agg(jsonb_build_object(
          'h', h,
          'conversations', (select count(*) from cv where extract(hour from cv.t) = h),
          'orders', (select count(*) from od where extract(hour from od.t) = h),
          'revenue_cents', (select coalesce(sum(total_cents), 0) from od where extract(hour from od.t) = h)) order by h)
        from generate_series(0, 23) h),
      'weekdays', (select jsonb_agg(jsonb_build_object(
          'd', d,
          'conversations', (select count(*) from cv where extract(dow from cv.t) = d),
          'orders', (select count(*) from od where extract(dow from od.t) = d)) order by d)
        from generate_series(0, 6) d)
    )
  );
end $$;
revoke execute on function public.traffic_hours(uuid, date, date, uuid[]) from public, anon;
grant execute on function public.traffic_hours(uuid, date, date, uuid[]) to authenticated, service_role;
