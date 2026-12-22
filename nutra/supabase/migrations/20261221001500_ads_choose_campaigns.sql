-- =====================================================================
-- Escolher quais campanhas de uma conta de anúncio contam nos relatórios (ex.: só uma).
-- ad_accounts.campaign_scope: 'all' = todas (como antes) · 'chosen' = só as marcadas (ad_platform_campaigns.counted);
-- campanha nova criada depois nasce desmarcada, então não entra sozinha.
-- Os números de todas continuam sendo importados e guardados em *_all; ad_platform_daily e ad_platform_ad_daily
-- viram visões só com as campanhas que contam. Todo relatório lê as visões, então o filtro vale em todos eles,
-- e trocar a escolha não perde histórico. Coluna nova em *_all precisa entrar também na visão.
-- =====================================================================
alter table public.ad_accounts add column campaign_scope text not null default 'all' check (campaign_scope in ('all', 'chosen'));
alter table public.ad_platform_campaigns add column counted boolean not null default false;

alter table public.ad_platform_daily rename to ad_platform_daily_all;
alter table public.ad_platform_ad_daily rename to ad_platform_ad_daily_all;

create view public.ad_platform_daily with (security_invoker = true) as
  select d.* from public.ad_platform_daily_all d
   where exists (select 1 from public.ad_platform_campaigns pc join public.ad_accounts a on a.id = pc.ad_account_id
                  where pc.id = d.platform_campaign_id and (a.campaign_scope = 'all' or pc.counted));
create view public.ad_platform_ad_daily with (security_invoker = true) as
  select d.* from public.ad_platform_ad_daily_all d
   where exists (select 1 from public.ad_platform_ads ad join public.ad_platform_campaigns pc on pc.id = ad.platform_campaign_id
                   join public.ad_accounts a on a.id = pc.ad_account_id
                  where ad.id = d.platform_ad_id and (a.campaign_scope = 'all' or pc.counted));
revoke all on public.ad_platform_daily, public.ad_platform_ad_daily from public, anon, authenticated;
grant select on public.ad_platform_daily, public.ad_platform_ad_daily to authenticated;
grant all on public.ad_platform_daily, public.ad_platform_ad_daily to service_role;

-- Importação: igual à anterior, gravando nas tabelas completas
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
  delete from public.ad_platform_daily_all d using public.ad_platform_campaigns pc
   where pc.id = d.platform_campaign_id and pc.ad_account_id = p_account and d.day between p_from and p_to;
  insert into public.ad_platform_daily_all (platform_campaign_id, organization_id, day, spend_cents, impressions, clicks, conversations, link_clicks)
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
  delete from public.ad_platform_ad_daily_all d using public.ad_platform_ads a, public.ad_platform_campaigns pc
   where a.id = d.platform_ad_id and pc.id = a.platform_campaign_id and pc.ad_account_id = p_account and d.day between p_from and p_to;
  insert into public.ad_platform_ad_daily_all (platform_ad_id, organization_id, day, spend_cents, impressions, clicks, conversations, link_clicks)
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
-- Campanha da plataforma só ganha (ou cria) uma campanha do Nutra se contar nos relatórios
create or replace function private.ads_autolink(p_org uuid, p_account uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r record; cid uuid; nm text;
begin
  for r in select pc.id, pc.name, a.provider from public.ad_platform_campaigns pc join public.ad_accounts a on a.id = pc.ad_account_id
            where pc.organization_id = p_org and pc.ad_account_id = p_account and pc.campaign_id is null and pc.link_mode = 'auto'
              and (a.campaign_scope = 'all' or pc.counted) loop
    nm := left(case when length(trim(r.name)) < 2 then 'Campanha ' || r.name else trim(r.name) end, 120);
    select id into cid from public.campaigns where organization_id = p_org and lower(name) = lower(nm) and status <> 'archived'
     order by created_at limit 1;
    if cid is null then
      insert into public.campaigns (organization_id, name, platform, code, created_by)
      values (p_org, nm, r.provider, private.new_campaign_code(p_org), auth.uid()) returning id into cid;
    end if;
    update public.ad_platform_campaigns set campaign_id = cid where id = r.id;
  end loop;
end $$;

-- p_campaigns null = todas as campanhas da conta contam; lista = só elas
create function public.ad_campaigns_choose(p_org uuid, p_account uuid, p_campaigns uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  perform 1 from public.ad_accounts where id = p_account and organization_id = p_org for update;
  if not found then raise exception 'conta não encontrada' using errcode = 'P0002'; end if;
  if p_campaigns is not null then
    if cardinality(p_campaigns) = 0 then raise exception 'marque pelo menos uma campanha' using errcode = '23514'; end if;
    if exists (select 1 from unnest(p_campaigns) x where not exists (select 1 from public.ad_platform_campaigns pc where pc.id = x and pc.ad_account_id = p_account)) then
      raise exception 'campanha não encontrada nesta conta' using errcode = 'P0002';
    end if;
  end if;
  update public.ad_accounts set campaign_scope = case when p_campaigns is null then 'all' else 'chosen' end where id = p_account;
  update public.ad_platform_campaigns set counted = (id = any(coalesce(p_campaigns, '{}')))
   where ad_account_id = p_account and counted is distinct from (id = any(coalesce(p_campaigns, '{}')));
  select count(*) into n from public.ad_platform_campaigns where ad_account_id = p_account and (p_campaigns is null or counted);
  perform private.ads_autolink(p_org, p_account);
  perform private.ads_rebuild_spend(p_org);
  perform private.attribute_imported_ads(p_org);
  return n;
end $$;
revoke execute on function public.ad_campaigns_choose(uuid, uuid, uuid[]) from public, anon;
grant execute on function public.ad_campaigns_choose(uuid, uuid, uuid[]) to authenticated, service_role;
