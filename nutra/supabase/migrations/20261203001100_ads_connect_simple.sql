-- =====================================================================
-- Fase 6 · Conexão de anúncios no estilo "clicar, entrar e escolher as contas"
-- - Token OAuth guardado no Supabase Vault (cifrado pelo próprio Supabase): sem chave extra no servidor.
-- - "state" do OAuth guardado no banco (uso único, 15 min, amarrado à organização e ao usuário): sem chave de assinatura.
-- - Escolha das contas de um login de uma vez; importação liga cada campanha da plataforma a uma campanha
--   do Nutra com o mesmo nome (ou cria), a menos que alguém tenha ligado/desligado à mão.
-- =====================================================================

alter table private.ad_logins add column secret_id uuid;
alter table private.ad_logins alter column secret_ciphertext drop not null;
alter table public.ad_platform_campaigns add column link_mode text not null default 'auto' check (link_mode in ('auto', 'manual'));

create table private.ad_oauth_states (
  state text primary key check (length(state) between 20 and 100),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null,
  provider text not null check (provider in ('meta', 'google')),
  expires_at timestamptz not null default now() + interval '15 minutes'
);

-- Ida do OAuth: cria o state de uso único
create or replace function public.ad_oauth_begin(p_org uuid, p_provider text) returns text
language plpgsql security definer set search_path = '' as $$
declare s text;
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then
    raise exception 'a organização de demonstração não se conecta a contas reais' using errcode = '42501';
  end if;
  if p_provider not in ('meta', 'google') then raise exception 'plataforma inválida' using errcode = '23514'; end if;
  delete from private.ad_oauth_states where expires_at < now();
  s := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
  insert into private.ad_oauth_states (state, organization_id, user_id, provider) values (s, p_org, auth.uid(), p_provider);
  return s;
end $$;

