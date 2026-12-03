-- =====================================================================
-- Nutra · Fase 1 (pendência) · Convites para quem ainda não tem conta
-- O administrador registra o convite (e-mail + cargo). Quando a pessoa cria a conta
-- e entra pela primeira vez (e-mail já confirmado pelo Supabase Auth), o vínculo é
-- criado automaticamente. Não precisa de service role key nem de envio de e-mail próprio.
-- =====================================================================

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  email text not null check (email = lower(email) and length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  role_key text not null references public.roles(key),
  invited_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  accepted_by uuid references public.profiles(id),
  revoked_at timestamptz,
  unique (organization_id, id)
);
create unique index invitations_one_pending on public.invitations (organization_id, email) where accepted_at is null and revoked_at is null;
create index invitations_email_pending on public.invitations (email) where accepted_at is null and revoked_at is null;
create trigger invitations_audit after insert or update on public.invitations
  for each row execute function private.audit_emit('invitation');

alter table public.invitations enable row level security;
create policy invite_select on public.invitations for select to authenticated using (private.has_permission(organization_id, 'permissions.read'));
-- Sem políticas de escrita: só pelas funções abaixo.
revoke insert, update, delete on public.invitations from anon, authenticated;

-- Convida: se a pessoa já tem conta, vira membro na hora; senão fica um convite pendente.
create or replace function public.invite_member(p_org uuid, p_email text, p_role text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  em text := lower(trim(p_email));
  target uuid;
  target_rank smallint;
  rid uuid;
begin
  if not private.has_permission(p_org, 'permissions.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select rank into target_rank from public.roles where key = p_role;
  if target_rank is null then raise exception 'cargo inválido' using errcode = '23514'; end if;
  if target_rank > private.my_rank(p_org) then raise exception 'não é permitido atribuir cargo acima do seu' using errcode = '42501'; end if;
  select id into target from public.profiles where lower(email) = em;
  if target is not null then
    if exists (select 1 from public.memberships where organization_id = p_org and user_id = target) then
      raise exception 'esta pessoa já é membro da organização' using errcode = '23505';
    end if;
    insert into public.memberships (organization_id, user_id, role_key) values (p_org, target, p_role) returning id into rid;
    return jsonb_build_object('kind', 'member', 'id', rid);
  end if;
  if exists (select 1 from public.invitations where organization_id = p_org and email = em and accepted_at is null and revoked_at is null) then
    raise exception 'já existe um convite pendente para este e-mail' using errcode = '23505';
  end if;
  insert into public.invitations (organization_id, email, role_key) values (p_org, em, p_role) returning id into rid;
  return jsonb_build_object('kind', 'invited', 'id', rid);
end $$;

create or replace function public.revoke_invitation(p_org uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'permissions.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.invitations set revoked_at = now()
   where id = p_id and organization_id = p_org and accepted_at is null and revoked_at is null;
  if not found then raise exception 'convite não encontrado ou já encerrado' using errcode = 'P0002'; end if;
end $$;

-- Chamada a cada acesso do usuário logado: aceita convites pendentes do seu e-mail.
create or replace function public.accept_my_invitations() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  em text;
  inv record;
  n integer := 0;
begin
  if uid is null then return 0; end if;
  select lower(email) into em from public.profiles where id = uid;
  if em is null then return 0; end if;
  for inv in select * from public.invitations
              where email = em and accepted_at is null and revoked_at is null for update loop
    update public.invitations set accepted_at = now(), accepted_by = uid where id = inv.id;
    if not exists (select 1 from public.memberships where organization_id = inv.organization_id and user_id = uid) then
      insert into public.memberships (organization_id, user_id, role_key) values (inv.organization_id, uid, inv.role_key);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

revoke execute on function public.invite_member(uuid, text, text) from public, anon;
revoke execute on function public.revoke_invitation(uuid, uuid) from public, anon;
revoke execute on function public.accept_my_invitations() from public, anon;
grant execute on function public.invite_member(uuid, text, text) to authenticated, service_role;
grant execute on function public.revoke_invitation(uuid, uuid) to authenticated, service_role;
grant execute on function public.accept_my_invitations() to authenticated, service_role;

-- Guarda dos vínculos: igual à da fundação + aceite de convite.
create or replace function private.guard_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  actor_rank smallint;
  target_rank smallint;
  old_rank smallint;
  owners int;
begin
  -- Invariante para TODOS (inclusive sistema): sempre resta um proprietário ativo.
  if tg_op in ('UPDATE', 'DELETE') and old.role_key = 'owner' and old.status = 'active' then
    select count(*) into owners from public.memberships
     where organization_id = old.organization_id and role_key = 'owner' and status = 'active' and id <> old.id;
    if owners = 0 and (tg_op = 'DELETE' or new.role_key <> 'owner' or new.status <> 'active') then
      raise exception 'a organização precisa de ao menos um proprietário ativo' using errcode = '42501';
    end if;
  end if;

  -- Operações do sistema (service_role / funções internas sem usuário) passam.
  if auth.uid() is null then return coalesce(new, old); end if;

  -- Aceite de convite: o próprio convidado entra com o cargo do convite que acabou de aceitar
  -- (marcado por public.accept_my_invitations nesta mesma transação; o cargo foi validado no convite).
  if tg_op = 'INSERT' and new.user_id = auth.uid() and exists (
       select 1 from public.invitations i
        where i.organization_id = new.organization_id and i.role_key = new.role_key
          and i.accepted_by = auth.uid() and i.accepted_at = now()) then
    return new;
  end if;

  -- Bootstrap: primeiro vínculo de uma organização recém-criada (só alcançável
  -- via public.create_organization; RLS impede inserir em org da qual não se é membro).
  if tg_op = 'INSERT' and new.user_id = auth.uid() and new.role_key = 'owner'
     and not exists (select 1 from public.memberships where organization_id = new.organization_id) then
    return new;
  end if;

  actor_rank := private.my_rank(coalesce(new.organization_id, old.organization_id));

  if tg_op in ('INSERT', 'UPDATE') then
    select rank into target_rank from public.roles where key = new.role_key;
    if target_rank > actor_rank then
      raise exception 'não é permitido atribuir cargo acima do seu' using errcode = '42501';
    end if;
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    select rank into old_rank from public.roles where key = old.role_key;
    if old_rank > actor_rank then
      raise exception 'não é permitido alterar membro com cargo acima do seu' using errcode = '42501';
    end if;
    if old.user_id = auth.uid() and (tg_op = 'DELETE' or new.role_key <> old.role_key or new.status <> old.status) then
      raise exception 'não é permitido alterar o próprio vínculo' using errcode = '42501';
    end if;
  end if;

  if tg_op = 'UPDATE' and (new.organization_id <> old.organization_id or new.user_id <> old.user_id) then
    raise exception 'organização e usuário do vínculo são imutáveis' using errcode = '42501';
  end if;

  return coalesce(new, old);
end $$;


-- Funções internas continuam fechadas para usuários (inclui as recriadas acima).
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema private to service_role;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.has_permission(uuid, text) to authenticated;
grant execute on function private.my_rank(uuid) to authenticated;
grant execute on function private.shares_org(uuid) to authenticated;
