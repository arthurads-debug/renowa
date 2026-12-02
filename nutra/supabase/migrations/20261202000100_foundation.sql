-- =====================================================================
-- Nutra · Fase 1 · Fundação
-- Organizações, operações, perfis, cargos (RBAC), vínculos, auditoria
-- imutável com cadeia de hash, outbox transacional e idempotência de
-- consumidores. Compatível com Supabase (schema auth, auth.uid(), papéis
-- anon/authenticated/service_role).
-- Todos os timestamps em UTC (timestamptz). Fuso de exibição: America/Belem.
-- =====================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Utilitário: updated_at
-- ---------------------------------------------------------------------
create or replace function private.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------
-- Catálogo de cargos e permissões (fonte: packages/shared/src/rbac.ts;
-- um teste de integração garante que os dois estão iguais)
-- ---------------------------------------------------------------------
create table public.roles (
  key text primary key,
  name text not null,
  description text not null,
  rank smallint not null  -- maior = mais poder; usado contra escalonamento
);

create table public.permissions (
  key text primary key,
  module text not null,
  description text not null
);

create table public.role_permissions (
  role_key text not null references public.roles(key) on delete cascade,
  permission_key text not null references public.permissions(key) on delete cascade,
  primary key (role_key, permission_key)
);

-- ---------------------------------------------------------------------
-- Organizações e operações
-- ---------------------------------------------------------------------
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 60),
  timezone text not null default 'America/Belem',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger organizations_touch before update on public.organizations
  for each row execute function private.touch_updated_at();

create table public.operations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  name text not null check (length(trim(name)) between 2 and 120),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 60),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, slug),
  unique (organization_id, id)
);
create trigger operations_touch before update on public.operations
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------
-- Perfis (1:1 com auth.users)
-- ---------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index profiles_email_lower on public.profiles (lower(email));
create trigger profiles_touch before update on public.profiles
  for each row execute function private.touch_updated_at();

create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', null))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------
-- Vínculos (membro de organização com um cargo)
-- ---------------------------------------------------------------------
create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  user_id uuid not null references public.profiles(id) on delete restrict,
  role_key text not null references public.roles(key),
  status text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id)
);
create index memberships_user on public.memberships (user_id);
create trigger memberships_touch before update on public.memberships
  for each row execute function private.touch_updated_at();

-- Restringe o membro a operações específicas (sem linhas = todas).
create table public.membership_operations (
  membership_id uuid not null references public.memberships(id) on delete cascade,
  organization_id uuid not null,
  operation_id uuid not null,
  primary key (membership_id, operation_id),
  foreign key (organization_id, operation_id) references public.operations(organization_id, id)
);

-- ---------------------------------------------------------------------
-- Funções de autorização (usadas pelas políticas RLS e pelo backend)
-- ---------------------------------------------------------------------
create or replace function private.is_member(org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.organization_id = org and m.user_id = auth.uid() and m.status = 'active'
  );
$$;

create or replace function private.has_permission(org uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.role_permissions rp on rp.role_key = m.role_key
    where m.organization_id = org
      and m.user_id = auth.uid()
      and m.status = 'active'
      and rp.permission_key = perm
  );
$$;

create or replace function private.my_rank(org uuid) returns smallint
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select r.rank from public.memberships m join public.roles r on r.key = m.role_key
    where m.organization_id = org and m.user_id = auth.uid() and m.status = 'active'
  ), 0)::smallint;
$$;

