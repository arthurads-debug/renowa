-- =====================================================================
-- Cadastro aberto cria apenas conta de vendedor: quem se cadastra sozinho não abre organização
-- (não vira proprietário). Entra numa organização pelo convite, com o cargo que o convite der.
-- Só o proprietário convida alguém como proprietário (regra de cargo: ninguém atribui cargo acima do seu).
-- Abrir uma nova organização: quem já é proprietário de uma organização real, ou quem a plataforma
-- liberou em private.org_creators (proprietários atuais já entram liberados).
-- =====================================================================

create table private.org_creators (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  granted_at timestamptz not null default now()
);
revoke all on private.org_creators from public, anon, authenticated;
grant all on private.org_creators to service_role;

insert into private.org_creators (user_id)
select distinct m.user_id from public.memberships m join public.organizations o on o.id = m.organization_id
 where m.role_key = 'owner' and m.status = 'active' and not o.is_demo
on conflict do nothing;

create or replace function private.can_create_org(uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select uid is not null and (
    exists (select 1 from private.org_creators c where c.user_id = uid)
    or exists (select 1 from public.memberships m join public.organizations o on o.id = m.organization_id
                where m.user_id = uid and m.role_key = 'owner' and m.status = 'active' and not o.is_demo))
$$;

create or replace function public.can_create_organization() returns boolean
language sql stable security definer set search_path = '' as $$ select private.can_create_org(auth.uid()) $$;
revoke execute on function public.can_create_organization() from public, anon;
grant execute on function public.can_create_organization() to authenticated, service_role;

create or replace function public.create_organization(p_name text, p_slug text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  org_id uuid;
begin
  if uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  if not private.can_create_org(uid) then
    raise exception 'sua conta é de vendedor: peça ao proprietário um convite para entrar na organização' using errcode = '42501';
  end if;
  insert into public.organizations (name, slug) values (trim(p_name), p_slug) returning id into org_id;
  insert into public.memberships (organization_id, user_id, role_key) values (org_id, uid, 'owner');
  insert into public.operations (organization_id, name, slug) values (org_id, 'Operação principal', 'principal');
  insert into public.integration_connections (organization_id, provider)
  select org_id, p from unnest(array['whatsapp_cloud','meta_ads','google_ads','paylog','ai','invoice_provider']) p;
  perform private.seed_default_pipeline(org_id);
  return org_id;
end $$;
revoke execute on function public.create_organization(text, text) from public, anon;
grant execute on function public.create_organization(text, text) to authenticated, service_role;

-- Convite de proprietário: só quem é proprietário (explícito, além da regra de cargo).
create or replace function private.invitations_owner_only() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role_key = 'owner' and auth.uid() is not null
     and not exists (select 1 from public.memberships m where m.organization_id = new.organization_id and m.user_id = auth.uid()
                      and m.role_key = 'owner' and m.status = 'active') then
    raise exception 'só o proprietário pode convidar alguém como proprietário' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger invitations_owner_only before insert on public.invitations for each row execute function private.invitations_owner_only();
