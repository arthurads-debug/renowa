-- =====================================================================
-- Nutra · Cláudia, assistente pessoal de cada pessoa da equipe
-- A conversa fica guardada por pessoa e organização (só a própria pessoa lê).
-- A Cláudia age sempre como a pessoa logada: as permissões e as regras do banco são as mesmas da tela.
-- Alterações só acontecem depois que a pessoa toca em "Confirmar" (pending guarda o que foi proposto).
-- =====================================================================

create table public.assistant_threads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  messages jsonb not null default '[]'::jsonb check (jsonb_typeof(messages) = 'array'),
  timeline jsonb not null default '[]'::jsonb check (jsonb_typeof(timeline) = 'array'),
  pending jsonb,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (pg_column_size(messages) < 2000000)
);
create index assistant_threads_user on public.assistant_threads (organization_id, user_id, updated_at desc) where archived_at is null;
create trigger assistant_threads_touch before update on public.assistant_threads for each row execute function private.touch_updated_at();
alter table public.assistant_threads enable row level security;
create policy assistant_threads_own on public.assistant_threads for all to authenticated
  using (user_id = auth.uid() and private.is_member(organization_id))
  with check (user_id = auth.uid() and private.is_member(organization_id));
grant select, insert, update on public.assistant_threads to authenticated;
grant all on public.assistant_threads to service_role;
