-- =====================================================================
-- WhatsApp pelo cadastro incorporado da Meta (Embedded Signup), sem token colado na Vercel.
-- Documentação oficial lida em 08/12/2026 (ver INTEGRATIONS.md): embedded-signup (overview, implementation,
-- onboarding-customers-as-a-tech-provider), cloud-api/reference/registration.
-- - O app da Meta é o da plataforma (o mesmo dos anúncios, já no cofre); a "configuração" do Facebook Login for
--   Business (config_id) não é segredo e fica junto do app.
-- - Cada empresa conecta o próprio número: o token de negócio (business integration system user) e o PIN de
--   duas etapas do número ficam no Supabase Vault, por organização.
-- =====================================================================

alter table private.platform_ad_apps
  add column wa_config_id text check (wa_config_id is null or wa_config_id ~ '^[0-9]{5,30}$');

create table private.whatsapp_tokens (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  token_id uuid not null,
  pin_id uuid,
  business_id text check (business_id is null or business_id ~ '^[0-9]{5,30}$'),
  updated_at timestamptz not null default now()
);
revoke all on private.whatsapp_tokens from public, anon, authenticated;

-- Administrador da plataforma informa o ID da configuração do cadastro incorporado (não é segredo)
create or replace function public.platform_whatsapp_config_save(p_config text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'só o administrador da plataforma configura' using errcode = '42501'; end if;
  if coalesce(trim(p_config), '') <> '' and trim(p_config) !~ '^[0-9]{5,30}$' then
    raise exception 'ID da configuração inválido (só números)' using errcode = '23514';
  end if;
  update private.platform_ad_apps set wa_config_id = nullif(trim(p_config), ''), updated_at = now() where provider = 'meta';
  if not found then raise exception 'ative primeiro o app da Meta (Marketing › Conexões)' using errcode = 'P0002'; end if;
end $$;

-- Qualquer usuário logado: o botão "Conectar WhatsApp" precisa do ID do app e da configuração (públicos)
create or replace function public.platform_whatsapp_status() returns table (app_id text, config_id text)
language sql stable security definer set search_path = '' as $$
  select a.app_id, a.wa_config_id from private.platform_ad_apps a where a.provider = 'meta';
$$;

-- Conexão concluída no cadastro incorporado (o servidor já trocou o código pelo token e testou o número)
create or replace function public.whatsapp_connect_embedded(p_org uuid, p_token text, p_pin text, p_phone_id text, p_display text,
  p_waba text, p_business text) returns void
language plpgsql security definer set search_path = '' as $$
declare t private.whatsapp_tokens; tid uuid; pid uuid;
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then
    raise exception 'a organização de demonstração não se conecta a contas reais' using errcode = '42501';
  end if;
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_|-]+$' or length(p_token) not between 20 and 1000 then raise exception 'token do WhatsApp inválido' using errcode = '23514'; end if;
  if p_pin is not null and p_pin !~ '^[0-9]{6}$' then raise exception 'PIN inválido' using errcode = '23514'; end if;
  if p_business is not null and p_business !~ '^[0-9]{5,30}$' then raise exception 'empresa inválida' using errcode = '23514'; end if;
  perform public.whatsapp_connect(p_org, p_phone_id, p_display, p_waba);
  select * into t from private.whatsapp_tokens where organization_id = p_org for update;
  if t.token_id is not null and exists (select 1 from vault.secrets where id = t.token_id) then
    perform vault.update_secret(t.token_id, p_token); tid := t.token_id;
  else
    tid := vault.create_secret(p_token, 'nutra_wa_token_' || replace(gen_random_uuid()::text, '-', ''), 'Token do WhatsApp da empresa (Nutra)');
  end if;
  pid := t.pin_id;
  if p_pin is not null then
    if pid is not null and exists (select 1 from vault.secrets where id = pid) then perform vault.update_secret(pid, p_pin);
    else pid := vault.create_secret(p_pin, 'nutra_wa_pin_' || replace(gen_random_uuid()::text, '-', ''), 'PIN de duas etapas do número (Nutra)');
    end if;
  end if;
  insert into private.whatsapp_tokens (organization_id, token_id, pin_id, business_id, updated_at)
  values (p_org, tid, pid, p_business, now())
  on conflict (organization_id) do update set token_id = excluded.token_id, pin_id = excluded.pin_id,
    business_id = coalesce(excluded.business_id, private.whatsapp_tokens.business_id), updated_at = now();
  update public.integration_connections set config = config || jsonb_build_object('mode', 'embedded')
   where organization_id = p_org and provider = 'whatsapp_cloud';
end $$;

create or replace function public.whatsapp_disconnect(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t private.whatsapp_tokens;
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.integration_connections set status = 'awaiting_credentials', last_error = null, config = '{}'::jsonb
   where organization_id = p_org and provider = 'whatsapp_cloud';
  delete from private.whatsapp_tokens where organization_id = p_org returning * into t;
  if t.token_id is not null then delete from vault.secrets where id = t.token_id; end if;
  if t.pin_id is not null then delete from vault.secrets where id = t.pin_id; end if;
end $$;

-- Serviço: token da empresa (envio, modelos, conjunto de dados da Meta)
create or replace function public.whatsapp_org_token(p_org uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (select d.decrypted_secret from private.whatsapp_tokens t join vault.decrypted_secrets d on d.id = t.token_id
           join public.organizations o on o.id = t.organization_id
          where t.organization_id = p_org and not o.is_demo);
end $$;

-- Serviço: segredo do app da Meta da plataforma (assinatura dos webhooks)
create or replace function public.platform_meta_secret() returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (select d.decrypted_secret from private.platform_ad_apps a join vault.decrypted_secrets d on d.id = a.secret_id where a.provider = 'meta');
end $$;

revoke execute on function public.platform_whatsapp_config_save(text), public.platform_whatsapp_status(),
  public.whatsapp_connect_embedded(uuid, text, text, text, text, text, text) from public, anon;
grant execute on function public.platform_whatsapp_config_save(text), public.platform_whatsapp_status(),
  public.whatsapp_connect_embedded(uuid, text, text, text, text, text, text) to authenticated, service_role;
revoke execute on function public.whatsapp_org_token(uuid), public.platform_meta_secret() from public, anon, authenticated;
grant execute on function public.whatsapp_org_token(uuid), public.platform_meta_secret() to service_role;
