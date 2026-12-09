-- =====================================================================
-- Nina: avisos (insights) com controle de novidade e resumo do dia
-- assistant_insight_seen: avisos que a pessoa já viu (a chave muda quando o número muda) e quando a Nina apareceu
--   por último — ela só aparece sozinha com novidade e no máximo a cada 30 minutos.
-- assistant_daily_briefs: resumo do dia escrito pela IA, um por pessoa e dia (só o que a pessoa pode ver).
-- Os dois são da própria pessoa (RLS por user_id = auth.uid()).
-- =====================================================================

create table public.assistant_insight_seen (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  key text not null check (length(key) between 1 and 200),
  seen_at timestamptz not null default now(),
  primary key (organization_id, user_id, key)
);
create index assistant_insight_seen_recent on public.assistant_insight_seen (organization_id, user_id, seen_at desc);
alter table public.assistant_insight_seen enable row level security;
create policy assistant_insight_seen_own on public.assistant_insight_seen for all to authenticated
  using (user_id = auth.uid() and private.is_member(organization_id))
  with check (user_id = auth.uid() and private.is_member(organization_id));
grant select, insert, update, delete on public.assistant_insight_seen to authenticated;
grant all on public.assistant_insight_seen to service_role;

create table public.assistant_daily_briefs (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id, day)
);
alter table public.assistant_daily_briefs enable row level security;
create policy assistant_daily_briefs_own on public.assistant_daily_briefs for all to authenticated
  using (user_id = auth.uid() and private.is_member(organization_id))
  with check (user_id = auth.uid() and private.is_member(organization_id));
grant select, insert, update on public.assistant_daily_briefs to authenticated;
grant all on public.assistant_daily_briefs to service_role;
