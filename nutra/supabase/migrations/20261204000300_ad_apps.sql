-- =====================================================================
-- "Ativar Facebook / Google" pela tela (igual ao painel da Renowa): o ID do app e a chave secreta
-- ficam por organização, com a chave no Supabase Vault. O servidor testa o par na plataforma antes
-- de gravar. Sem app gravado, continua valendo META_APP_ID/META_APP_SECRET (e GOOGLE_ADS_*) da Vercel.
-- =====================================================================
create table private.ad_apps (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null check (provider in ('meta', 'google')),
  app_id text not null check (length(app_id) between 5 and 200),
  app_name text check (app_name is null or length(app_name) <= 200),
  secret_id uuid not null,
  developer_token text check (developer_token is null or length(developer_token) between 10 and 100),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  primary key (organization_id, provider)
);

create or replace function private.ad_app_check_id(p_provider text, p_app_id text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_provider = 'meta' and p_app_id !~ '^[0-9]{5,30}$' then
    raise exception 'o ID do app da Meta tem só números' using errcode = '23514';
  end if;
  if p_provider = 'google' and p_app_id !~ '^[0-9A-Za-z._-]{5,150}\.apps\.googleusercontent\.com$' then
    raise exception 'o ID do cliente do Google termina em .apps.googleusercontent.com' using errcode = '23514';
  end if;
  if p_provider not in ('meta', 'google') then raise exception 'plataforma inválida' using errcode = '23514'; end if;
end $$;

-- Grava (o servidor só chama depois do teste real na plataforma)
create or replace function public.ad_app_save(p_org uuid, p_provider text, p_app_id text, p_secret text, p_name text, p_dev_token text)
returns void language plpgsql security definer set search_path = '' as $$
declare a private.ad_apps; sid uuid;
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then
    raise exception 'a organização de demonstração não se conecta a contas reais' using errcode = '42501';
  end if;
  perform private.ad_app_check_id(p_provider, trim(p_app_id));
  if p_secret is null or length(trim(p_secret)) < 8 or length(p_secret) > 200 then raise exception 'chave secreta inválida' using errcode = '23514'; end if;
  select * into a from private.ad_apps where organization_id = p_org and provider = p_provider for update;
  if a.secret_id is not null then
    perform vault.update_secret(a.secret_id, trim(p_secret));
    sid := a.secret_id;
  else
    sid := vault.create_secret(trim(p_secret), 'nutra_app_' || replace(gen_random_uuid()::text, '-', ''), 'Chave do app de anúncios (Nutra)');
  end if;
  insert into private.ad_apps (organization_id, provider, app_id, app_name, secret_id, developer_token, updated_by, updated_at)
  values (p_org, p_provider, trim(p_app_id), nullif(left(trim(coalesce(p_name, '')), 200), ''), sid, nullif(trim(coalesce(p_dev_token, '')), ''), auth.uid(), now())
  on conflict (organization_id, provider) do update
     set app_id = excluded.app_id, app_name = excluded.app_name, secret_id = excluded.secret_id,
         developer_token = excluded.developer_token, updated_by = excluded.updated_by, updated_at = now();
end $$;

-- Remove o app da organização (logins e histórico ficam; sem app o botão some)
create or replace function public.ad_app_remove(p_org uuid, p_provider text) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  delete from private.ad_apps where organization_id = p_org and provider = p_provider returning secret_id into sid;
  if sid is null then raise exception 'app não encontrado' using errcode = 'P0002'; end if;
  delete from vault.secrets where id = sid;
end $$;

-- Situação para a tela (sem a chave)
create or replace function public.ad_app_status(p_org uuid)
returns table (provider text, app_id text, app_name text, has_dev_token boolean, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select a.provider, a.app_id, a.app_name, a.developer_token is not null, a.updated_at
    from private.ad_apps a
   where a.organization_id = p_org
     and (coalesce(auth.role(), '') = 'service_role' or private.has_permission(p_org, 'marketing.read') or private.has_permission(p_org, 'integrations.manage'));
$$;

-- Credenciais completas, só para o servidor (marketing.manage, integrations.manage ou serviço)
create or replace function public.ad_app_credentials(p_org uuid, p_provider text)
returns table (app_id text, secret text, developer_token text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.ads_allowed(p_org) or private.has_permission(p_org, 'integrations.manage')) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  return query select a.app_id, d.decrypted_secret::text, a.developer_token
    from private.ad_apps a join vault.decrypted_secrets d on d.id = a.secret_id
   where a.organization_id = p_org and a.provider = p_provider;
end $$;

revoke execute on function public.ad_app_save(uuid, text, text, text, text, text) from public, anon;
revoke execute on function public.ad_app_remove(uuid, text) from public, anon;
revoke execute on function public.ad_app_status(uuid) from public, anon;
revoke execute on function public.ad_app_credentials(uuid, text) from public, anon;
grant execute on function public.ad_app_save(uuid, text, text, text, text, text) to authenticated;
grant execute on function public.ad_app_remove(uuid, text) to authenticated;
grant execute on function public.ad_app_status(uuid) to authenticated, service_role;
grant execute on function public.ad_app_credentials(uuid, text) to authenticated, service_role;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema private to service_role;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.has_permission(uuid, text) to authenticated;
grant execute on function private.my_rank(uuid) to authenticated;
grant execute on function private.shares_org(uuid) to authenticated;
grant execute on function private.conv_visible(uuid, uuid) to authenticated;
