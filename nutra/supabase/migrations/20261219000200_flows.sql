-- =====================================================================
-- Automações visuais (fluxos): editor de nodes e motor de execução no servidor.
-- Ver docs/AUTOMACOES_FLUXOS.md. Migration nova e não destrutiva: reaproveita conversas, clientes,
-- pedidos, perfis, outbox e processed_events. Escritas sensíveis (publicar, status de execução, credenciais)
-- passam por funções que conferem a permissão específica.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Setores de atendimento (transferência e distribuição)
-- ---------------------------------------------------------------------
create table public.service_departments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 60),
  mode text not null default 'least_load' check (mode in ('sequential', 'least_load', 'random', 'weighted')),
  rr_cursor uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, name)
);
create trigger service_departments_touch before update on public.service_departments for each row execute function private.touch_updated_at();
create trigger service_departments_audit after insert or update or delete on public.service_departments for each row execute function private.audit_emit('service.department');

create table public.service_department_members (
  organization_id uuid not null,
  department_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  weight integer not null default 1 check (weight between 1 and 100),
  primary key (department_id, user_id),
  foreign key (organization_id, department_id) references public.service_departments(organization_id, id) on delete cascade
);

alter table public.conversations add column department_id uuid;
alter table public.conversations add constraint conversations_department_fk
  foreign key (organization_id, department_id) references public.service_departments(organization_id, id) on delete set null (department_id);

-- ---------------------------------------------------------------------
-- Fluxos, versões (imutáveis) e gatilhos da versão publicada
-- ---------------------------------------------------------------------
create table public.flows (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 120),
  description text not null default '' check (length(description) <= 500),
  tags text[] not null default '{}' check (cardinality(tags) <= 10),
  status text not null default 'draft' check (status in ('draft', 'active', 'paused', 'archived')),
  draft jsonb not null default '{"nodes": [], "edges": []}' check (jsonb_typeof(draft) = 'object' and pg_column_size(draft) <= 700000),
  draft_settings jsonb not null default '{}' check (jsonb_typeof(draft_settings) = 'object'),
  draft_rev integer not null default 0,
  draft_saved_at timestamptz,
  draft_saved_by uuid references public.profiles(id),
  published_version_id uuid,
  published_at timestamptz,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create index flows_org on public.flows (organization_id, status, updated_at desc);
create trigger flows_touch before update on public.flows for each row execute function private.touch_updated_at();
-- o rascunho salva sozinho a cada poucos segundos: a auditoria registra só o que muda o comportamento
create trigger flows_audit after insert or delete or update of name, description, status, published_version_id on public.flows
  for each row execute function private.audit_emit('flow', 'draft,draft_settings');

create table public.flow_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  flow_id uuid not null,
  version integer not null check (version >= 1),
  graph jsonb not null,
  settings jsonb not null,
  note text not null default '' check (length(note) <= 300),
  restored_from uuid,
  published_by uuid not null references public.profiles(id),
  published_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (flow_id, version),
  foreign key (organization_id, flow_id) references public.flows(organization_id, id) on delete cascade
);
create or replace function private.flow_version_immutable() returns trigger language plpgsql as $$
begin raise exception 'versão publicada não pode ser alterada (publique uma nova)' using errcode = '42501'; end $$;
create trigger flow_versions_immutable before update on public.flow_versions for each row execute function private.flow_version_immutable();
create trigger flow_versions_audit after insert on public.flow_versions for each row execute function private.audit_emit('flow.version', 'graph,settings');
alter table public.flows add constraint flows_published_fk
  foreign key (organization_id, published_version_id) references public.flow_versions(organization_id, id) on delete set null (published_version_id);

create table public.flow_triggers (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  flow_id uuid not null,
  version_id uuid not null,
  node_id text not null check (length(node_id) <= 40),
  kind text not null check (kind like 'trigger.%' and length(kind) <= 60),
  config jsonb not null default '{}',
  priority integer not null default 50,
  next_run_at timestamptz,
  last_run_at timestamptz,
  foreign key (organization_id, flow_id) references public.flows(organization_id, id) on delete cascade,
  foreign key (organization_id, version_id) references public.flow_versions(organization_id, id) on delete cascade
);
create index flow_triggers_kind on public.flow_triggers (organization_id, kind);
create index flow_triggers_schedule on public.flow_triggers (next_run_at) where kind = 'trigger.schedule';

-- ---------------------------------------------------------------------
-- Execuções (sessões), histórico de cada node, caixa de entrada e efeitos externos
-- ---------------------------------------------------------------------
create table public.flow_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  flow_id uuid not null,
  version_id uuid not null,
  conversation_id uuid,
  customer_id uuid,
  order_id uuid,
  contact_wa_id text check (contact_wa_id is null or contact_wa_id ~ '^[0-9]{8,20}$'),
  parent_session_id uuid,
  parent_node text check (parent_node is null or length(parent_node) <= 40),
  depth smallint not null default 0 check (depth between 0 and 3),
  status text not null default 'active' check (status in ('active', 'waiting_reply', 'waiting_event', 'waiting_time', 'paused', 'transferred', 'completed', 'cancelled', 'failed')),
  node text check (node is null or length(node) <= 40),
  wait jsonb,
  vars jsonb not null default '{}' check (pg_column_size(vars) <= 200000),
  outputs jsonb not null default '{}' check (pg_column_size(outputs) <= 400000),
  counters jsonb not null default '{}',
  event jsonb not null default '{}' check (pg_column_size(event) <= 50000),
  trigger_kind text not null,
  trigger_event_id uuid,
  dedup_key text check (dedup_key is null or length(dedup_key) <= 200),
  wake_at timestamptz,
  attempts integer not null default 0 check (attempts between 0 and 50),
  locked_until timestamptz,
  lock_token uuid,
  detail text check (detail is null or length(detail) <= 1000),
  error text check (error is null or length(error) <= 2000),
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (organization_id, id),
  foreign key (organization_id, flow_id) references public.flows(organization_id, id) on delete cascade,
  foreign key (organization_id, version_id) references public.flow_versions(organization_id, id) on delete cascade,
  foreign key (organization_id, conversation_id) references public.conversations(organization_id, id) on delete set null (conversation_id),
  foreign key (organization_id, customer_id) references public.customers(organization_id, id) on delete set null (customer_id),
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete set null (order_id),
  foreign key (organization_id, parent_session_id) references public.flow_sessions(organization_id, id) on delete set null (parent_session_id)
);
-- um robô por conversa (o subfluxo roda enquanto o pai espera, por isso o filtro de profundidade)
create unique index flow_sessions_one_per_conversation on public.flow_sessions (conversation_id)
  where conversation_id is not null and depth = 0 and status in ('active', 'waiting_reply', 'waiting_event', 'waiting_time', 'paused');
