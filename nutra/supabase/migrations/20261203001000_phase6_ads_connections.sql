-- =====================================================================
-- Fase 6 · Conexão com Meta Ads e Google Ads (OAuth) e importação do investimento diário
-- Tokens: cifrados no servidor da aplicação (AES-256-GCM, NUTRA_SECRETS_KEY) e guardados no schema
-- private, que nenhum usuário lê. A tela só vê "conectado como Fulano" e a lista de contas.
-- Importado: linhas dia × campanha da plataforma (ad_platform_daily). Campanha da plataforma ligada a
-- uma campanha do Nutra → vira investimento em ad_spend (source meta_api/google_api), substituindo o
-- lançamento manual do mesmo dia no relatório.
-- =====================================================================

create table private.ad_logins (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null check (provider in ('meta', 'google')),
  external_user_id text not null check (length(external_user_id) between 1 and 200),
  label text not null check (length(label) between 1 and 200),
  secret_ciphertext text not null check (length(secret_ciphertext) between 20 and 8000),
  expires_at timestamptz,
  connected_by uuid references public.profiles(id),
  connected_at timestamptz not null default now(),
  unique (organization_id, provider, external_user_id)
);

create table public.ad_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  login_id uuid references private.ad_logins(id) on delete set null,
  provider text not null check (provider in ('meta', 'google')),
  external_id text not null check (external_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  name text not null check (length(name) between 1 and 200),
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  manager_id text check (manager_id is null or manager_id ~ '^[0-9]{1,20}$'),
  account_status text check (account_status is null or length(account_status) <= 60),
  enabled boolean not null default false,
  available boolean not null default true,
  last_synced_at timestamptz,
  last_error text check (last_error is null or length(last_error) <= 600),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider, external_id),
  unique (organization_id, id)
);
create trigger ad_accounts_touch before update on public.ad_accounts for each row execute function private.touch_updated_at();

create table public.ad_platform_campaigns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  ad_account_id uuid not null,
  external_id text not null check (external_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  name text not null check (length(name) between 1 and 300),
  campaign_id uuid references public.campaigns(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ad_account_id, external_id),
  foreign key (organization_id, ad_account_id) references public.ad_accounts(organization_id, id) on delete cascade
);
create index ad_platform_campaigns_org on public.ad_platform_campaigns (organization_id);
create trigger ad_platform_campaigns_touch before update on public.ad_platform_campaigns for each row execute function private.touch_updated_at();

