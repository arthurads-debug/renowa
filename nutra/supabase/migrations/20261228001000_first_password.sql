-- =====================================================================
-- Primeira senha definida pelo proprietário: a pessoa entra só com e-mail e senha, sem link por e-mail.
-- Quem define a senha poderia entrar no lugar da pessoa; por isso vale apenas:
--   · para o proprietário de uma organização real (na de demonstração, qualquer conta é proprietária);
--   · antes do primeiro acesso: conta que nunca entrou, com e-mail já confirmado e sem senha própria
--     (até lá o proprietário pode corrigir a que ele mesmo definiu);
--   · se a pessoa não participa (nem tem convite) de outra organização real nem é da equipe da plataforma.
-- Se ela entrar depois em outra organização real (ou na equipe da plataforma), a senha é apagada uma vez e ela
-- cria a própria em "Esqueci minha senha". A senha vira hash bcrypt (o mesmo do Supabase Auth);
-- o texto não é gravado nem vai para a auditoria.
-- =====================================================================

-- Contas cuja senha o proprietário definiu. Guarda só a impressão (sha256) do hash, que diz se a senha atual ainda é
-- a dele (e então pode ser corrigida) ou se já é outra.
create table private.first_passwords (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  fingerprint text not null,
  set_at timestamptz not null default now()
);
revoke all on private.first_passwords from public, anon, authenticated;

create or replace function private.has_owner_set_password(p_user uuid, p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.first_passwords f join auth.users u on u.id = f.user_id
    where f.user_id = p_user and f.organization_id = p_org and coalesce(u.encrypted_password, '') <> ''
      and f.fingerprint = encode(extensions.digest(u.encrypted_password::text, 'sha256'), 'hex'))
$$;

create or replace function private.is_real_owner(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships m join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_org and m.user_id = auth.uid() and m.role_key = 'owner' and m.status = 'active' and not o.is_demo)
$$;