create unique index flow_sessions_dedup on public.flow_sessions (flow_id, dedup_key) where dedup_key is not null;
create index flow_sessions_due on public.flow_sessions (wake_at) where status in ('active', 'waiting_reply', 'waiting_event', 'waiting_time');
create index flow_sessions_flow on public.flow_sessions (organization_id, flow_id, started_at desc);
create index flow_sessions_status on public.flow_sessions (organization_id, status, updated_at desc);
create index flow_sessions_waiting_event on public.flow_sessions (organization_id, (wait->>'event')) where status = 'waiting_event';
create trigger flow_sessions_touch before update on public.flow_sessions for each row execute function private.touch_updated_at();

create table public.flow_steps (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  session_id uuid not null,
  node_id text not null check (length(node_id) <= 40),
  node_type text not null check (length(node_type) <= 60),
  status text not null check (status in ('ok', 'waiting', 'error', 'retry', 'skipped', 'info')),
  port text check (port is null or length(port) <= 60),
  input jsonb,
  output jsonb,
  error text check (error is null or length(error) <= 2000),
  duration_ms integer not null default 0 check (duration_ms >= 0),
  tokens_in integer not null default 0,
  tokens_out integer not null default 0,
  cost_micros bigint not null default 0,
  created_at timestamptz not null default now(),
  foreign key (organization_id, session_id) references public.flow_sessions(organization_id, id) on delete cascade
);
create index flow_steps_session on public.flow_steps (session_id, id);
create index flow_steps_recent on public.flow_steps (organization_id, created_at desc);
create index flow_steps_errors on public.flow_steps (organization_id, created_at desc) where status in ('error', 'retry');

create table public.flow_inbox (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  session_id uuid not null,
  kind text not null check (kind in ('reply', 'event', 'resume')),
  payload jsonb not null default '{}' check (pg_column_size(payload) <= 50000),
  dedup_key text not null check (length(dedup_key) <= 200),
  created_at timestamptz not null default now(),
  consumed_at timestamptz,
  unique (session_id, dedup_key),
  foreign key (organization_id, session_id) references public.flow_sessions(organization_id, id) on delete cascade
);
create index flow_inbox_pending on public.flow_inbox (session_id, id) where consumed_at is null;

create table public.flow_effects (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  session_id uuid not null,
  effect_key text not null check (length(effect_key) <= 200),
  kind text not null check (length(kind) <= 40),
  status text not null default 'pending' check (status in ('pending', 'done', 'unknown', 'failed')),
  ref text check (ref is null or length(ref) <= 200),
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id, effect_key),
  foreign key (organization_id, session_id) references public.flow_sessions(organization_id, id) on delete cascade
);
create trigger flow_effects_touch before update on public.flow_effects for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------
-- Credenciais (segredo no Supabase Vault), webhooks de entrada, agentes de IA e base de conhecimento
-- ---------------------------------------------------------------------
create table public.flow_credentials (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 80),
  kind text not null check (kind in ('bearer', 'header', 'basic', 'hmac')),
  header_name text not null default '' check (header_name ~ '^[A-Za-z0-9-]{0,60}$'),
  allowed_hosts text[] not null default '{}' check (cardinality(allowed_hosts) <= 20),
  hint text not null default '' check (length(hint) <= 8),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, name)
);
create trigger flow_credentials_touch before update on public.flow_credentials for each row execute function private.touch_updated_at();
create trigger flow_credentials_audit after insert or update or delete on public.flow_credentials for each row execute function private.audit_emit('flow.credential');
create table private.flow_credential_secrets (
  credential_id uuid primary key references public.flow_credentials(id) on delete cascade,
  secret_id uuid not null
);

create table public.flow_webhooks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 80),
  token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  credential_id uuid not null,
  enabled boolean not null default true,
  last_received_at timestamptz,
  last_payload jsonb check (last_payload is null or pg_column_size(last_payload) <= 12000),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, credential_id) references public.flow_credentials(organization_id, id) on delete restrict
);
create trigger flow_webhooks_audit after insert or update of name, enabled, credential_id or delete on public.flow_webhooks for each row execute function private.audit_emit('flow.webhook');

create table public.ai_knowledge_docs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null check (length(trim(title)) between 2 and 120),
  content text not null check (length(content) between 10 and 100000),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create trigger ai_knowledge_docs_touch before update on public.ai_knowledge_docs for each row execute function private.touch_updated_at();
create trigger ai_knowledge_docs_audit after insert or update or delete on public.ai_knowledge_docs for each row execute function private.audit_emit('ai.knowledge', 'content');