-- Exposta ao backend/front: permissões efetivas do usuário logado na org.
create or replace function public.my_permissions(org uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select rp.permission_key
  from public.memberships m
  join public.role_permissions rp on rp.role_key = m.role_key
  where m.organization_id = org and m.user_id = auth.uid() and m.status = 'active'
  order by 1;
$$;

-- ---------------------------------------------------------------------
-- Integrações (status; segredos NUNCA ficam aqui — ver SECURITY.md)
-- ---------------------------------------------------------------------
create table public.integration_connections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  provider text not null check (provider in (
    'supabase', 'redis', 'whatsapp_cloud', 'meta_ads', 'google_ads', 'paylog', 'ai', 'invoice_provider'
  )),
  status text not null default 'awaiting_credentials'
    check (status in ('awaiting_credentials', 'connected', 'error', 'disabled')),
  last_tested_at timestamptz,
  last_error text,
  config jsonb not null default '{}'::jsonb,   -- somente dados não sensíveis
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider),
  -- "connected" só pode existir com um teste real registrado
  check (status <> 'connected' or last_tested_at is not null)
);
create trigger integration_connections_touch before update on public.integration_connections
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------
-- Auditoria imutável com cadeia de hash por organização
-- ---------------------------------------------------------------------
create table public.audit_logs (
  id bigint generated always as identity primary key,
  organization_id uuid,                  -- null = evento de plataforma
  actor_user_id uuid,
  actor_kind text not null default 'user' check (actor_kind in ('user', 'system', 'worker', 'webhook')),
  action text not null,
  entity_type text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  metadata jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  prev_hash text,
  hash text not null
);
create index audit_logs_org_time on public.audit_logs (organization_id, occurred_at desc);
create index audit_logs_entity on public.audit_logs (entity_type, entity_id);