create table public.ad_platform_daily (
  platform_campaign_id uuid not null references public.ad_platform_campaigns(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  day date not null,
  spend_cents bigint not null check (spend_cents >= 0),
  impressions bigint not null default 0 check (impressions >= 0),
  clicks bigint not null default 0 check (clicks >= 0),
  primary key (platform_campaign_id, day)
);
create index ad_platform_daily_org_day on public.ad_platform_daily (organization_id, day);

alter table public.ad_accounts enable row level security;
alter table public.ad_platform_campaigns enable row level security;
alter table public.ad_platform_daily enable row level security;
create policy ad_accounts_select on public.ad_accounts for select to authenticated using (private.has_permission(organization_id, 'marketing.read'));
create policy ad_platform_campaigns_select on public.ad_platform_campaigns for select to authenticated using (private.has_permission(organization_id, 'marketing.read'));
create policy ad_platform_daily_select on public.ad_platform_daily for select to authenticated using (private.has_permission(organization_id, 'marketing.read'));
grant select on public.ad_accounts, public.ad_platform_campaigns, public.ad_platform_daily to authenticated;
grant all on public.ad_accounts, public.ad_platform_campaigns, public.ad_platform_daily to service_role;
grant all on private.ad_logins to service_role;

-- Quem gerencia: marketing.manage, ou o serviço (sincronização agendada)
create or replace function private.ads_allowed(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.role(), '') = 'service_role' or private.has_permission(p_org, 'marketing.manage');
$$;

-- Investimento importado por campanha do Nutra × dia × origem (contas ativas em reais)
create or replace function private.ads_spend_agg(p_org uuid) returns table (campaign_id uuid, day date, src text, spend bigint, imp int, clk int)
language sql stable security definer set search_path = '' as $$
  select pc.campaign_id, d.day, case a.provider when 'meta' then 'meta_api' else 'google_api' end,
         sum(d.spend_cents)::bigint, least(sum(d.impressions), 2147483647)::int, least(sum(d.clicks), 2147483647)::int
    from public.ad_platform_daily d
    join public.ad_platform_campaigns pc on pc.id = d.platform_campaign_id
    join public.ad_accounts a on a.id = pc.ad_account_id
   where d.organization_id = p_org and pc.campaign_id is not null and a.enabled and a.currency = 'BRL'
   group by 1, 2, 3;
$$;

-- Recalcula o investimento importado da organização (só o que mudou é gravado)
create or replace function private.ads_rebuild_spend(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.ad_spend s
   where s.organization_id = p_org and s.source in ('meta_api', 'google_api')
     and not exists (select 1 from private.ads_spend_agg(p_org) g where g.campaign_id = s.campaign_id and g.day = s.day and g.src = s.source);
  insert into public.ad_spend (organization_id, campaign_id, day, spend_cents, impressions, clicks, source, created_by)
  select p_org, g.campaign_id, g.day, g.spend, g.imp, g.clk, g.src, null from private.ads_spend_agg(p_org) g
  on conflict (campaign_id, day, source) do update
     set spend_cents = excluded.spend_cents, impressions = excluded.impressions, clicks = excluded.clicks
   where (public.ad_spend.spend_cents, public.ad_spend.impressions, public.ad_spend.clicks)
         is distinct from (excluded.spend_cents, excluded.impressions, excluded.clicks);
end $$;

-- Grava o login após o OAuth (token já cifrado pela aplicação). Mesmo usuário da plataforma = mesmo login.
create or replace function public.ad_login_save(p_org uuid, p_provider text, p_external_user_id text, p_label text,
  p_ciphertext text, p_expires_at timestamptz) returns uuid
language plpgsql security definer set search_path = '' as $$
declare lid uuid;
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then
    raise exception 'a organização de demonstração não se conecta a contas reais' using errcode = '42501';
  end if;
  insert into private.ad_logins (organization_id, provider, external_user_id, label, secret_ciphertext, expires_at, connected_by)
  values (p_org, p_provider, p_external_user_id, left(trim(p_label), 200), p_ciphertext, p_expires_at, auth.uid())
  on conflict (organization_id, provider, external_user_id) do update
     set label = excluded.label, secret_ciphertext = excluded.secret_ciphertext, expires_at = excluded.expires_at,
         connected_by = excluded.connected_by, connected_at = now()
  returning id into lid;
  return lid;
end $$;

-- Token cifrado de um login (só para o servidor da aplicação, que tem a chave)
create or replace function public.ad_login_secret(p_org uuid, p_login uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare s text;
begin
  if not private.ads_allowed(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  select secret_ciphertext into s from private.ad_logins where id = p_login and organization_id = p_org;
  if s is null then raise exception 'login não encontrado' using errcode = 'P0002'; end if;
  return s;
end $$;

-- Logins conectados (sem o token)
create or replace function public.ad_logins_list(p_org uuid) returns table (id uuid, provider text, label text, expires_at timestamptz,
  connected_at timestamptz, connected_by_name text, accounts integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query
    select l.id, l.provider, l.label, l.expires_at, l.connected_at, p.full_name,
           (select count(*)::int from public.ad_accounts a where a.login_id = l.id and a.available)
      from private.ad_logins l left join public.profiles p on p.id = l.connected_by
     where l.organization_id = p_org order by l.provider, l.connected_at;
end $$;

-- Contas que o login enxerga (teste real feito pela aplicação). Marca a integração como conectada.
create or replace function public.ad_accounts_discovered(p_org uuid, p_login uuid, p_accounts jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare prov text; n int;
begin
  if not private.ads_allowed(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  select provider into prov from private.ad_logins where id = p_login and organization_id = p_org;
  if prov is null then raise exception 'login não encontrado' using errcode = 'P0002'; end if;
  if jsonb_typeof(p_accounts) <> 'array' or jsonb_array_length(p_accounts) > 500 then raise exception 'lista inválida' using errcode = '23514'; end if;
  insert into public.ad_accounts (organization_id, login_id, provider, external_id, name, currency, manager_id, account_status, available)
  select p_org, p_login, prov, x->>'id', left(coalesce(nullif(trim(x->>'name'), ''), x->>'id'), 200), nullif(x->>'currency', ''),
         nullif(x->>'manager_id', ''), left(nullif(x->>'status', ''), 60), true
    from jsonb_array_elements(p_accounts) x
  on conflict (organization_id, provider, external_id) do update
     set login_id = excluded.login_id, name = excluded.name, currency = excluded.currency, manager_id = excluded.manager_id,
         account_status = excluded.account_status, available = true;
  get diagnostics n = row_count;
  -- contas deste login que sumiram da lista
  update public.ad_accounts set available = false
   where organization_id = p_org and login_id = p_login
     and external_id not in (select x->>'id' from jsonb_array_elements(p_accounts) x);
  insert into public.integration_connections (organization_id, provider, status, last_tested_at, last_error)
  values (p_org, prov || '_ads', 'connected', now(), null)
  on conflict (organization_id, provider) do update set status = 'connected', last_tested_at = now(), last_error = null;
  return n;
end $$;

-- Falha real ao falar com a plataforma (token expirado, permissão retirada…)
create or replace function public.ad_login_failed(p_org uuid, p_login uuid, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
declare prov text;
begin
  if not private.ads_allowed(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  select provider into prov from private.ad_logins where id = p_login and organization_id = p_org;
  if prov is null then return; end if;
  insert into public.integration_connections (organization_id, provider, status, last_tested_at, last_error)
  values (p_org, prov || '_ads', 'error', now(), left(p_error, 500))
  on conflict (organization_id, provider) do update set status = 'error', last_tested_at = now(), last_error = left(p_error, 500);
end $$;

-- Desconectar: apaga o token; contas e histórico importado ficam (sem login, não sincronizam mais)
create or replace function public.ad_login_remove(p_org uuid, p_login uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare prov text;
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  delete from private.ad_logins where id = p_login and organization_id = p_org returning provider into prov;
  if prov is null then raise exception 'login não encontrado' using errcode = 'P0002'; end if;
  update public.ad_accounts set available = false where organization_id = p_org and login_id is null and provider = prov;
  if not exists (select 1 from private.ad_logins where organization_id = p_org and provider = prov) then
    update public.integration_connections set status = 'awaiting_credentials', last_error = null
     where organization_id = p_org and provider = prov || '_ads';
  end if;
end $$;

-- Escolher quais contas importar
create or replace function public.ad_account_set_enabled(p_org uuid, p_account uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.ad_accounts set enabled = p_enabled where id = p_account and organization_id = p_org;
  if not found then raise exception 'conta não encontrada' using errcode = 'P0002'; end if;
  perform private.ads_rebuild_spend(p_org);
end $$;

-- Resultado da sincronização de uma conta no período [p_from, p_to]: substitui o que havia nesse período
create or replace function public.ad_sync_store(p_org uuid, p_account uuid, p_from date, p_to date, p_rows jsonb, p_currency text) returns integer
language plpgsql security definer set search_path = '' as $$
declare acc public.ad_accounts; n int;
begin
  if not private.ads_allowed(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into acc from public.ad_accounts where id = p_account and organization_id = p_org for update;
  if acc.id is null then raise exception 'conta não encontrada' using errcode = 'P0002'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'período inválido' using errcode = '23514'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 50000 then raise exception 'lista inválida' using errcode = '23514'; end if;
  insert into public.ad_platform_campaigns (organization_id, ad_account_id, external_id, name)
  select distinct on (x->>'campaign_id') p_org, p_account, x->>'campaign_id', left(coalesce(nullif(trim(x->>'campaign_name'), ''), x->>'campaign_id'), 300)
    from jsonb_array_elements(p_rows) x order by x->>'campaign_id', x->>'day' desc
  on conflict (ad_account_id, external_id) do update set name = excluded.name
   where public.ad_platform_campaigns.name is distinct from excluded.name;
  delete from public.ad_platform_daily d using public.ad_platform_campaigns pc
   where pc.id = d.platform_campaign_id and pc.ad_account_id = p_account and d.day between p_from and p_to;
  insert into public.ad_platform_daily (platform_campaign_id, organization_id, day, spend_cents, impressions, clicks)
  select pc.id, p_org, (x->>'day')::date, sum((x->>'spend_cents')::bigint), sum(coalesce((x->>'impressions')::bigint, 0)), sum(coalesce((x->>'clicks')::bigint, 0))
    from jsonb_array_elements(p_rows) x
    join public.ad_platform_campaigns pc on pc.ad_account_id = p_account and pc.external_id = x->>'campaign_id'
   where (x->>'day')::date between p_from and p_to
   group by pc.id, (x->>'day')::date;
  get diagnostics n = row_count;
  update public.ad_accounts set last_synced_at = now(), last_error = null, currency = coalesce(nullif(p_currency, ''), currency)
   where id = p_account;
  perform private.ads_rebuild_spend(p_org);
  return n;
end $$;

create or replace function public.ad_sync_failed(p_org uuid, p_account uuid, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.ads_allowed(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.ad_accounts set last_error = left(p_error, 600) where id = p_account and organization_id = p_org;
end $$;

-- Ligar a campanha da plataforma a uma campanha do Nutra (null = desligar)
create or replace function public.ad_platform_campaign_link(p_org uuid, p_platform_campaign uuid, p_campaign uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_campaign is not null and not exists (select 1 from public.campaigns where id = p_campaign and organization_id = p_org) then
    raise exception 'campanha não encontrada' using errcode = 'P0002';
  end if;
  update public.ad_platform_campaigns set campaign_id = p_campaign where id = p_platform_campaign and organization_id = p_org;
  if not found then raise exception 'campanha da plataforma não encontrada' using errcode = 'P0002'; end if;
  perform private.ads_rebuild_spend(p_org);
end $$;

-- Criar a campanha do Nutra a partir da campanha da plataforma (mesmo nome) e já ligar
create or replace function public.ad_platform_campaign_adopt(p_org uuid, p_platform_campaign uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare pc record; cid uuid;
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select c.name, a.provider into pc from public.ad_platform_campaigns c join public.ad_accounts a on a.id = c.ad_account_id
   where c.id = p_platform_campaign and c.organization_id = p_org;
  if pc.name is null then raise exception 'campanha da plataforma não encontrada' using errcode = 'P0002'; end if;
  cid := public.create_campaign(p_org, left(case when length(trim(pc.name)) < 2 then 'Campanha ' || pc.name else pc.name end, 120), pc.provider);
  perform public.ad_platform_campaign_link(p_org, p_platform_campaign, cid);
  return cid;
end $$;

-- Para a sincronização agendada: contas ativas com login, de organizações reais
create or replace function public.ad_sync_targets() returns table (organization_id uuid, account_id uuid, login_id uuid, provider text,
  external_id text, manager_id text, last_synced_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select a.organization_id, a.id, a.login_id, a.provider, a.external_id, a.manager_id, a.last_synced_at
    from public.ad_accounts a join public.organizations o on o.id = a.organization_id
   where a.enabled and a.available and a.login_id is not null and not o.is_demo
   order by a.last_synced_at nulls first limit 200;
$$;

create or replace function public.marketing_report(p_org uuid, p_from date, p_to date, p_group text default 'campaign') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  if p_group not in ('campaign', 'platform', 'day') then raise exception 'agrupamento inválido' using errcode = '23514'; end if;
  return (
    with sp as (
      select s.campaign_id, s.day, s.spend_cents, coalesce(s.impressions, 0) as impressions, coalesce(s.clicks, 0) as clicks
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
                          else day::text end as k, 'sp' as t, spend_cents as v1, impressions as v2, clicks as v3, 0::bigint as v4, null::text as fs, null::text as ls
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
             count(*) filter (where t = 'cv') as conversations,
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

revoke execute on function public.ad_login_save(uuid, text, text, text, text, timestamptz) from public, anon;
revoke execute on function public.ad_login_secret(uuid, uuid) from public, anon;
revoke execute on function public.ad_logins_list(uuid) from public, anon;
revoke execute on function public.ad_accounts_discovered(uuid, uuid, jsonb) from public, anon;
revoke execute on function public.ad_login_failed(uuid, uuid, text) from public, anon;
revoke execute on function public.ad_login_remove(uuid, uuid) from public, anon;
revoke execute on function public.ad_account_set_enabled(uuid, uuid, boolean) from public, anon;
revoke execute on function public.ad_sync_store(uuid, uuid, date, date, jsonb, text) from public, anon;
revoke execute on function public.ad_sync_failed(uuid, uuid, text) from public, anon;
revoke execute on function public.ad_platform_campaign_link(uuid, uuid, uuid) from public, anon;
revoke execute on function public.ad_platform_campaign_adopt(uuid, uuid) from public, anon;
revoke execute on function public.ad_sync_targets() from public, anon, authenticated;
grant execute on function public.ad_login_save(uuid, text, text, text, text, timestamptz) to authenticated, service_role;
grant execute on function public.ad_login_secret(uuid, uuid) to authenticated, service_role;
grant execute on function public.ad_logins_list(uuid) to authenticated, service_role;
grant execute on function public.ad_accounts_discovered(uuid, uuid, jsonb) to authenticated, service_role;
grant execute on function public.ad_login_failed(uuid, uuid, text) to authenticated, service_role;
grant execute on function public.ad_login_remove(uuid, uuid) to authenticated, service_role;
grant execute on function public.ad_account_set_enabled(uuid, uuid, boolean) to authenticated, service_role;
grant execute on function public.ad_sync_store(uuid, uuid, date, date, jsonb, text) to authenticated, service_role;
grant execute on function public.ad_sync_failed(uuid, uuid, text) to authenticated, service_role;
grant execute on function public.ad_platform_campaign_link(uuid, uuid, uuid) to authenticated, service_role;
grant execute on function public.ad_platform_campaign_adopt(uuid, uuid) to authenticated, service_role;
grant execute on function public.ad_sync_targets() to service_role;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema private to service_role;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.has_permission(uuid, text) to authenticated;
grant execute on function private.my_rank(uuid) to authenticated;
grant execute on function private.shares_org(uuid) to authenticated;
grant execute on function private.conv_visible(uuid, uuid) to authenticated;
