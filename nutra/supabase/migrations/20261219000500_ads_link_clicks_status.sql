-- =====================================================================
-- Painel inicial estilo UTMify: cliques no link (inline_link_clicks) por dia e status de cada campanha da Meta
-- (effective_status: ACTIVE, PAUSED, CAMPAIGN_PAUSED, WITH_ISSUES...). Lido de reference/ad-account/insights e
-- reference/ad-campaign-group em 2026-12-10.
-- =====================================================================

alter table public.ad_platform_daily add column link_clicks bigint not null default 0 check (link_clicks >= 0);
alter table public.ad_platform_ad_daily add column link_clicks bigint not null default 0 check (link_clicks >= 0);
alter table public.ad_platform_campaigns
  add column status text check (status is null or status ~ '^[A-Z_]{1,40}$'),
  add column status_at timestamptz;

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
  insert into public.ad_platform_daily (platform_campaign_id, organization_id, day, spend_cents, impressions, clicks, conversations, link_clicks)
  select pc.id, p_org, (x->>'day')::date, sum((x->>'spend_cents')::bigint), sum(coalesce((x->>'impressions')::bigint, 0)), sum(coalesce((x->>'clicks')::bigint, 0)),
         least(sum(coalesce((x->>'conversations')::bigint, 0)), 2147483647)::int, sum(coalesce((x->>'link_clicks')::bigint, 0))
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
  insert into public.ad_platform_ad_daily (platform_ad_id, organization_id, day, spend_cents, impressions, clicks, conversations, link_clicks)
  select a.id, p_org, (x->>'day')::date, sum((x->>'spend_cents')::bigint), sum(coalesce((x->>'impressions')::bigint, 0)), sum(coalesce((x->>'clicks')::bigint, 0)),
         least(sum(coalesce((x->>'conversations')::bigint, 0)), 2147483647)::int, sum(coalesce((x->>'link_clicks')::bigint, 0))
    from jsonb_array_elements(p_rows) x
    join public.ad_platform_campaigns pc on pc.ad_account_id = p_account and pc.external_id = x->>'campaign_id'
    join public.ad_platform_ads a on a.platform_campaign_id = pc.id and a.external_id = x->>'ad_id'
   where (x->>'day')::date between p_from and p_to
   group by a.id, (x->>'day')::date;

  update public.ad_accounts set last_synced_at = now(), last_error = null, currency = coalesce(nullif(p_currency, ''), currency),
         last_full_sync_at = case when p_to - p_from >= 28 then now() else last_full_sync_at end, sync_started_at = null
   where id = p_account;
  perform private.ads_autolink(p_org, p_account);
  perform private.ads_rebuild_spend(p_org);
  perform private.attribute_imported_ads(p_org);
  return n;
end $$;

-- Status das campanhas da conta (lista inteira da Meta: as que não vieram ficam como estavam)
create or replace function public.ad_campaigns_status_store(p_org uuid, p_account uuid, p_rows jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not private.ads_allowed(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  if not exists (select 1 from public.ad_accounts where id = p_account and organization_id = p_org) then raise exception 'conta não encontrada' using errcode = 'P0002'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then raise exception 'lista inválida' using errcode = '23514'; end if;
  insert into public.ad_platform_campaigns (organization_id, ad_account_id, external_id, name, status, status_at)
  select distinct on (x->>'id') p_org, p_account, x->>'id', left(coalesce(nullif(trim(x->>'name'), ''), x->>'id'), 300),
         case when x->>'status' ~ '^[A-Z_]{1,40}$' then x->>'status' end, now()
    from jsonb_array_elements(p_rows) x
   where coalesce(x->>'id', '') ~ '^[A-Za-z0-9_-]{1,40}$'
   order by x->>'id'
  on conflict (ad_account_id, external_id) do update
     set name = excluded.name, status = excluded.status, status_at = excluded.status_at;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.ad_campaigns_status_store(uuid, uuid, jsonb) from public, anon;
grant execute on function public.ad_campaigns_status_store(uuid, uuid, jsonb) to authenticated, service_role;
