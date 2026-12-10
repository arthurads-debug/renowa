-- =====================================================================
-- Conversas iniciadas que a Meta conta por anúncio (Click-to-WhatsApp)
-- Sem o WhatsApp oficial conectado o Nutra não vê as conversas: o criativo marcava 0. A importação passa a trazer
-- `onsite_conversion.messaging_conversation_started_7d` por anúncio e dia; os relatórios mostram o maior número entre
-- as conversas que chegaram ao WhatsApp do Nutra e as que a Meta contou (uma não soma com a outra: é a mesma conversa).
-- =====================================================================

alter table public.ad_platform_daily add column conversations integer not null default 0 check (conversations >= 0);
alter table public.ad_platform_ad_daily add column conversations integer not null default 0 check (conversations >= 0);
alter table public.ad_spend add column conversations integer not null default 0 check (conversations >= 0);

create or replace function public.ad_sync_store(p_org uuid, p_account uuid, p_from date, p_to date, p_rows jsonb, p_currency text) returns integer
language plpgsql security definer set search_path = '' as $$
declare acc public.ad_accounts; n int;
begin
  if not private.ads_allowed(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into acc from public.ad_accounts where id = p_account and organization_id = p_org for update;
  if acc.id is null then raise exception 'conta não encontrada' using errcode = 'P0002'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'período inválido' using errcode = '23514'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 100000 then raise exception 'lista inválida' using errcode = '23514'; end if;
  insert into public.ad_platform_campaigns (organization_id, ad_account_id, external_id, name)
  select distinct on (x->>'campaign_id') p_org, p_account, x->>'campaign_id', left(coalesce(nullif(trim(x->>'campaign_name'), ''), x->>'campaign_id'), 300)
    from jsonb_array_elements(p_rows) x order by x->>'campaign_id', x->>'day' desc
  on conflict (ad_account_id, external_id) do update set name = excluded.name
   where public.ad_platform_campaigns.name is distinct from excluded.name;
  delete from public.ad_platform_daily d using public.ad_platform_campaigns pc
   where pc.id = d.platform_campaign_id and pc.ad_account_id = p_account and d.day between p_from and p_to;
  insert into public.ad_platform_daily (platform_campaign_id, organization_id, day, spend_cents, impressions, clicks, conversations)
  select pc.id, p_org, (x->>'day')::date, sum((x->>'spend_cents')::bigint), sum(coalesce((x->>'impressions')::bigint, 0)), sum(coalesce((x->>'clicks')::bigint, 0)),
         least(sum(coalesce((x->>'conversations')::bigint, 0)), 2147483647)::int
    from jsonb_array_elements(p_rows) x
    join public.ad_platform_campaigns pc on pc.ad_account_id = p_account and pc.external_id = x->>'campaign_id'
   where (x->>'day')::date between p_from and p_to
   group by pc.id, (x->>'day')::date;
  get diagnostics n = row_count;

  -- anúncios (criativos)
  insert into public.ad_platform_ads (organization_id, platform_campaign_id, external_id, name, adset_external_id, adset_name)
  select distinct on (x->>'ad_id') p_org, pc.id, x->>'ad_id', left(coalesce(nullif(trim(x->>'ad_name'), ''), x->>'ad_id'), 300),
         left(nullif(x->>'adset_id', ''), 80), left(nullif(trim(x->>'adset_name'), ''), 300)
    from jsonb_array_elements(p_rows) x
    join public.ad_platform_campaigns pc on pc.ad_account_id = p_account and pc.external_id = x->>'campaign_id'
   where coalesce(x->>'ad_id', '') ~ '^[A-Za-z0-9_.:-]{1,80}$'
   order by x->>'ad_id', x->>'day' desc
  on conflict (platform_campaign_id, external_id) do update
     set name = excluded.name, adset_external_id = excluded.adset_external_id, adset_name = excluded.adset_name
   where (public.ad_platform_ads.name, public.ad_platform_ads.adset_external_id, public.ad_platform_ads.adset_name)
         is distinct from (excluded.name, excluded.adset_external_id, excluded.adset_name);
  delete from public.ad_platform_ad_daily d using public.ad_platform_ads a, public.ad_platform_campaigns pc
   where a.id = d.platform_ad_id and pc.id = a.platform_campaign_id and pc.ad_account_id = p_account and d.day between p_from and p_to;
  insert into public.ad_platform_ad_daily (platform_ad_id, organization_id, day, spend_cents, impressions, clicks, conversations)
  select a.id, p_org, (x->>'day')::date, sum((x->>'spend_cents')::bigint), sum(coalesce((x->>'impressions')::bigint, 0)), sum(coalesce((x->>'clicks')::bigint, 0)),
         least(sum(coalesce((x->>'conversations')::bigint, 0)), 2147483647)::int
    from jsonb_array_elements(p_rows) x
    join public.ad_platform_campaigns pc on pc.ad_account_id = p_account and pc.external_id = x->>'campaign_id'
    join public.ad_platform_ads a on a.platform_campaign_id = pc.id and a.external_id = x->>'ad_id'
   where (x->>'day')::date between p_from and p_to
   group by a.id, (x->>'day')::date;

  update public.ad_accounts set last_synced_at = now(), last_error = null, currency = coalesce(nullif(p_currency, ''), currency)
   where id = p_account;
  perform private.ads_autolink(p_org, p_account);
  perform private.ads_rebuild_spend(p_org);
  perform private.attribute_imported_ads(p_org);
  return n;
end $$;

drop function private.ads_spend_agg(uuid);
create or replace function private.ads_spend_agg(p_org uuid) returns table (campaign_id uuid, day date, src text, spend bigint, imp int, clk int, conv int)
language sql stable security definer set search_path = '' as $$
  select pc.campaign_id, d.day, case a.provider when 'meta' then 'meta_api' else 'google_api' end,
         sum(d.spend_cents)::bigint, least(sum(d.impressions), 2147483647)::int, least(sum(d.clicks), 2147483647)::int, least(sum(d.conversations), 2147483647)::int
    from public.ad_platform_daily d
    join public.ad_platform_campaigns pc on pc.id = d.platform_campaign_id
    join public.ad_accounts a on a.id = pc.ad_account_id
   where d.organization_id = p_org and pc.campaign_id is not null and a.enabled and a.currency = 'BRL'
   group by 1, 2, 3;
$$;
revoke execute on function private.ads_spend_agg(uuid) from public, anon, authenticated;

create or replace function private.ads_rebuild_spend(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.ad_spend s
   where s.organization_id = p_org and s.source in ('meta_api', 'google_api')
     and not exists (select 1 from private.ads_spend_agg(p_org) g where g.campaign_id = s.campaign_id and g.day = s.day and g.src = s.source);
  insert into public.ad_spend (organization_id, campaign_id, day, spend_cents, impressions, clicks, conversations, source, created_by)
  select p_org, g.campaign_id, g.day, g.spend, g.imp, g.clk, g.conv, g.src, null from private.ads_spend_agg(p_org) g
  on conflict (campaign_id, day, source) do update
     set spend_cents = excluded.spend_cents, impressions = excluded.impressions, clicks = excluded.clicks, conversations = excluded.conversations
   where (public.ad_spend.spend_cents, public.ad_spend.impressions, public.ad_spend.clicks, public.ad_spend.conversations)
         is distinct from (excluded.spend_cents, excluded.impressions, excluded.clicks, excluded.conversations);
end $$;

create or replace function public.marketing_report(p_org uuid, p_from date, p_to date, p_group text default 'campaign') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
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
    ), cv as (
      select c.campaign_id, (c.created_at at time zone tz)::date as day from public.conversations c
       where c.organization_id = p_org and (c.created_at at time zone tz)::date between p_from and p_to
    ), od as (
      select o.campaign_id, (o.confirmed_at at time zone tz)::date as day, o.total_cents, o.received_cents, o.financial_status, o.logistics_status
        from public.orders o where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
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

create or replace function public.traffic_ads(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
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
    ), costs as (
      select coalesce(campaign_id::text, 'none') as k, sum(cost_cents) as cost from oc group by 1
    ), sp as (
      select a.external_id as ad, max(a.name) as name, max(a.adset_name) as adset, max(pc.name) as pcampaign,
             sum(d.spend_cents)::bigint as spend, sum(d.impressions)::bigint as imp, sum(d.clicks)::bigint as clk, sum(d.conversations)::bigint as mconv
        from public.ad_platform_ad_daily d
        join public.ad_platform_ads a on a.id = d.platform_ad_id
        join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
        join public.ad_accounts acc on acc.id = pc.ad_account_id
       where d.organization_id = p_org and d.day between p_from and p_to and acc.enabled and acc.currency = 'BRL'
         and pc.campaign_id is not null
       group by a.external_id
    ), cv as (
      select v.ad_source_id as ad, count(*) as n, max(v.ad_headline) as headline from public.conversations v
       where v.organization_id = p_org and v.ad_source_id is not null
         and (v.created_at at time zone tz)::date between p_from and p_to
       group by 1
    ), od as (
      select v.ad_source_id as ad, count(*) as n, sum(oc.total_cents) as rev, sum(oc.received_cents) as rec, sum(oc.cost_cents) as cost
        from oc join public.conversations v on v.id = oc.conversation_id and v.organization_id = p_org
       where v.ad_source_id is not null group by 1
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

create or replace function public.ad_codes_report(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org); f date := least(p_from, p_to); t date := greatest(p_from, p_to);
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if f is null or t is null then raise exception 'período inválido' using errcode = '22023'; end if;
  if t - f > 731 then f := t - 731; end if;
  return (
    with codes as (
      select ac.*, c.name as campaign_name from public.ad_codes ac join public.campaigns c on c.id = ac.campaign_id
       where ac.organization_id = p_org and c.status <> 'archived'
    ), sp as (
      select ac.id, sum(d.spend_cents)::bigint spend, sum(d.impressions)::bigint imp, sum(d.clicks)::bigint clk, sum(d.conversations)::bigint mconv
        from codes ac
        join public.ad_platform_ads a on a.organization_id = p_org and a.external_id = ac.ad_external_id
        join public.ad_platform_ad_daily d on d.platform_ad_id = a.id and d.day between f and t
        join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
        join public.ad_accounts acc on acc.id = pc.ad_account_id and acc.enabled and acc.currency = 'BRL'
       group by ac.id
    ), cv as (
      select ac.id, count(*) n from codes ac
        join public.conversations v on v.organization_id = p_org
         and (v.ad_code_id = ac.id or (ac.ad_external_id is not null and v.ad_source_id = ac.ad_external_id))
       where (v.created_at at time zone tz)::date between f and t
       group by ac.id
    ), od as (
      select ac.id, count(distinct o.id) n, sum(o.total_cents)::bigint rev, sum(o.received_cents)::bigint rec
        from codes ac
        join public.orders o on o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between f and t
        left join public.conversations v on v.id = o.conversation_id
       where o.ad_code_id = ac.id
          or (o.ad_code_id is null and (v.ad_code_id = ac.id or (ac.ad_external_id is not null and v.ad_source_id = ac.ad_external_id)))
       group by ac.id
    )
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', k.id, 'code', k.code, 'campaign_id', k.campaign_id, 'campaign', k.campaign_name, 'adset', k.adset_name, 'ad', k.ad_name,
        'ad_id', k.ad_external_id, 'spend_cents', coalesce(sp.spend, 0), 'impressions', coalesce(sp.imp, 0), 'clicks', coalesce(sp.clk, 0),
        'conversations', greatest(coalesce(cv.n, 0), coalesce(sp.mconv, 0)), 'meta_conversations', coalesce(sp.mconv, 0), 'whatsapp_conversations', coalesce(cv.n, 0), 'orders', coalesce(od.n, 0), 'revenue_cents', coalesce(od.rev, 0), 'received_cents', coalesce(od.rec, 0))
      order by k.campaign_name, k.adset_name, k.created_at, k.ad_name), '[]'::jsonb)
      from codes k left join sp on sp.id = k.id left join cv on cv.id = k.id left join od on od.id = k.id
  );
end $$;