create or replace function private.audit_canonical(a public.audit_logs) returns text
language sql immutable as $$
  select concat_ws('|',
    coalesce(a.organization_id::text, '-'), coalesce(a.actor_user_id::text, '-'), a.actor_kind,
    a.action, a.entity_type, coalesce(a.entity_id, '-'),
    coalesce(a.before::text, '-'), coalesce(a.after::text, '-'), a.metadata::text,
    to_char(a.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    coalesce(a.prev_hash, '-'));
$$;

create or replace function private.audit_chain() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  last text;
begin
  perform pg_advisory_xact_lock(hashtextextended(coalesce(new.organization_id::text, 'platform'), 7));
  select a.hash into last from public.audit_logs a
   where a.organization_id is not distinct from new.organization_id
   order by a.id desc limit 1;
  new.prev_hash := last;
  new.occurred_at := now();
  new.hash := encode(extensions.digest(private.audit_canonical(new), 'sha256'), 'hex');
  return new;
end $$;

create trigger audit_logs_chain before insert on public.audit_logs
  for each row execute function private.audit_chain();

create or replace function private.audit_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_logs é imutável (tentativa de %)', tg_op using errcode = '42501';
end $$;

create trigger audit_logs_no_update before update or delete on public.audit_logs
  for each row execute function private.audit_immutable();
create trigger audit_logs_no_truncate before truncate on public.audit_logs
  for each statement execute function private.audit_immutable();

-- Verificação da cadeia (monitoramento e testes)
create or replace function public.audit_verify_chain(org uuid)
returns table (ok boolean, checked bigint, first_broken_id bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  r public.audit_logs;
  prev text := null;
  n bigint := 0;
begin
  if org is not null and not private.has_permission(org, 'audit.read')
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  for r in select * from public.audit_logs a
            where a.organization_id is not distinct from org order by a.id loop
    n := n + 1;
    if r.prev_hash is distinct from prev
       or r.hash <> encode(extensions.digest(private.audit_canonical(r), 'sha256'), 'hex') then
      return query select false, n, r.id; return;
    end if;
    prev := r.hash;
  end loop;
  return query select true, n, null::bigint;
end $$;

-- ---------------------------------------------------------------------
-- Transactional outbox + idempotência de consumidores
-- ---------------------------------------------------------------------
create table public.outbox_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid,
  event_type text not null,
  event_version smallint not null default 1,
  aggregate_type text not null,
  aggregate_id text not null,
  payload jsonb not null,
  idempotency_key text not null unique,
  occurred_at timestamptz not null default now(),
  available_at timestamptz not null default now(),
  published_at timestamptz,
  attempts integer not null default 0,
  last_error text
);
create index outbox_pending on public.outbox_events (available_at) where published_at is null;

create table public.processed_events (
  consumer text not null,
  event_id uuid not null,
  processed_at timestamptz not null default now(),
  primary key (consumer, event_id)
);

create table public.dead_letter_events (
  id bigint generated always as identity primary key,
  consumer text not null,
  event_id uuid not null,
  event_type text not null,
  payload jsonb not null,
  error text not null,
  attempts integer not null,
  failed_at timestamptz not null default now(),
  unique (consumer, event_id)
);

create table public.worker_heartbeats (
  worker_id text primary key,
  kind text not null,
  started_at timestamptz not null,
  last_seen_at timestamptz not null default now(),
  info jsonb not null default '{}'::jsonb
);

-- Escrita no outbox a partir de gatilhos/funções do banco
create or replace function private.emit_event(
  org uuid, ev_type text, agg_type text, agg_id text, body jsonb, idem text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.outbox_events (organization_id, event_type, aggregate_type, aggregate_id, payload, idempotency_key)
  values (org, ev_type, agg_type, agg_id, body, idem)
  on conflict (idempotency_key) do nothing;
end $$;

-- ---------------------------------------------------------------------
-- Gatilho único de auditoria + evento para tabelas da Fase 1
-- O ator vem de auth.uid() (JWT validado), nunca do cliente.
-- ---------------------------------------------------------------------
create or replace function private.audit_and_emit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  org uuid;
  ent_id text;
  act text;
  b jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  a jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  audit_id bigint;
begin
  if tg_op = 'UPDATE' and b = a then return new; end if;
  -- remove colunas técnicas do diff
  b := b - 'updated_at'; a := a - 'updated_at';
  if tg_op = 'UPDATE' and b = a then return new; end if;

  ent_id := coalesce(a->>'id', b->>'id');
  org := coalesce((a->>'organization_id')::uuid, (b->>'organization_id')::uuid,
                  case when tg_table_name = 'organizations' then ent_id::uuid end);
  act := tg_table_name || '.' || lower(tg_op);

  insert into public.audit_logs (organization_id, actor_user_id, actor_kind, action, entity_type, entity_id, before, after)
  values (org, auth.uid(), case when auth.uid() is null then 'system' else 'user' end,
          act, tg_table_name, ent_id, b, a)
  returning id into audit_id;

  perform private.emit_event(org,
    case tg_table_name
      when 'organizations' then 'organization'
      when 'operations' then 'operation'
      when 'memberships' then 'membership'
      when 'integration_connections' then 'integration'
    end || case tg_op when 'INSERT' then '.created' when 'UPDATE' then '.updated' else '.deleted' end,
    tg_table_name, ent_id,
    jsonb_build_object('before', b, 'after', a, 'actor_user_id', auth.uid()),
    'audit:' || audit_id);

  return coalesce(new, old);
end $$;

create trigger organizations_audit after insert or update or delete on public.organizations
  for each row execute function private.audit_and_emit();
create trigger operations_audit after insert or update or delete on public.operations
  for each row execute function private.audit_and_emit();
create trigger memberships_audit after insert or update or delete on public.memberships
  for each row execute function private.audit_and_emit();
create trigger integration_connections_audit after insert or update or delete on public.integration_connections
  for each row execute function private.audit_and_emit();

-- ---------------------------------------------------------------------
-- Proteção contra escalonamento de privilégio em vínculos
-- ---------------------------------------------------------------------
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

create trigger memberships_guard before insert or update or delete on public.memberships
  for each row execute function private.guard_membership();

-- ---------------------------------------------------------------------
-- RPCs de domínio (atômicas)
-- ---------------------------------------------------------------------
create or replace function public.create_organization(p_name text, p_slug text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  org_id uuid;
begin
  if uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  insert into public.organizations (name, slug) values (trim(p_name), p_slug) returning id into org_id;
  insert into public.memberships (organization_id, user_id, role_key) values (org_id, uid, 'owner');
  insert into public.operations (organization_id, name, slug) values (org_id, 'Operação principal', 'principal');
  insert into public.integration_connections (organization_id, provider)
  select org_id, p from unnest(array['whatsapp_cloud','meta_ads','google_ads','paylog','ai','invoice_provider']) p;
  return org_id;
end $$;

-- Adiciona um usuário já cadastrado (por e-mail) à organização.
create or replace function public.add_member_by_email(p_org uuid, p_email text, p_role text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  target uuid;
  mid uuid;
begin
  if not private.has_permission(p_org, 'permissions.manage') then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  select id into target from public.profiles where lower(email) = lower(trim(p_email));
  if target is null then
    raise exception 'usuário não encontrado; peça para a pessoa criar a conta primeiro' using errcode = 'P0002';
  end if;
  insert into public.memberships (organization_id, user_id, role_key) values (p_org, target, p_role)
  returning id into mid;
  return mid;
end $$;

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.roles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.organizations enable row level security;
alter table public.operations enable row level security;
alter table public.profiles enable row level security;
alter table public.memberships enable row level security;
alter table public.membership_operations enable row level security;
alter table public.integration_connections enable row level security;
alter table public.audit_logs enable row level security;
alter table public.outbox_events enable row level security;
alter table public.processed_events enable row level security;
alter table public.dead_letter_events enable row level security;
alter table public.worker_heartbeats enable row level security;

create policy catalog_read on public.roles for select to authenticated using (true);
create policy catalog_read on public.permissions for select to authenticated using (true);
create policy catalog_read on public.role_permissions for select to authenticated using (true);

create policy org_select on public.organizations for select to authenticated
  using (private.is_member(id));
create policy org_update on public.organizations for update to authenticated
  using (private.has_permission(id, 'settings.manage'))
  with check (private.has_permission(id, 'settings.manage'));

create policy op_select on public.operations for select to authenticated
  using (private.is_member(organization_id));
create policy op_insert on public.operations for insert to authenticated
  with check (private.has_permission(organization_id, 'settings.manage'));
create policy op_update on public.operations for update to authenticated
  using (private.has_permission(organization_id, 'settings.manage'))
  with check (private.has_permission(organization_id, 'settings.manage'));

create policy profile_select on public.profiles for select to authenticated
  using (id = auth.uid() or exists (
    select 1 from public.memberships them
    where them.user_id = profiles.id and private.has_permission(them.organization_id, 'permissions.read')));
create policy profile_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy member_select on public.memberships for select to authenticated
  using (user_id = auth.uid() or private.has_permission(organization_id, 'permissions.read'));
create policy member_insert on public.memberships for insert to authenticated
  with check (private.has_permission(organization_id, 'permissions.manage'));
create policy member_update on public.memberships for update to authenticated
  using (private.has_permission(organization_id, 'permissions.manage'))
  with check (private.has_permission(organization_id, 'permissions.manage'));

create policy member_ops_select on public.membership_operations for select to authenticated
  using (private.has_permission(organization_id, 'permissions.read')
         or exists (select 1 from public.memberships m where m.id = membership_id and m.user_id = auth.uid()));
create policy member_ops_write on public.membership_operations for all to authenticated
  using (private.has_permission(organization_id, 'permissions.manage'))
  with check (private.has_permission(organization_id, 'permissions.manage'));

create policy integ_select on public.integration_connections for select to authenticated
  using (private.has_permission(organization_id, 'integrations.read'));
-- Escrita de status de integração apenas pelo backend com service_role (após teste real).

create policy audit_select on public.audit_logs for select to authenticated
  using (organization_id is not null and private.has_permission(organization_id, 'audit.read'));
-- Sem políticas de insert/update/delete: escrita só por gatilhos (security definer).

-- outbox, processed_events, dead_letter_events, worker_heartbeats: sem políticas
-- para authenticated → acesso negado; apenas service_role (bypass RLS).

-- ---------------------------------------------------------------------
-- Grants (Supabase já concede por padrão; explicitamos o mínimo)
-- ---------------------------------------------------------------------
revoke all on public.audit_logs from anon, authenticated;
grant select on public.audit_logs to authenticated;
revoke all on public.outbox_events, public.processed_events, public.dead_letter_events, public.worker_heartbeats from anon, authenticated;
revoke execute on function public.create_organization(text, text) from anon;
revoke execute on function public.add_member_by_email(uuid, text, text) from anon;
revoke execute on function public.audit_verify_chain(uuid) from anon;
revoke execute on function public.my_permissions(uuid) from anon;
