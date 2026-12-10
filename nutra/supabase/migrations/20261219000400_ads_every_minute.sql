-- =====================================================================
-- Investimento e conversas da Meta/Google a cada minuto, sem depender de alguém abrir a tela
-- O Supabase (pg_cron + pg_net) chama /nutra/api/cron/ads-tick a cada minuto. A rota não tem segredo:
-- quem decide o que importar é o banco, que "reserva" cada conta no máximo 1 vez por minuto
-- (chamar a mais não faz a Meta ser consultada de novo). Hoje e ontem a cada minuto; 30 dias a cada hora.
-- =====================================================================

alter table public.ad_accounts add column sync_started_at timestamptz, add column last_full_sync_at timestamptz;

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

  update public.ad_accounts set last_synced_at = now(), last_error = null, currency = coalesce(nullif(p_currency, ''), currency),
         last_full_sync_at = case when p_to - p_from >= 28 then now() else last_full_sync_at end, sync_started_at = null
   where id = p_account;
  perform private.ads_autolink(p_org, p_account);
  perform private.ads_rebuild_spend(p_org);
  perform private.attribute_imported_ads(p_org);
  return n;
end $$;

-- Reserva as contas que estão na hora de importar (ninguém mais pega a mesma conta neste minuto)
create or replace function public.ad_sync_claim(p_limit integer default 20)
returns table (organization_id uuid, account_id uuid, full_sync boolean)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as (
    select a.id from public.ad_accounts a join public.organizations o on o.id = a.organization_id
     where a.enabled and a.available and a.login_id is not null and not o.is_demo
       and (a.sync_started_at is null or a.sync_started_at < now() - interval '5 minutes')   -- importação travada não segura a conta
       and (a.last_synced_at is null or a.last_synced_at < now() - interval '50 seconds')
     order by a.last_synced_at nulls first
     limit greatest(1, least(p_limit, 100))
     for update of a skip locked
  )
  update public.ad_accounts a set sync_started_at = now()
    from due where a.id = due.id
  returning a.organization_id, a.id, (a.last_full_sync_at is null or a.last_full_sync_at < now() - interval '1 hour');
end $$;
revoke execute on function public.ad_sync_claim(integer) from public, anon, authenticated;
grant execute on function public.ad_sync_claim(integer) to service_role;

-- Falhou: solta a conta (a próxima tentativa é no minuto seguinte)
create or replace function public.ad_sync_release(p_account uuid) returns void
language sql security definer set search_path = '' as $$
  update public.ad_accounts set sync_started_at = null where id = p_account;
$$;
revoke execute on function public.ad_sync_release(uuid) from public, anon, authenticated;
grant execute on function public.ad_sync_release(uuid) to service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net')
     and current_database() = 'postgres' and exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    create extension if not exists pg_net;
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'nutra-ads-tick';
    perform cron.schedule('nutra-ads-tick', '* * * * *',
      $job$select net.http_get(url := 'https://renowa-theta.vercel.app/nutra/api/cron/ads-tick', timeout_milliseconds := 55000)$job$);
  end if;
end $$;