create table public.ai_agents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 80),
  model text not null check (model in ('claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5')),
  instructions text not null check (length(instructions) between 10 and 20000),
  knowledge_ids uuid[] not null default '{}' check (cardinality(knowledge_ids) <= 20),
  tools text[] not null default '{}' check (cardinality(tools) <= 10),
  max_tokens integer not null default 1500 check (max_tokens between 256 and 8000),
  timeout_seconds integer not null default 45 check (timeout_seconds between 5 and 120),
  on_error text not null default 'transfer' check (on_error in ('transfer', 'error_port')),
  handoff_keywords text[] not null default '{}' check (cardinality(handoff_keywords) <= 20),
  enabled boolean not null default true,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create trigger ai_agents_touch before update on public.ai_agents for each row execute function private.touch_updated_at();
create trigger ai_agents_audit after insert or update or delete on public.ai_agents for each row execute function private.audit_emit('ai.agent');

-- ---------------------------------------------------------------------
-- Opt-out (supressão) e limites da organização
-- ---------------------------------------------------------------------
create table public.flow_suppressions (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  wa_id text not null check (wa_id ~ '^[0-9]{8,20}$'),
  reason text not null default '' check (length(reason) <= 200),
  source text not null default 'contact' check (source in ('contact', 'team')),
  created_at timestamptz not null default now(),
  primary key (organization_id, wa_id)
);
create table public.flow_org_settings (
  id uuid not null default gen_random_uuid() unique,
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  opt_out_words text[] not null default array['parar', 'sair da lista', 'stop', 'descadastrar'],
  max_per_contact_per_day integer not null default 30 check (max_per_contact_per_day between 1 and 200),
  quiet_start text check (quiet_start is null or quiet_start ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  quiet_end text check (quiet_end is null or quiet_end ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  updated_at timestamptz not null default now()
);
create trigger flow_org_settings_touch before update on public.flow_org_settings for each row execute function private.touch_updated_at();
create trigger flow_org_settings_audit after insert or update on public.flow_org_settings for each row execute function private.audit_emit('flow.settings');

-- ---------------------------------------------------------------------
-- RLS: leitura por permissão; escrita por política (cadastros) ou por função (publicar, execuções, segredos)
-- ---------------------------------------------------------------------
alter table public.service_departments enable row level security;
alter table public.service_department_members enable row level security;
alter table public.flows enable row level security;
alter table public.flow_versions enable row level security;
alter table public.flow_triggers enable row level security;
alter table public.flow_sessions enable row level security;
alter table public.flow_steps enable row level security;
alter table public.flow_inbox enable row level security;
alter table public.flow_effects enable row level security;
alter table public.flow_credentials enable row level security;
alter table public.flow_webhooks enable row level security;
alter table public.ai_knowledge_docs enable row level security;
alter table public.ai_agents enable row level security;
alter table public.flow_suppressions enable row level security;
alter table public.flow_org_settings enable row level security;

create policy departments_select on public.service_departments for select to authenticated
  using (private.has_permission(organization_id, 'conversations.read') or private.has_permission(organization_id, 'automations.read'));
create policy departments_write on public.service_departments for all to authenticated
  using (private.has_permission(organization_id, 'conversations.assign')) with check (private.has_permission(organization_id, 'conversations.assign'));
create policy department_members_select on public.service_department_members for select to authenticated
  using (private.has_permission(organization_id, 'conversations.read') or private.has_permission(organization_id, 'automations.read'));
create policy department_members_write on public.service_department_members for all to authenticated
  using (private.has_permission(organization_id, 'conversations.assign')) with check (private.has_permission(organization_id, 'conversations.assign'));

create policy flows_select on public.flows for select to authenticated using (private.has_permission(organization_id, 'automations.read'));
create policy flows_insert on public.flows for insert to authenticated with check (private.has_permission(organization_id, 'automations.create'));
create policy flows_update on public.flows for update to authenticated
  using (private.has_permission(organization_id, 'automations.edit')) with check (private.has_permission(organization_id, 'automations.edit'));
create policy flow_versions_select on public.flow_versions for select to authenticated using (private.has_permission(organization_id, 'automations.read'));
create policy flow_triggers_select on public.flow_triggers for select to authenticated using (private.has_permission(organization_id, 'automations.read'));
create policy flow_sessions_select on public.flow_sessions for select to authenticated using (private.has_permission(organization_id, 'automations.read'));
create policy flow_steps_select on public.flow_steps for select to authenticated using (private.has_permission(organization_id, 'automations.logs'));
create policy flow_credentials_select on public.flow_credentials for select to authenticated
  using (private.has_permission(organization_id, 'automations.integrations') or private.has_permission(organization_id, 'automations.edit'));
create policy flow_webhooks_select on public.flow_webhooks for select to authenticated
  using (private.has_permission(organization_id, 'automations.integrations') or private.has_permission(organization_id, 'automations.edit'));
create policy flow_webhooks_write on public.flow_webhooks for all to authenticated
  using (private.has_permission(organization_id, 'automations.integrations')) with check (private.has_permission(organization_id, 'automations.integrations'));
create policy ai_knowledge_select on public.ai_knowledge_docs for select to authenticated using (private.has_permission(organization_id, 'automations.read'));
create policy ai_knowledge_write on public.ai_knowledge_docs for all to authenticated
  using (private.has_permission(organization_id, 'automations.integrations')) with check (private.has_permission(organization_id, 'automations.integrations'));
create policy ai_agents_select on public.ai_agents for select to authenticated using (private.has_permission(organization_id, 'automations.read'));
create policy ai_agents_write on public.ai_agents for all to authenticated
  using (private.has_permission(organization_id, 'automations.integrations')) with check (private.has_permission(organization_id, 'automations.integrations'));
create policy flow_suppressions_select on public.flow_suppressions for select to authenticated using (private.has_permission(organization_id, 'automations.read'));
create policy flow_suppressions_write on public.flow_suppressions for all to authenticated
  using (private.has_permission(organization_id, 'automations.edit')) with check (private.has_permission(organization_id, 'automations.edit'));
create policy flow_org_settings_select on public.flow_org_settings for select to authenticated using (private.has_permission(organization_id, 'automations.read'));
create policy flow_org_settings_write on public.flow_org_settings for all to authenticated
  using (private.has_permission(organization_id, 'automations.publish')) with check (private.has_permission(organization_id, 'automations.publish'));

revoke delete on public.flows from anon, authenticated;
revoke insert, update, delete on public.flow_versions, public.flow_triggers, public.flow_sessions, public.flow_steps, public.flow_inbox, public.flow_effects, public.flow_credentials from anon, authenticated;
revoke select on public.flow_inbox, public.flow_effects from anon, authenticated;
revoke all on private.flow_credential_secrets from public, anon, authenticated;
grant select, insert, update, delete on public.service_departments, public.service_department_members, public.flow_webhooks, public.ai_knowledge_docs,
  public.ai_agents, public.flow_suppressions, public.flow_org_settings to authenticated;
grant select, insert, update on public.flows to authenticated;

-- ---------------------------------------------------------------------
-- Publicar (cria versão imutável e refaz os gatilhos) e mudar o status
-- ---------------------------------------------------------------------
create or replace function public.flow_publish(p_org uuid, p_flow uuid, p_rev integer, p_graph jsonb, p_settings jsonb, p_triggers jsonb,
  p_note text, p_restored_from uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare f public.flows; v integer; vid uuid; t jsonb;
begin
  if not private.has_permission(p_org, 'automations.publish') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into f from public.flows where id = p_flow and organization_id = p_org for update;
  if f.id is null then raise exception 'fluxo não encontrado' using errcode = 'P0002'; end if;
  if f.status = 'archived' then raise exception 'fluxo arquivado: restaure antes de publicar' using errcode = '23514'; end if;
  if p_restored_from is null and f.draft_rev <> p_rev then raise exception 'o rascunho mudou em outra aba: recarregue antes de publicar' using errcode = '40001'; end if;
  select coalesce(max(version), 0) + 1 into v from public.flow_versions where flow_id = p_flow;
  insert into public.flow_versions (organization_id, flow_id, version, graph, settings, note, restored_from, published_by)
  values (p_org, p_flow, v, p_graph, p_settings, left(coalesce(p_note, ''), 300), p_restored_from, auth.uid()) returning id into vid;
  delete from public.flow_triggers where flow_id = p_flow;
  for t in select * from jsonb_array_elements(coalesce(p_triggers, '[]'::jsonb)) loop
    insert into public.flow_triggers (organization_id, flow_id, version_id, node_id, kind, config, priority, next_run_at)
    values (p_org, p_flow, vid, t->>'nodeId', t->>'kind', coalesce(t->'config', '{}'::jsonb), coalesce((p_settings->>'priority')::int, 50),
            nullif(t->>'nextRunAt', '')::timestamptz);
  end loop;
  update public.flows set published_version_id = vid, published_at = now(), status = 'active',
         draft = case when p_restored_from is null then draft else p_graph end,
         draft_settings = case when p_restored_from is null then draft_settings else p_settings end,
         draft_rev = case when p_restored_from is null then draft_rev else draft_rev + 1 end
   where id = p_flow;
  perform private.emit_event(p_org, 'flow.published', 'flows', p_flow::text, jsonb_build_object('flow_id', p_flow, 'version', v, 'version_id', vid, 'actor_user_id', auth.uid()), 'flow-pub:' || vid);
  return vid;
end $$;

create or replace function public.flow_set_status(p_org uuid, p_flow uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare f public.flows;
begin
  if p_status not in ('active', 'paused', 'archived', 'draft') then raise exception 'situação inválida' using errcode = '23514'; end if;
  if not (private.has_permission(p_org, case when p_status = 'archived' or p_status = 'draft' then 'automations.edit' else 'automations.pause' end)) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  select * into f from public.flows where id = p_flow and organization_id = p_org for update;
  if f.id is null then raise exception 'fluxo não encontrado' using errcode = 'P0002'; end if;
  if p_status = 'active' and f.published_version_id is null then raise exception 'publique o fluxo antes de ativar' using errcode = '23514'; end if;
  if p_status = 'draft' and f.status <> 'archived' then raise exception 'só um fluxo arquivado volta para rascunho' using errcode = '23514'; end if;
  update public.flows set status = case when p_status = 'draft' and published_version_id is not null then 'paused' else p_status end where id = p_flow;
  -- arquivar encerra o que estava em andamento (pausar só segura; arquivar não volta sozinho)
  if p_status = 'archived' then
    update public.flow_sessions set status = 'cancelled', detail = 'Fluxo arquivado', finished_at = now(), wake_at = null, locked_until = null, lock_token = null
     where flow_id = p_flow and organization_id = p_org and status in ('active', 'waiting_reply', 'waiting_event', 'waiting_time', 'paused');
  end if;
end $$;

-- Pausar, retomar, cancelar ou tentar de novo uma execução (pessoa com automations.pause)
create or replace function public.flow_session_control(p_org uuid, p_session uuid, p_action text) returns text
language plpgsql security definer set search_path = '' as $$
declare s public.flow_sessions; unk boolean;
begin
  if not private.has_permission(p_org, 'automations.pause') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into s from public.flow_sessions where id = p_session and organization_id = p_org for update;
  if s.id is null then raise exception 'execução não encontrada' using errcode = 'P0002'; end if;
  if p_action = 'cancel' then
    if s.status not in ('active', 'waiting_reply', 'waiting_event', 'waiting_time', 'paused') then raise exception 'esta execução já terminou' using errcode = '23514'; end if;
    update public.flow_sessions set status = 'cancelled', detail = 'Cancelada pela equipe', finished_at = now(), locked_until = null, lock_token = null where id = s.id;
  elsif p_action = 'pause' then
    if s.status not in ('active', 'waiting_reply', 'waiting_event', 'waiting_time') then raise exception 'só execuções em andamento podem ser pausadas' using errcode = '23514'; end if;
    update public.flow_sessions set status = 'paused', detail = 'Pausada pela equipe',
           counters = counters || jsonb_build_object('paused_from', s.status, 'paused_wake', s.wake_at), wake_at = null, locked_until = null, lock_token = null where id = s.id;
  elsif p_action = 'resume' then
    if s.status <> 'paused' then raise exception 'a execução não está pausada' using errcode = '23514'; end if;
    -- volta ao estado de antes (esperando resposta continua esperando, com o mesmo prazo); pausa feita pelo bloco "Pausar" segue pela saída
    update public.flow_sessions set status = coalesce(nullif(s.counters->>'paused_from', ''), 'active'), detail = 'Retomada pela equipe',
           counters = counters - 'paused_from' - 'paused_wake',
           wake_at = case when s.counters ? 'paused_from' then nullif(s.counters->>'paused_wake', '')::timestamptz else now() end
     where id = s.id;
    insert into public.flow_inbox (organization_id, session_id, kind, payload, dedup_key)
    select p_org, s.id, 'resume', jsonb_build_object('by', auth.uid()), 'resume:' || gen_random_uuid() where not (s.counters ? 'paused_from');
  elsif p_action = 'retry' then
    if s.status <> 'failed' then raise exception 'só execuções com falha podem ser repetidas' using errcode = '23514'; end if;
    select exists (select 1 from public.flow_effects e where e.session_id = s.id and e.status in ('unknown', 'pending')) into unk;
    if unk then raise exception 'não é seguro repetir: uma ação externa ficou com resultado desconhecido. Confira manualmente e cancele.' using errcode = '23514'; end if;
    if s.node is null then raise exception 'não há etapa para repetir' using errcode = '23514'; end if;
    update public.flow_sessions set status = 'active', attempts = 0, error = null, detail = 'Repetida pela equipe', wake_at = now(), finished_at = null,
           wait = null, locked_until = null, lock_token = null where id = s.id;
  else
    raise exception 'ação inválida' using errcode = '23514';
  end if;
  insert into public.flow_steps (organization_id, session_id, node_id, node_type, status, output)
  values (p_org, s.id, coalesce(s.node, '-'), 'control', 'info', jsonb_build_object('action', p_action, 'by', auth.uid()));
  return p_action;
end $$;

-- Efeitos externos de uma execução (sem resultado bruto): para quem vê os registros saber o que já foi feito antes de repetir
create or replace function public.flow_session_effects(p_org uuid, p_session uuid)
returns table (effect_key text, kind text, status text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select e.effect_key, e.kind, e.status, e.updated_at from public.flow_effects e
   where e.organization_id = p_org and e.session_id = p_session and private.has_permission(p_org, 'automations.logs')
   order by e.id limit 500
$$;

-- Credencial: o segredo vai para o Vault e nunca volta para a tela
create or replace function public.flow_credential_save(p_org uuid, p_name text, p_kind text, p_header text, p_hosts text[], p_secret text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare cid uuid; sid uuid;
begin
  if not private.has_permission(p_org, 'automations.integrations') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if length(coalesce(p_secret, '')) < 8 then raise exception 'segredo curto demais' using errcode = '23514'; end if;
  insert into public.flow_credentials (organization_id, name, kind, header_name, allowed_hosts, hint)
  values (p_org, trim(p_name), p_kind, coalesce(p_header, ''), coalesce(p_hosts, '{}'), '…' || right(p_secret, 4)) returning id into cid;
  sid := vault.create_secret(p_secret, 'nutra_flow_' || replace(cid::text, '-', ''), 'Credencial de fluxo (Nutra)');
  insert into private.flow_credential_secrets (credential_id, secret_id) values (cid, sid);
  return cid;
end $$;

create or replace function public.flow_credential_delete(p_org uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  if not private.has_permission(p_org, 'automations.integrations') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.flow_webhooks where credential_id = p_id) then raise exception 'credencial em uso por um webhook: apague o webhook antes' using errcode = '23514'; end if;
  select s.secret_id into sid from private.flow_credential_secrets s join public.flow_credentials c on c.id = s.credential_id where c.id = p_id and c.organization_id = p_org;
  delete from public.flow_credentials where id = p_id and organization_id = p_org;
  if not found then raise exception 'credencial não encontrada' using errcode = 'P0002'; end if;
  if sid is not null then delete from vault.secrets where id = sid; end if;
end $$;

-- Segredo para o motor (somente serviço)
create or replace function public.flow_credential_secret(p_org uuid, p_id uuid) returns table (kind text, header_name text, allowed_hosts text[], secret text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query select c.kind, c.header_name, c.allowed_hosts, d.decrypted_secret::text
    from public.flow_credentials c join private.flow_credential_secrets s on s.credential_id = c.id
    join vault.decrypted_secrets d on d.id = s.secret_id where c.id = p_id and c.organization_id = p_org;
end $$;

-- ---------------------------------------------------------------------
-- Distribuição por setor: sequencial, menor carga, aleatória ou ponderada (com prioridade ao responsável)
-- ---------------------------------------------------------------------
create or replace function private.flow_pick_agent(p_org uuid, p_department uuid, p_mode text, p_prefer uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare d public.service_departments; pick uuid; mode text;
begin
  if p_prefer is not null and private.conv_can_reply(p_org, p_prefer)
     and (p_department is null or exists (select 1 from public.service_department_members m where m.department_id = p_department and m.user_id = p_prefer)) then
    return p_prefer;
  end if;
  if p_department is null then
    if p_mode = 'sequential' or p_mode = 'least_load' then return private.conv_pick_agent(p_org); end if;
    select a.user_id into pick from public.conversation_agents a where a.organization_id = p_org and a.active and private.conv_can_reply(p_org, a.user_id) order by random() limit 1;
    return pick;
  end if;
  select * into d from public.service_departments where id = p_department and organization_id = p_org for update;
  if d.id is null then return null; end if;
  mode := coalesce(nullif(p_mode, ''), d.mode);
  with elig as (
    select m.user_id, m.weight, coalesce(a.max_open, 40) as max_open,
           (select count(*) from public.conversations c where c.organization_id = p_org and c.assignee_user_id = m.user_id and c.status <> 'closed') as load
      from public.service_department_members m
      left join public.conversation_agents a on a.organization_id = p_org and a.user_id = m.user_id
     where m.department_id = d.id and coalesce(a.active, true) and private.conv_can_reply(p_org, m.user_id)
  ), avail as (select * from elig where load < max_open)
  select user_id into pick from avail
   order by case when mode = 'least_load' then load else 0 end,
            case when mode = 'sequential' then (user_id <= coalesce(d.rr_cursor, '00000000-0000-0000-0000-000000000000'::uuid))::int else 0 end,
            case when mode = 'random' then random() when mode = 'weighted' then -ln(greatest(random(), 1e-9)) / weight else 0 end,
            user_id
   limit 1;
  if pick is not null then update public.service_departments set rr_cursor = pick where id = d.id; end if;
  return pick;
end $$;

-- Transferir conversa (somente serviço; o motor chama ao executar "Transferir")
create or replace function public.flow_transfer(p_org uuid, p_conv uuid, p_target text, p_department uuid, p_user uuid, p_mode text, p_prefer_owner boolean,
  p_note text, p_flow_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare c public.conversations; who uuid; prefer uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into c from public.conversations where id = p_conv and organization_id = p_org for update;
  if c.id is null then raise exception 'conversa não encontrada' using errcode = 'P0002'; end if;
  if p_prefer_owner then
    prefer := coalesce(c.assignee_user_id, (select owner_user_id from public.customers where id = c.customer_id));
  end if;
  if p_target = 'user' then
    who := case when p_user is not null and private.conv_can_reply(p_org, p_user) then p_user end;
  else
    who := private.flow_pick_agent(p_org, case when p_target = 'department' then p_department end, p_mode, prefer);
  end if;
  if who is null then
    -- setor/atendente específico sem ninguém: o fluxo decide (saída "Ninguém disponível")
    if p_target <> 'auto' then return null; end if;
    -- equipe com distribuição manual (ou todos ocupados): a conversa fica na fila de atendimento, sem responsável
    update public.conversations set status = case when status = 'closed' then 'open' else status end, closed_at = null, unread_count = greatest(unread_count, 1)
     where id = c.id;
    insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body)
    values (p_org, c.id, 'internal', 'system', left('Fluxo "' || coalesce(p_flow_name, '') || '" passou o atendimento para a fila da equipe.' || coalesce(' ' || nullif(trim(p_note), ''), ''), 4096));
    return 'fila';
  end if;
  update public.conversations set assignee_user_id = who, department_id = coalesce(case when p_target = 'department' then p_department end, department_id),
         status = case when status = 'closed' then 'open' else status end, closed_at = null, unread_count = greatest(unread_count, 1)
   where id = c.id;
  insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body)
  values (p_org, c.id, 'internal', 'system', left('Fluxo "' || coalesce(p_flow_name, '') || '" transferiu o atendimento.' || coalesce(' ' || nullif(trim(p_note), ''), ''), 4096));
  perform private.notify(p_org, who, 'conversation.assigned', 'Atendimento transferido pelo fluxo',
    coalesce(c.contact_name, '+' || c.contact_wa_id) || coalesce(' · ' || nullif(left(trim(p_note), 140), ''), ''), '/atendimentos/' || c.id);
  perform private.emit_event(p_org, 'conversation.assigned', 'conversations', c.id::text,
    jsonb_build_object('conversation_id', c.id, 'from', c.assignee_user_id, 'to', who, 'actor_user_id', null, 'source', 'flow'), 'flow-transfer:' || c.id || ':' || gen_random_uuid());
  return who::text;
end $$;

-- ---------------------------------------------------------------------
-- Humano assumiu: mensagem escrita por pessoa (ou enviada pelo celular na coexistência) encerra o robô da conversa
-- ---------------------------------------------------------------------
create or replace function private.flow_human_takeover() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.direction = 'out' and (new.author_user_id is not null or (new.external_id is not null and new.status = 'sent')) then
    update public.flow_sessions set status = 'transferred', detail = 'Uma pessoa da equipe respondeu: o robô parou', finished_at = now(), locked_until = null, lock_token = null
     where conversation_id = new.conversation_id and status in ('active', 'waiting_reply', 'waiting_event', 'waiting_time', 'paused');
  end if;
  return new;
end $$;
create trigger conversation_messages_flow_takeover after insert on public.conversation_messages for each row execute function private.flow_human_takeover();

-- Funil e fluxo não disputam a mesma conversa: com fluxo em andamento, o funil não começa
create or replace function public.funnel_on_inbound(p_org uuid, p_conv uuid, p_message bigint, p_new boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare
  r public.funnel_runs; c public.conversations; m public.conversation_messages; f uuid; src text; txt text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into c from public.conversations where id = p_conv and organization_id = p_org;
  if c.id is null then return 'sem conversa'; end if;
  select * into m from public.conversation_messages where id = p_message and organization_id = p_org and direction = 'in';
  if m.id is null then return 'sem mensagem'; end if;

  select * into r from public.funnel_runs where conversation_id = p_conv and status in ('running', 'waiting_reply', 'waiting_time') for update;
  if r.id is not null then
    if r.status = 'waiting_reply' then
      update public.funnel_runs set reply_message_id = m.id, reply_id = m.reply_id, reply_text = left(m.body, 1000), wake_at = now()
       where id = r.id;
      return 'resposta';
    end if;
    return 'em andamento';
  end if;
  if exists (select 1 from public.flow_sessions s where s.conversation_id = p_conv and s.status in ('active', 'waiting_reply', 'waiting_event', 'waiting_time', 'paused')) then
    return 'fluxo em andamento';
  end if;

  if exists (select 1 from public.organizations where id = p_org and is_demo) then return 'demonstração'; end if;
  txt := lower(coalesce(m.body, ''));
  if p_new and (c.ad_source_id is not null or c.campaign_id is not null) then
    select id into f from public.funnels
     where organization_id = p_org and enabled and trigger = 'ad'
       and ((c.ad_source_id is not null and c.ad_source_id = any(ad_ids)) or (c.campaign_id is not null and c.campaign_id = any(campaign_ids))
            or (cardinality(ad_ids) = 0 and cardinality(campaign_ids) = 0))
     order by (c.ad_source_id = any(ad_ids)) desc nulls last, (cardinality(ad_ids) + cardinality(campaign_ids)) = 0, created_at
     limit 1;
    src := 'ad';
  end if;
  if f is null and length(txt) > 0 then
    select id into f from public.funnels
     where organization_id = p_org and enabled and trigger = 'keyword'
       and exists (select 1 from unnest(keywords) k where length(trim(k)) > 0 and position(lower(trim(k)) in txt) > 0)
     order by created_at limit 1;
    src := 'keyword';
  end if;
  if f is null and p_new then
    select id into f from public.funnels where organization_id = p_org and enabled and trigger = 'new_conversation' order by created_at limit 1;
    src := 'new_conversation';
  end if;
  if f is null then return 'nenhum funil'; end if;
  if not exists (select 1 from public.funnels where id = f and flow->>'start' is not null) then return 'funil vazio'; end if;
  perform private.funnel_begin(p_org, f, p_conv, src, null);
  return 'iniciado';
end $$;

-- Indicadores do painel (quem vê automações vê os números, sem conteúdo das mensagens)
create or replace function public.flow_dashboard(p_org uuid, p_from timestamptz, p_to timestamptz, p_flow uuid, p_version uuid, p_status text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare res jsonb;
begin
  if not private.has_permission(p_org, 'automations.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  with s as (
    select * from public.flow_sessions x where x.organization_id = p_org and x.started_at >= p_from and x.started_at < p_to
       and (p_flow is null or x.flow_id = p_flow) and (p_version is null or x.version_id = p_version) and (p_status is null or x.status = p_status)
  ), st as (
    select t.* from public.flow_steps t join s on s.id = t.session_id
  )
  select jsonb_build_object(
    'total', (select count(*) from s),
    'running', (select count(*) from s where status in ('active', 'waiting_reply', 'waiting_event', 'waiting_time')),
    'paused', (select count(*) from s where status = 'paused'),
    'completed', (select count(*) from s where status = 'completed'),
    'failed', (select count(*) from s where status = 'failed'),
    'cancelled', (select count(*) from s where status = 'cancelled'),
    'transferred', (select count(*) from s where status = 'transferred'),
    'avgSeconds', (select coalesce(round(avg(extract(epoch from (finished_at - started_at)))), 0) from s where finished_at is not null),
    'messages', (select count(*) from st where status = 'ok' and node_type like 'msg.%'),
    'aiCalls', (select count(*) from st where node_type like 'ai.%' and status in ('ok', 'error', 'waiting')),
    'tokensIn', (select coalesce(sum(tokens_in), 0) from st), 'tokensOut', (select coalesce(sum(tokens_out), 0) from st),
    'costMicros', (select coalesce(sum(cost_micros), 0) from st),
    'byFlow', (select coalesce(jsonb_agg(r order by r->>'total' desc), '[]') from (
        select jsonb_build_object('flowId', f.id, 'name', f.name, 'total', count(s.id), 'completed', count(*) filter (where s.status = 'completed'),
               'failed', count(*) filter (where s.status = 'failed'), 'transferred', count(*) filter (where s.status = 'transferred'),
               'avgSeconds', coalesce(round(avg(extract(epoch from (s.finished_at - s.started_at))) filter (where s.finished_at is not null)), 0)) as r
          from s join public.flows f on f.id = s.flow_id group by f.id, f.name) q),
    'byNode', (select coalesce(jsonb_agg(r), '[]') from (
        select jsonb_build_object('flowId', s2.flow_id, 'nodeId', st2.node_id, 'type', st2.node_type, 'runs', count(*),
               'errors', count(*) filter (where st2.status = 'error'), 'avgMs', coalesce(round(avg(st2.duration_ms)), 0),
               'ports', (select jsonb_object_agg(port, n) from (select st3.port, count(*) n from st st3 join s s3 on s3.id = st3.session_id
                          where s3.flow_id = s2.flow_id and st3.node_id = st2.node_id and st3.port is not null group by st3.port) pp)) as r
          from st st2 join s s2 on s2.id = st2.session_id where st2.node_type <> 'control' group by s2.flow_id, st2.node_id, st2.node_type) q),
    'abandon', (select coalesce(jsonb_agg(r), '[]') from (
        select jsonb_build_object('flowId', flow_id, 'nodeId', node, 'count', count(*)) as r from s
         where status in ('cancelled', 'failed') and node is not null group by flow_id, node order by count(*) desc limit 20) q)
  ) into res;
  return res;
end $$;

-- ---------------------------------------------------------------------
-- Motor (somente serviço): pegar execuções com algo a fazer, gravar mensagem de saída e início manual
-- ---------------------------------------------------------------------
create or replace function public.flow_claim(p_limit integer default 20) returns setof public.flow_sessions
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query
  with due as (
    select s.id from public.flow_sessions s
     where s.status in ('active', 'waiting_reply', 'waiting_event', 'waiting_time', 'paused')
       and (s.locked_until is null or s.locked_until < now())
       and ((s.status in ('active', 'waiting_reply', 'waiting_event', 'waiting_time') and s.wake_at <= now())
         or exists (select 1 from public.flow_inbox i where i.session_id = s.id and i.consumed_at is null
                     and (s.status <> 'paused' or i.kind = 'resume')))
     order by s.wake_at nulls first
     limit greatest(1, least(p_limit, 100))
     for update of s skip locked
  )
  update public.flow_sessions s set locked_until = now() + interval '3 minutes', lock_token = gen_random_uuid()
    from due where s.id = due.id returning s.*;
end $$;

create or replace function public.flow_send_begin(p_org uuid, p_conv uuid, p_kind text, p_body text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare mid bigint;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, status)
  values (p_org, p_conv, 'out', case when p_kind in ('text', 'image', 'audio', 'video', 'document', 'interactive', 'template') then p_kind else 'text' end,
          left(coalesce(nullif(trim(p_body), ''), '[' || p_kind || ']'), 4096), 'queued')
  returning id into mid;
  update public.conversations set last_message_at = now(), last_preview = left(coalesce(nullif(trim(p_body), ''), '[' || p_kind || ']'), 200)
   where id = p_conv and organization_id = p_org;
  return mid;
end $$;

-- A equipe coloca o contato da conversa num fluxo publicado que tenha o gatilho "Início manual"
create or replace function public.flow_start_manual(p_org uuid, p_flow uuid, p_conv uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t public.flow_triggers; c public.conversations; sid uuid;
begin
  if not private.has_permission(p_org, 'conversations.reply') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into c from public.conversations where id = p_conv and organization_id = p_org;
  if c.id is null then raise exception 'conversa não encontrada' using errcode = 'P0002'; end if;
  select tr.* into t from public.flow_triggers tr join public.flows f on f.id = tr.flow_id
   where tr.flow_id = p_flow and tr.organization_id = p_org and tr.kind = 'trigger.manual' and f.status = 'active' limit 1;
  if t.id is null then raise exception 'este fluxo não está ativo ou não tem o gatilho "Início manual"' using errcode = '23514'; end if;
  if exists (select 1 from public.flow_sessions s where s.conversation_id = p_conv and s.depth = 0 and s.status in ('active', 'waiting_reply', 'waiting_event', 'waiting_time', 'paused')) then
    raise exception 'esta conversa já tem um fluxo em andamento' using errcode = '23514';
  end if;
  if exists (select 1 from public.flow_suppressions x where x.organization_id = p_org and x.wa_id = c.contact_wa_id) then
    raise exception 'o contato pediu para não receber mensagens automáticas' using errcode = '23514';
  end if;
  insert into public.flow_sessions (organization_id, flow_id, version_id, conversation_id, customer_id, contact_wa_id, status, node, trigger_kind, event, wake_at)
  values (p_org, p_flow, t.version_id, c.id, c.customer_id, c.contact_wa_id, 'active', t.node_id, 'trigger.manual',
          jsonb_build_object('type', 'manual', 'started_by', auth.uid()), now())
  returning id into sid;
  return sid;
end $$;

revoke execute on function public.flow_claim(integer), public.flow_send_begin(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.flow_claim(integer), public.flow_send_begin(uuid, uuid, text, text) to service_role;
revoke execute on function public.flow_start_manual(uuid, uuid, uuid) from public, anon;
grant execute on function public.flow_start_manual(uuid, uuid, uuid) to authenticated, service_role;

revoke execute on function public.flow_publish(uuid, uuid, integer, jsonb, jsonb, jsonb, text, uuid), public.flow_set_status(uuid, uuid, text),
  public.flow_session_control(uuid, uuid, text), public.flow_credential_save(uuid, text, text, text, text[], text), public.flow_credential_delete(uuid, uuid),
  public.flow_dashboard(uuid, timestamptz, timestamptz, uuid, uuid, text), public.flow_session_effects(uuid, uuid) from public, anon;
grant execute on function public.flow_publish(uuid, uuid, integer, jsonb, jsonb, jsonb, text, uuid), public.flow_set_status(uuid, uuid, text),
  public.flow_session_control(uuid, uuid, text), public.flow_credential_save(uuid, text, text, text, text[], text), public.flow_credential_delete(uuid, uuid),
  public.flow_dashboard(uuid, timestamptz, timestamptz, uuid, uuid, text), public.flow_session_effects(uuid, uuid) to authenticated, service_role;
revoke execute on function public.flow_credential_secret(uuid, uuid), public.flow_transfer(uuid, uuid, text, uuid, uuid, text, boolean, text, text) from public, anon, authenticated;
grant execute on function public.flow_credential_secret(uuid, uuid), public.flow_transfer(uuid, uuid, text, uuid, uuid, text, boolean, text, text) to service_role;
revoke execute on function private.flow_pick_agent(uuid, uuid, text, uuid) from public, anon, authenticated;