-- Motivo de a primeira senha não poder ser definida, ou null quando pode.
create or replace function private.first_password_block(p_org uuid, p_membership uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  m public.memberships;
  u record;
begin
  select * into m from public.memberships where id = p_membership and organization_id = p_org;
  if not found then return 'membro não encontrado'; end if;
  if m.status <> 'active' then return 'reative o acesso da pessoa antes de definir a senha'; end if;
  select a.email, a.encrypted_password, a.last_sign_in_at, a.email_confirmed_at, a.is_sso_user into u from auth.users a where a.id = m.user_id;
  if not found then return 'conta não encontrada'; end if;
  if u.last_sign_in_at is not null or exists (select 1 from auth.sessions s where s.user_id = m.user_id)
     or (coalesce(u.encrypted_password, '') <> '' and not private.has_owner_set_password(m.user_id, p_org)) then
    return 'esta pessoa já tem acesso: só ela pode trocar a senha, em "Esqueci minha senha"';
  end if;
  if exists (select 1 from private.platform_admins p where p.user_id = m.user_id) then
    return 'esta conta é da equipe da plataforma: ela mesma precisa criar a senha';
  end if;
  if u.is_sso_user or exists (select 1 from auth.identities i where i.user_id = m.user_id and i.provider <> 'email') then
    return 'esta conta entra por outro serviço, sem senha';
  end if;
  if u.email_confirmed_at is null then return 'o e-mail desta conta ainda não foi confirmado pela pessoa'; end if;
  if exists (select 1 from public.memberships x join public.organizations o on o.id = x.organization_id
              where x.user_id = m.user_id and x.organization_id <> p_org and not o.is_demo)
     or exists (select 1 from public.invitations i join public.organizations o on o.id = i.organization_id
              where i.email = lower(u.email) and i.organization_id <> p_org and not o.is_demo
                and i.accepted_at is null and i.revoked_at is null) then
    return 'esta pessoa participa de outra organização: ela mesma precisa criar a senha';
  end if;
  return null;
end $$;

-- Quem ainda não entrou, e se a senha já foi definida (vazio para quem não é proprietário).
create or replace function public.first_password_pending(p_org uuid) returns table (membership_id uuid, defined boolean)
language sql stable security definer set search_path = '' as $$
  select m.id, private.has_owner_set_password(m.user_id, p_org) from public.memberships m
   where m.organization_id = p_org and private.is_real_owner(p_org) and private.first_password_block(p_org, m.id) is null
$$;

-- lock_timeout: não fica preso esperando (consulta lenta poderia ir para o log do banco com os parâmetros).
create or replace function public.set_first_password(p_org uuid, p_membership uuid, p_password text) returns void
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  target uuid;
  block text;
  h text;
begin
  if not private.is_real_owner(p_org) then raise exception 'só o proprietário define a primeira senha' using errcode = '42501'; end if;
  if p_password is null or length(p_password) < 8 or octet_length(p_password) > 72 then
    raise exception 'a senha precisa ter de 8 a 72 caracteres' using errcode = '23514';
  end if;
  select m.user_id into target from public.memberships m where m.id = p_membership and m.organization_id = p_org;
  -- Trava a conta: dois pedidos juntos (ou a pessoa entrando agora) não passam os dois pela conferência abaixo
  perform 1 from auth.users where id = target for update;
  block := private.first_password_block(p_org, p_membership);
  if block is not null then raise exception '%', block using errcode = '42501'; end if;
  h := extensions.crypt(p_password, extensions.gen_salt('bf', 10));
  update auth.users set encrypted_password = h, updated_at = now() where id = target;
  insert into private.first_passwords (user_id, organization_id, fingerprint)
  values (target, p_org, encode(extensions.digest(h, 'sha256'), 'hex'))
  on conflict (user_id) do update set organization_id = excluded.organization_id, fingerprint = excluded.fingerprint, set_at = now();
  insert into public.audit_logs (organization_id, actor_user_id, actor_kind, action, entity_type, entity_id, after)
  values (p_org, auth.uid(), 'user', 'memberships.first_password', 'memberships', p_membership::text,
          jsonb_build_object('user_id', target, 'email', (select p.email from public.profiles p where p.id = target)));
end $$;

-- A pessoa passou a ter acesso a mais do que a organização de quem conhece a senha: a senha deixa de valer.
-- Exceção: a organização que ela mesma acabou de abrir (não a derruba da sessão no meio do uso).
create or replace function private.drop_owner_set_password() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  src uuid;
begin
  if tg_table_name = 'memberships' then
    if exists (select 1 from public.organizations o where o.id = new.organization_id and o.is_demo) then return null; end if;
    if new.user_id = auth.uid() and new.role_key = 'owner'
       and not exists (select 1 from public.memberships m where m.organization_id = new.organization_id and m.id <> new.id) then return null; end if;
  end if;
  -- Mesma trava de set_first_password: os dois pedidos juntos não passam um pelo outro
  perform 1 from auth.users where id = new.user_id for update;
  select f.organization_id into src from private.first_passwords f where f.user_id = new.user_id;
  if src is null then return null; end if;
  if tg_table_name = 'memberships' then
    if src = new.organization_id then return null; end if;
  end if;
  -- Vale mesmo que a senha tenha mudado: quem a definiu pode ter entrado na conta e trocado. Acontece uma vez só;
  -- a senha criada depois pelo link do e-mail é da própria pessoa.
  delete from private.first_passwords where user_id = new.user_id;
  update auth.users set encrypted_password = '', updated_at = now() where id = new.user_id;
  delete from auth.sessions where user_id = new.user_id;
  insert into public.audit_logs (organization_id, actor_kind, action, entity_type, entity_id, after)
  values (src, 'system', 'memberships.first_password_cleared', 'memberships',
          (select m.id::text from public.memberships m where m.organization_id = src and m.user_id = new.user_id), jsonb_build_object('user_id', new.user_id));
  return null;
end $$;
create trigger memberships_drop_owner_password after insert on public.memberships for each row execute function private.drop_owner_set_password();
create trigger platform_admins_drop_owner_password after insert on private.platform_admins for each row execute function private.drop_owner_set_password();

revoke execute on function private.is_real_owner(uuid) from public, anon, authenticated;
revoke execute on function private.first_password_block(uuid, uuid) from public, anon, authenticated;
revoke execute on function private.has_owner_set_password(uuid, uuid) from public, anon, authenticated;
revoke execute on function private.drop_owner_set_password() from public, anon, authenticated;
revoke execute on function public.first_password_pending(uuid) from public, anon;
revoke execute on function public.set_first_password(uuid, uuid, text) from public, anon;
grant execute on function public.first_password_pending(uuid) to authenticated;
grant execute on function public.set_first_password(uuid, uuid, text) to authenticated;
