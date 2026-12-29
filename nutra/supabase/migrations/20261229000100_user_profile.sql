-- =====================================================================
-- Perfil de cada usuário: nome e foto definidos pela própria pessoa (o WhatsApp já existe em memberships).
-- public.profiles não aceita escrita de quem está logado: tudo passa pelas funções abaixo, sempre sobre a própria
-- linha (auth.uid()). O e-mail nunca muda por aqui. A foto fica fora de profiles para não pesar nas listas.
-- =====================================================================

alter table public.profiles add column photo_version text check (photo_version ~ '^[0-9a-f]{16}$');

create table public.profile_photos (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  jpeg bytea not null check (octet_length(jpeg) between 100 and 204800 and substring(jpeg from 1 for 3) = '\xffd8ff'::bytea),
  updated_at timestamptz not null default now()
);
alter table public.profile_photos enable row level security;
revoke all on public.profile_photos from public, anon, authenticated;
grant select on public.profile_photos to authenticated;

-- A própria pessoa ou quem trabalha com ela numa organização real, os dois ativos. A de demonstração não conta:
-- qualquer conta vira proprietária de uma e poderia incluir alguém só para ver a foto.
create or replace function private.can_see_photo(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user = auth.uid() or exists (
    select 1 from public.memberships mine
      join public.memberships them on them.organization_id = mine.organization_id
      join public.organizations o on o.id = mine.organization_id
     where mine.user_id = auth.uid() and mine.status = 'active' and them.user_id = p_user and them.status = 'active' and not o.is_demo)
$$;
revoke execute on function private.can_see_photo(uuid) from public, anon;
grant execute on function private.can_see_photo(uuid) to authenticated;
create policy profile_photos_select on public.profile_photos for select to authenticated using (private.can_see_photo(user_id));

-- Nome e foto valem em todas as organizações da pessoa. Quem é de uma organização real (mesmo suspenso) não pode mudá-los
-- pela de demonstração: escaparia da auditoria e da suspensão. Trava o vínculo primeiro, na mesma ordem de quem altera
-- cargo, situação ou WhatsApp, para dois salvamentos juntos não se bloquearem.
create or replace function private.require_active_member(p_org uuid) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  perform 1 from public.memberships where organization_id = p_org and user_id = uid and status = 'active' for no key update;
  if not found then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo)
     and exists (select 1 from public.memberships m join public.organizations o on o.id = m.organization_id where m.user_id = uid and not o.is_demo) then
    raise exception 'troque para a sua organização para editar o perfil' using errcode = '42501';
  end if;
  return uid;
end $$;
revoke execute on function private.require_active_member(uuid) from public, anon, authenticated;

create or replace function public.set_my_name(p_org uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := private.require_active_member(p_org);
  nm text := trim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:][:space:]]+', ' ', 'g'));
  old text;
begin
  if length(nm) not between 2 and 120 then raise exception 'o nome precisa ter de 2 a 120 letras' using errcode = '23514'; end if;
  select full_name into old from public.profiles where id = uid for update;
  if old is not distinct from nm then return; end if;
  update public.profiles set full_name = nm where id = uid;
  insert into public.audit_logs (organization_id, actor_user_id, actor_kind, action, entity_type, entity_id, before, after)
  values (p_org, uid, 'user', 'profiles.name', 'profiles', uid::text, jsonb_build_object('full_name', old), jsonb_build_object('full_name', nm));
end $$;

-- p_jpeg nulo remove a foto.
create or replace function public.set_my_photo(p_org uuid, p_jpeg bytea) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := private.require_active_member(p_org);
  ver text;
begin
  if p_jpeg is null then
    delete from public.profile_photos where user_id = uid;
    if not found then return; end if;
  else
    if octet_length(p_jpeg) not between 100 and 204800 or substring(p_jpeg from 1 for 3) <> '\xffd8ff'::bytea then
      raise exception 'a foto precisa ser JPEG de até 200 KB' using errcode = '23514';
    end if;
    insert into public.profile_photos (user_id, jpeg) values (uid, p_jpeg)
    on conflict (user_id) do update set jpeg = excluded.jpeg, updated_at = now();
    ver := left(encode(extensions.digest(p_jpeg, 'sha256'), 'hex'), 16);
  end if;
  update public.profiles set photo_version = ver where id = uid;
  insert into public.audit_logs (organization_id, actor_user_id, actor_kind, action, entity_type, entity_id, after)
  values (p_org, uid, 'user', case when ver is null then 'profiles.photo_removed' else 'profiles.photo' end, 'profiles', uid::text, jsonb_build_object('photo_version', ver));
end $$;

revoke execute on function public.set_my_name(uuid, text), public.set_my_photo(uuid, bytea) from public, anon;
grant execute on function public.set_my_name(uuid, text), public.set_my_photo(uuid, bytea) to authenticated;