-- Volta do OAuth: consome o state (só o mesmo usuário, mesma organização e plataforma, dentro do prazo)
create or replace function public.ad_oauth_finish(p_org uuid, p_provider text, p_state text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare ok boolean;
begin
  delete from private.ad_oauth_states
   where state = p_state and organization_id = p_org and provider = p_provider and user_id = auth.uid() and expires_at > now()
  returning true into ok;
  return coalesce(ok, false) and private.has_permission(p_org, 'marketing.manage');
end $$;

-- Grava (ou atualiza) o login com o token no Vault
create or replace function public.ad_login_store(p_org uuid, p_provider text, p_external_user_id text, p_label text,
  p_token text, p_expires_at timestamptz) returns uuid
language plpgsql security definer set search_path = '' as $$
declare l private.ad_logins; sid uuid;
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then
    raise exception 'a organização de demonstração não se conecta a contas reais' using errcode = '42501';
  end if;
  if p_token is null or length(p_token) < 10 or length(p_token) > 4000 then raise exception 'token inválido' using errcode = '23514'; end if;
  select * into l from private.ad_logins where organization_id = p_org and provider = p_provider and external_user_id = p_external_user_id for update;
  if l.id is not null and l.secret_id is not null then
    perform vault.update_secret(l.secret_id, p_token);
    sid := l.secret_id;
  else
    sid := vault.create_secret(p_token, 'nutra_ads_' || replace(gen_random_uuid()::text, '-', ''), 'Token OAuth de anúncios (Nutra)');
  end if;
  insert into private.ad_logins (organization_id, provider, external_user_id, label, secret_id, secret_ciphertext, expires_at, connected_by)
  values (p_org, p_provider, p_external_user_id, left(trim(p_label), 200), sid, null, p_expires_at, auth.uid())
  on conflict (organization_id, provider, external_user_id) do update
     set label = excluded.label, secret_id = excluded.secret_id, secret_ciphertext = null, expires_at = excluded.expires_at,
         connected_by = excluded.connected_by, connected_at = now()
  returning id into l.id;
  return l.id;
end $$;

-- Token de um login, para o servidor falar com a plataforma (marketing.manage ou serviço)
create or replace function public.ad_login_token(p_org uuid, p_login uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare t text;
begin
  if not private.ads_allowed(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  select d.decrypted_secret into t from private.ad_logins l join vault.decrypted_secrets d on d.id = l.secret_id
   where l.id = p_login and l.organization_id = p_org;
  if t is null then raise exception 'login sem token: conecte de novo' using errcode = 'P0002'; end if;
  return t;
end $$;

-- Desconectar: apaga o token do Vault e o login; contas e histórico ficam
create or replace function public.ad_login_remove(p_org uuid, p_login uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare prov text; sid uuid;
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  delete from private.ad_logins where id = p_login and organization_id = p_org returning provider, secret_id into prov, sid;
  if prov is null then raise exception 'login não encontrado' using errcode = 'P0002'; end if;
  if sid is not null then delete from vault.secrets where id = sid; end if;
  update public.ad_accounts set available = false where organization_id = p_org and login_id is null and provider = prov;
  if not exists (select 1 from private.ad_logins where organization_id = p_org and provider = prov) then
    update public.integration_connections set status = 'awaiting_credentials', last_error = null
     where organization_id = p_org and provider = prov || '_ads';
  end if;
end $$;

-- Escolha das contas de um login (as marcadas importam; as demais deste login, não)
create or replace function public.ad_accounts_choose(p_org uuid, p_login uuid, p_accounts uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if not exists (select 1 from private.ad_logins where id = p_login and organization_id = p_org) then
    raise exception 'login não encontrado' using errcode = 'P0002';
  end if;
  update public.ad_accounts set enabled = (id = any(coalesce(p_accounts, '{}')))
   where organization_id = p_org and login_id = p_login and enabled is distinct from (id = any(coalesce(p_accounts, '{}')));
  select count(*) into n from public.ad_accounts where organization_id = p_org and login_id = p_login and enabled;
  perform private.ads_rebuild_spend(p_org);
  return n;
end $$;

-- Código novo de campanha (mesma regra de create_campaign)
create or replace function private.new_campaign_code(p_org uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare cd text; tries int := 0;
begin
  loop
    cd := upper(substr(translate(encode(extensions.gen_random_bytes(8), 'base64'), '+/=0O1I', ''), 1, 5));
    exit when length(cd) = 5 and not exists (select 1 from public.campaigns where organization_id = p_org and code = cd);
    tries := tries + 1;
    if tries > 50 then raise exception 'não foi possível gerar o código' using errcode = '23514'; end if;
  end loop;
  return cd;
end $$;

-- Liga automaticamente as campanhas da plataforma ainda sem ligação (modo automático):
-- campanha do Nutra com o mesmo nome (sem diferenciar maiúsculas) ou uma nova.
create or replace function private.ads_autolink(p_org uuid, p_account uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r record; cid uuid; nm text;
begin
  for r in select pc.id, pc.name, a.provider from public.ad_platform_campaigns pc join public.ad_accounts a on a.id = pc.ad_account_id
            where pc.organization_id = p_org and pc.ad_account_id = p_account and pc.campaign_id is null and pc.link_mode = 'auto' loop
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

-- Ligação feita à mão passa a valer (e a automática não mexe mais nela)
create or replace function public.ad_platform_campaign_link(p_org uuid, p_platform_campaign uuid, p_campaign uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_campaign is not null and not exists (select 1 from public.campaigns where id = p_campaign and organization_id = p_org) then
    raise exception 'campanha não encontrada' using errcode = 'P0002';
  end if;
  update public.ad_platform_campaigns set campaign_id = p_campaign, link_mode = 'manual' where id = p_platform_campaign and organization_id = p_org;
  if not found then raise exception 'campanha da plataforma não encontrada' using errcode = 'P0002'; end if;
  perform private.ads_rebuild_spend(p_org);
end $$;

-- Importação: igual à anterior, agora com a ligação automática antes de recalcular o investimento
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
  perform private.ads_autolink(p_org, p_account);
  perform private.ads_rebuild_spend(p_org);
  return n;
end $$;

-- Rotina diária: contas ativas com login; p_min_age evita repetir conta importada há pouco
drop function public.ad_sync_targets();
create or replace function public.ad_sync_targets(p_min_age interval default interval '0') returns table (organization_id uuid, account_id uuid,
  login_id uuid, provider text, external_id text, manager_id text, last_synced_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select a.organization_id, a.id, a.login_id, a.provider, a.external_id, a.manager_id, a.last_synced_at
    from public.ad_accounts a join public.organizations o on o.id = a.organization_id
   where a.enabled and a.available and a.login_id is not null and not o.is_demo
     and (a.last_synced_at is null or a.last_synced_at < now() - p_min_age)
   order by a.last_synced_at nulls first limit 200;
$$;

-- O caminho antigo (token cifrado pela aplicação) sai de uso
drop function public.ad_login_save(uuid, text, text, text, text, timestamptz);
drop function public.ad_login_secret(uuid, uuid);
drop function public.ad_platform_campaign_adopt(uuid, uuid);

revoke execute on function public.ad_oauth_begin(uuid, text) from public, anon;
revoke execute on function public.ad_oauth_finish(uuid, text, text) from public, anon;
revoke execute on function public.ad_login_store(uuid, text, text, text, text, timestamptz) from public, anon;
revoke execute on function public.ad_login_token(uuid, uuid) from public, anon;
revoke execute on function public.ad_login_remove(uuid, uuid) from public, anon;
revoke execute on function public.ad_accounts_choose(uuid, uuid, uuid[]) from public, anon;
revoke execute on function public.ad_platform_campaign_link(uuid, uuid, uuid) from public, anon;
revoke execute on function public.ad_sync_store(uuid, uuid, date, date, jsonb, text) from public, anon;
revoke execute on function public.ad_sync_targets(interval) from public, anon, authenticated;
grant execute on function public.ad_oauth_begin(uuid, text) to authenticated;
grant execute on function public.ad_oauth_finish(uuid, text, text) to authenticated;
grant execute on function public.ad_login_store(uuid, text, text, text, text, timestamptz) to authenticated;
grant execute on function public.ad_login_token(uuid, uuid) to authenticated, service_role;
grant execute on function public.ad_login_remove(uuid, uuid) to authenticated, service_role;
grant execute on function public.ad_accounts_choose(uuid, uuid, uuid[]) to authenticated, service_role;
grant execute on function public.ad_platform_campaign_link(uuid, uuid, uuid) to authenticated, service_role;
grant execute on function public.ad_sync_store(uuid, uuid, date, date, jsonb, text) to authenticated, service_role;
grant execute on function public.ad_sync_targets(interval) to service_role;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema private to service_role;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.has_permission(uuid, text) to authenticated;
grant execute on function private.my_rank(uuid) to authenticated;
grant execute on function private.shares_org(uuid) to authenticated;
grant execute on function private.conv_visible(uuid, uuid) to authenticated;
