-- =====================================================================
-- App da Meta / Google da PLATAFORMA (estilo UTMify): a Renowa cria e aprova o app uma vez,
-- e todas as empresas só clicam em "Conectar" e fazem login. Quem cadastra o app é o
-- administrador da plataforma (private.platform_admins), não cada empresa.
-- Substitui o app por organização (20261204000300_ad_apps), que nunca chegou a ter registros.
-- Sem app gravado, continua valendo META_APP_ID/META_APP_SECRET (e GOOGLE_ADS_*) da Vercel.
-- =====================================================================
drop function if exists public.ad_app_save(uuid, text, text, text, text, text);
drop function if exists public.ad_app_remove(uuid, text);
drop function if exists public.ad_app_status(uuid);
drop function if exists public.ad_app_credentials(uuid, text);
delete from vault.secrets where id in (select secret_id from private.ad_apps);
drop table if exists private.ad_apps;

-- Administradores da plataforma (a equipe da Renowa). Inclusão só pelo banco, nunca pela tela.
create table private.platform_admins (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function private.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.platform_admins where user_id = auth.uid());
$$;

create or replace function public.am_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_platform_admin();
$$;

create table private.platform_ad_apps (
  provider text primary key check (provider in ('meta', 'google')),
  app_id text not null check (length(app_id) between 5 and 200),
  app_name text check (app_name is null or length(app_name) <= 200),
  secret_id uuid not null,
  developer_token text check (developer_token is null or length(developer_token) between 10 and 100),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

-- Grava (o servidor só chama depois do teste real na plataforma)
create or replace function public.platform_ad_app_save(p_provider text, p_app_id text, p_secret text, p_name text, p_dev_token text)
returns void language plpgsql security definer set search_path = '' as $$
declare a private.platform_ad_apps; sid uuid;
begin
  if not private.is_platform_admin() then raise exception 'só o administrador da plataforma ativa o app' using errcode = '42501'; end if;
  perform private.ad_app_check_id(p_provider, trim(p_app_id));
  if p_secret is null or length(trim(p_secret)) < 8 or length(p_secret) > 200 then raise exception 'chave secreta inválida' using errcode = '23514'; end if;
  select * into a from private.platform_ad_apps where provider = p_provider for update;
  if a.secret_id is not null then
    perform vault.update_secret(a.secret_id, trim(p_secret));
    sid := a.secret_id;
  else
    sid := vault.create_secret(trim(p_secret), 'nutra_platform_app_' || replace(gen_random_uuid()::text, '-', ''), 'Chave do app de anúncios da plataforma (Nutra)');
  end if;
  insert into private.platform_ad_apps (provider, app_id, app_name, secret_id, developer_token, updated_by, updated_at)
  values (p_provider, trim(p_app_id), nullif(left(trim(coalesce(p_name, '')), 200), ''), sid, nullif(trim(coalesce(p_dev_token, '')), ''), auth.uid(), now())
  on conflict (provider) do update
     set app_id = excluded.app_id, app_name = excluded.app_name, secret_id = excluded.secret_id,
         developer_token = excluded.developer_token, updated_by = excluded.updated_by, updated_at = now();
end $$;

create or replace function public.platform_ad_app_remove(p_provider text) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  if not private.is_platform_admin() then raise exception 'só o administrador da plataforma remove o app' using errcode = '42501'; end if;
  delete from private.platform_ad_apps where provider = p_provider returning secret_id into sid;
  if sid is null then raise exception 'app não encontrado' using errcode = 'P0002'; end if;
  delete from vault.secrets where id = sid;
end $$;

-- Situação (sem a chave): qualquer usuário logado vê se o botão de conectar está liberado
create or replace function public.platform_ad_app_status()
returns table (provider text, app_id text, app_name text, has_dev_token boolean, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select a.provider, a.app_id, a.app_name, a.developer_token is not null, a.updated_at from private.platform_ad_apps a;
$$;

-- Credenciais completas, só para o servidor agindo por uma organização (marketing.manage, integrations.manage ou serviço)
create or replace function public.platform_ad_app_credentials(p_org uuid, p_provider text)
returns table (app_id text, secret text, developer_token text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.ads_allowed(p_org) or private.has_permission(p_org, 'integrations.manage')) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  return query select a.app_id, d.decrypted_secret::text, a.developer_token
    from private.platform_ad_apps a join vault.decrypted_secrets d on d.id = a.secret_id
   where a.provider = p_provider;
end $$;

revoke execute on function public.am_platform_admin() from public, anon;
revoke execute on function public.platform_ad_app_save(text, text, text, text, text) from public, anon;
revoke execute on function public.platform_ad_app_remove(text) from public, anon;
revoke execute on function public.platform_ad_app_status() from public, anon;
revoke execute on function public.platform_ad_app_credentials(uuid, text) from public, anon;
grant execute on function public.am_platform_admin() to authenticated;
grant execute on function public.platform_ad_app_save(text, text, text, text, text) to authenticated;
grant execute on function public.platform_ad_app_remove(text) to authenticated;
grant execute on function public.platform_ad_app_status() to authenticated, service_role;
grant execute on function public.platform_ad_app_credentials(uuid, text) to authenticated, service_role;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema private to service_role;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.has_permission(uuid, text) to authenticated;
grant execute on function private.my_rank(uuid) to authenticated;
grant execute on function private.shares_org(uuid) to authenticated;
grant execute on function private.conv_visible(uuid, uuid) to authenticated;
