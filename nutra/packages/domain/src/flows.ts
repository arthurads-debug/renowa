/**
 * Fluxos de automação: serviços das telas (sempre com a identidade de quem está usando: RLS + requirePermission).
 * O motor (só serviço) fica em flow-runtime.ts. Publicar valida o desenho com os cadastros reais da organização.
 */
import type { Tx } from '@nutra/database';
import {
  agentInput, credentialInput, defaultFlowSettings, departmentInput, emptyGraph, FLOW_EXPORT_FORMAT, flowCreateInput, flowDraftInput, flowExport, flowGraph,
  flowMetaInput, flowPublishInput, flowRestoreInput, flowSettings, flowTemplate, knowledgeInput, nextScheduleRun, orgFlowSettingsInput, parseGraph, readConfig,
  triggersOf, validateFlow, type CheckCtx, type FlowExport, type FlowGraph, type FlowSettings, type FlowValidation, type OrgFlowSettings,
} from '@nutra/validation';
import { requirePermission } from './access';
import { DomainError, guard } from './errors';
import type { FlowSessionStatus } from './flow-runtime';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

export type FlowStatus = 'draft' | 'active' | 'paused' | 'archived';

export interface FlowSummary {
  id: string; name: string; description: string; tags: string[]; status: FlowStatus; version: number | null; publishedAt: Date | null; updatedAt: Date;
  triggers: string[]; draftChanged: boolean;
  stats: { started30d: number; running: number; completed30d: number; failed30d: number; transferred30d: number; lastRunAt: Date | null };
}
export interface FlowDetail extends FlowSummary {
  draft: FlowGraph; draftSettings: FlowSettings; rev: number; draftSavedAt: Date | null; publishedVersionId: string | null;
}
export interface FlowVersionRow { id: string; version: number; note: string; publishedAt: Date; publishedBy: string; restoredFrom: number | null; nodes: number; current: boolean }

const STATS = `
  (select count(*) from public.flow_sessions s where s.flow_id = f.id and s.started_at > now() - interval '30 days') as started30d,
  (select count(*) from public.flow_sessions s where s.flow_id = f.id and s.status in ('active','waiting_reply','waiting_event','waiting_time','paused')) as running,
  (select count(*) from public.flow_sessions s where s.flow_id = f.id and s.status = 'completed' and s.started_at > now() - interval '30 days') as completed30d,
  (select count(*) from public.flow_sessions s where s.flow_id = f.id and s.status = 'failed' and s.started_at > now() - interval '30 days') as failed30d,
  (select count(*) from public.flow_sessions s where s.flow_id = f.id and s.status = 'transferred' and s.started_at > now() - interval '30 days') as transferred30d,
  (select max(s.started_at) from public.flow_sessions s where s.flow_id = f.id) as last_run_at,
  (select v.version from public.flow_versions v where v.id = f.published_version_id) as version,
  (select coalesce(array_agg(distinct t.kind), '{}') from public.flow_triggers t where t.flow_id = f.id) as trigger_kinds,
  (select f.draft_saved_at is not null and (f.published_at is null or f.draft_saved_at > f.published_at)) as draft_changed`;

const mapSummary = (r: Record<string, unknown>): FlowSummary => ({
  id: r.id as string, name: r.name as string, description: (r.description as string) ?? '', tags: (r.tags as string[]) ?? [], status: r.status as FlowStatus,
  version: r.version === null || r.version === undefined ? null : Number(r.version), publishedAt: (r.published_at as Date) ?? null, updatedAt: r.updated_at as Date,
  triggers: (r.trigger_kinds as string[]) ?? [], draftChanged: r.draft_changed === true,
  stats: { started30d: Number(r.started30d ?? 0), running: Number(r.running ?? 0), completed30d: Number(r.completed30d ?? 0), failed30d: Number(r.failed30d ?? 0),
    transferred30d: Number(r.transferred30d ?? 0), lastRunAt: (r.last_run_at as Date) ?? null },
});
const settingsOf = (v: unknown): FlowSettings => flowSettings.safeParse(v ?? {}).data ?? defaultFlowSettings();

export async function listFlows(tx: Tx, org: string, f: { q?: string; status?: string; tag?: string } = {}): Promise<FlowSummary[]> {
  await requirePermission(tx, org, 'automations.read');
  const where = ['f.organization_id = $1']; const args: unknown[] = [org];
  if (f.q?.trim()) { args.push(`%${f.q.trim().slice(0, 80).replace(/[%_\\]/g, '\\$&')}%`); where.push(`(f.name ilike $${args.length} or f.description ilike $${args.length})`); }
  if (f.status && ['draft', 'active', 'paused', 'archived'].includes(f.status)) { args.push(f.status); where.push(`f.status = $${args.length}`); }
  else where.push(`f.status <> 'archived'`);
  if (f.tag?.trim()) { args.push(f.tag.trim().slice(0, 30)); where.push(`$${args.length} = any(f.tags)`); }
  const { rows } = await tx.query(`select f.id, f.name, f.description, f.tags, f.status, f.published_at, f.updated_at, ${STATS} from public.flows f
    where ${where.join(' and ')} order by f.status = 'active' desc, f.updated_at desc limit 500`, args);
  return rows.map(mapSummary);
}

export async function getFlow(tx: Tx, org: string, id: string): Promise<FlowDetail | null> {
  await requirePermission(tx, org, 'automations.read');
  if (!isUuid(id)) return null;
  const { rows } = await tx.query(`select f.*, ${STATS} from public.flows f where f.organization_id = $1 and f.id = $2`, [org, id]);
  const r = rows[0];
  if (!r) return null;
  return { ...mapSummary(r), draft: parseGraph(r.draft), draftSettings: settingsOf(r.draft_settings), rev: Number(r.draft_rev), draftSavedAt: (r.draft_saved_at as Date) ?? null,
    publishedVersionId: (r.published_version_id as string) ?? null };
}

export async function createFlow(tx: Tx, org: string, raw: unknown): Promise<string> {
  const i = flowCreateInput.parse(raw);
  await requirePermission(tx, org, 'automations.create');
  const t = i.template === 'blank' ? null : flowTemplate(i.template);
  if (i.template !== 'blank' && !t) throw new DomainError('invalid', 'Modelo não encontrado.');
  const built = t ? t.build() : { graph: emptyGraph(), settings: defaultFlowSettings() };
  const { rows } = await guard(tx.query<{ id: string }>(`insert into public.flows (organization_id, name, description, draft, draft_settings, draft_saved_at, draft_saved_by)
    values ($1, $2, $3, $4, $5, now(), auth.uid()) returning id`, [org, i.name, i.description || t?.description || '', JSON.stringify(built.graph), JSON.stringify(built.settings)]));
  return rows[0]!.id;
}

export async function duplicateFlow(tx: Tx, org: string, id: string): Promise<string> {
  await requirePermission(tx, org, 'automations.create');
  const f = await getFlow(tx, org, id);
  if (!f) throw new DomainError('not_found', 'Fluxo não encontrado.');
  const { rows } = await guard(tx.query<{ id: string }>(`insert into public.flows (organization_id, name, description, tags, draft, draft_settings, draft_saved_at, draft_saved_by)
    values ($1, $2, $3, $4, $5, $6, now(), auth.uid()) returning id`,
    [org, `${f.name} (cópia)`.slice(0, 120), f.description, f.tags, JSON.stringify(f.draft), JSON.stringify(f.draftSettings)]));
  return rows[0]!.id;
}

export async function updateFlowMeta(tx: Tx, org: string, raw: unknown): Promise<void> {
  const i = flowMetaInput.parse(raw);
  await requirePermission(tx, org, 'automations.edit');
  const r = await guard(tx.query('update public.flows set name = $3, description = $4, tags = $5 where organization_id = $1 and id = $2',
    [org, i.flowId, i.name, i.description, [...new Set(i.tags)]]));
  if (!r.rowCount) throw new DomainError('not_found', 'Fluxo não encontrado.');
}

/** Salva o rascunho (salvamento automático). `rev` evita que duas abas apaguem o trabalho uma da outra. */
export async function saveFlowDraft(tx: Tx, org: string, raw: unknown): Promise<{ rev: number; savedAt: Date }> {
  const i = flowDraftInput.parse(raw);
  await requirePermission(tx, org, 'automations.edit');
  const { rows } = await guard(tx.query<{ draft_rev: number; draft_saved_at: Date }>(`update public.flows
      set draft = $4, draft_settings = $5, draft_rev = draft_rev + 1, draft_saved_at = now(), draft_saved_by = auth.uid()
    where organization_id = $1 and id = $2 and draft_rev = $3 and status <> 'archived' returning draft_rev, draft_saved_at`,
    [org, i.flowId, i.rev, JSON.stringify(i.graph), JSON.stringify(i.settings)]));
  if (!rows[0]) {
    const cur = await tx.query('select status from public.flows where organization_id = $1 and id = $2', [org, i.flowId]);
    if (!cur.rows[0]) throw new DomainError('not_found', 'Fluxo não encontrado.');
    if (cur.rows[0].status === 'archived') throw new DomainError('invalid', 'Fluxo arquivado: restaure antes de editar.');
    throw new DomainError('conflict', 'O rascunho foi alterado em outra aba ou por outra pessoa. Recarregue para ver a versão mais nova.');
  }
  return { rev: Number(rows[0].draft_rev), savedAt: rows[0].draft_saved_at };
}

/** Cadastros reais da organização usados na validação (agentes, credenciais, setores, pessoas, etapas, arquivos, fluxos). */
export async function flowCheckCtx(tx: Tx, org: string, flowId?: string): Promise<CheckCtx> {
  const ids = async (sql: string) => new Set((await tx.query<{ id: string }>(sql, [org])).rows.map((r) => String(r.id)));
  const [agents, credentials, webhooks, media, departments, users, stages] = await Promise.all([
    ids('select id from public.ai_agents where organization_id = $1 and enabled'),
    ids('select id from public.flow_credentials where organization_id = $1'),
    ids('select id from public.flow_webhooks where organization_id = $1 and enabled'),
    ids('select id from public.funnel_media where organization_id = $1'),
    ids('select id from public.service_departments where organization_id = $1'),
    ids(`select user_id as id from public.memberships where organization_id = $1 and status = 'active'`),
    ids('select id from public.pipeline_stages where organization_id = $1'),
  ]);
  const fl = await tx.query<{ id: string; published: boolean }>(`select id, published_version_id is not null and status = 'active' as published from public.flows where organization_id = $1`, [org]);
  return { agents, credentials, webhooks, media, departments, users, stages, flows: new Map(fl.rows.map((r) => [r.id, { published: r.published }])), flowId };
}

export async function validateFlowDraft(tx: Tx, org: string, flowId: string): Promise<FlowValidation> {
  const f = await getFlow(tx, org, flowId);
  if (!f) throw new DomainError('not_found', 'Fluxo não encontrado.');
  return validateFlow(f.draft, f.draftSettings, await flowCheckCtx(tx, org, flowId));
}

/** Gatilhos da versão: o que o motor procura ao receber eventos (agendamentos já com a próxima execução). */
export function triggerRows(graph: FlowGraph, settings: FlowSettings, nowMs = Date.now()) {
  return triggersOf(graph).map((n) => {
    const c = readConfig(n.type, n.config);
    const config = (c.ok ? c.config : n.config) as Record<string, unknown>;
    let nextRunAt: string | null = null;
    if (n.type === 'trigger.schedule') {
      const tz = (config.timezone as string) || settings.timezone;
      nextRunAt = new Date(nextScheduleRun({ every: config.every as 'day', time: String(config.time ?? '09:00'), weekday: Number(config.weekday ?? 1), timezone: tz }, nowMs)).toISOString();
    }
    return { nodeId: n.id, kind: n.type, config, nextRunAt };
  });
}

async function publishGraph(tx: Tx, org: string, flowId: string, rev: number, graph: FlowGraph, settings: FlowSettings, note: string, restoredFrom: string | null)
  : Promise<{ ok: true; versionId: string } | { ok: false; validation: FlowValidation }> {
  const validation = validateFlow(graph, settings, await flowCheckCtx(tx, org, flowId));
  if (!validation.ok) return { ok: false, validation };
  const { rows } = await guard(tx.query<{ id: string }>('select public.flow_publish($1,$2,$3,$4,$5,$6,$7,$8) as id',
    [org, flowId, rev, JSON.stringify(graph), JSON.stringify(settings), JSON.stringify(triggerRows(graph, settings)), note, restoredFrom]));
  return { ok: true, versionId: rows[0]!.id };
}

/** Publica o rascunho como nova versão imutável. Execuções em andamento continuam na versão em que começaram. */
export async function publishFlow(tx: Tx, org: string, raw: unknown) {
  const i = flowPublishInput.parse(raw);
  await requirePermission(tx, org, 'automations.publish');
  const f = await getFlow(tx, org, i.flowId);
  if (!f) throw new DomainError('not_found', 'Fluxo não encontrado.');
  if (f.rev !== i.rev) throw new DomainError('conflict', 'O rascunho mudou em outra aba: recarregue antes de publicar.');
  return publishGraph(tx, org, f.id, f.rev, f.draft, f.draftSettings, i.note, null);
}

/** Restaurar = publicar de novo o conteúdo de uma versão antiga (vira a versão mais nova e o rascunho). */
export async function restoreFlowVersion(tx: Tx, org: string, raw: unknown) {
  const i = flowRestoreInput.parse(raw);
  await requirePermission(tx, org, 'automations.publish');
  const { rows } = await tx.query('select version, graph, settings from public.flow_versions where organization_id = $1 and flow_id = $2 and id = $3', [org, i.flowId, i.versionId]);
  if (!rows[0]) throw new DomainError('not_found', 'Versão não encontrada.');
  return publishGraph(tx, org, i.flowId, 0, parseGraph(rows[0].graph), settingsOf(rows[0].settings), `Restaurada da versão ${rows[0].version}`, i.versionId);
}

export async function listFlowVersions(tx: Tx, org: string, flowId: string): Promise<FlowVersionRow[]> {
  await requirePermission(tx, org, 'automations.read');
  if (!isUuid(flowId)) return [];
  const { rows } = await tx.query(`select v.id, v.version, v.note, v.published_at, coalesce(p.full_name, '') as by, r.version as restored_version,
      jsonb_array_length(coalesce(v.graph->'nodes', '[]')) as nodes, f.published_version_id = v.id as current
    from public.flow_versions v join public.flows f on f.id = v.flow_id left join public.profiles p on p.id = v.published_by
    left join public.flow_versions r on r.id = v.restored_from
    where v.organization_id = $1 and v.flow_id = $2 order by v.version desc limit 200`, [org, flowId]);
  return rows.map((r) => ({ id: r.id, version: Number(r.version), note: r.note, publishedAt: r.published_at, publishedBy: r.by, restoredFrom: r.restored_version === null ? null : Number(r.restored_version),
    nodes: Number(r.nodes), current: r.current === true }));
}

export async function getFlowVersion(tx: Tx, org: string, versionId: string): Promise<{ version: number; graph: FlowGraph; settings: FlowSettings } | null> {
  await requirePermission(tx, org, 'automations.read');
  if (!isUuid(versionId)) return null;
  const { rows } = await tx.query('select version, graph, settings from public.flow_versions where organization_id = $1 and id = $2', [org, versionId]);
  return rows[0] ? { version: Number(rows[0].version), graph: parseGraph(rows[0].graph), settings: settingsOf(rows[0].settings) } : null;
}

/** Ativar, pausar (segura as execuções), arquivar ou tirar do arquivo. */
export async function setFlowStatus(tx: Tx, org: string, flowId: string, status: FlowStatus): Promise<void> {
  await requirePermission(tx, org, status === 'archived' || status === 'draft' ? 'automations.edit' : 'automations.pause');
  if (!isUuid(flowId)) throw new DomainError('not_found', 'Fluxo não encontrado.');
  await guard(tx.query('select public.flow_set_status($1,$2,$3)', [org, flowId, status]));
}

/** Exportação: desenho e configurações, sem credenciais nem webhooks (são da organização de origem). */
const SENSITIVE_KEYS = new Set(['credentialId', 'webhookId']);
export async function exportFlow(tx: Tx, org: string, flowId: string): Promise<FlowExport> {
  const f = await getFlow(tx, org, flowId);
  if (!f) throw new DomainError('not_found', 'Fluxo não encontrado.');
  const graph: FlowGraph = { nodes: f.draft.nodes.map((n) => ({ ...n, config: Object.fromEntries(Object.entries(n.config).map(([k, v]) => [k, SENSITIVE_KEYS.has(k) ? null : v])) })), edges: f.draft.edges };
  return { format: FLOW_EXPORT_FORMAT, name: f.name, description: f.description, graph, settings: f.draftSettings };
}

export async function importFlow(tx: Tx, org: string, raw: unknown): Promise<string> {
  await requirePermission(tx, org, 'automations.create');
  const p = flowExport.safeParse(raw);
  if (!p.success) throw new DomainError('invalid', 'Arquivo inválido: exporte o fluxo pelo Nutra (formato nutra.flow.v1).');
  const g = flowGraph.parse(p.data.graph);
  const { rows } = await guard(tx.query<{ id: string }>(`insert into public.flows (organization_id, name, description, draft, draft_settings, draft_saved_at, draft_saved_by)
    values ($1, $2, $3, $4, $5, now(), auth.uid()) returning id`, [org, `${p.data.name} (importado)`.slice(0, 120), p.data.description, JSON.stringify(g), JSON.stringify(p.data.settings)]));
  return rows[0]!.id;
}

/** Fluxos publicados (para subfluxo e para "colocar no fluxo" na conversa). */
export async function listPublishedFlows(tx: Tx, org: string, opts: { manualOnly?: boolean } = {}): Promise<{ id: string; name: string }[]> {
  await requirePermission(tx, org, 'automations.read');
  const { rows } = await tx.query(`select f.id, f.name from public.flows f where f.organization_id = $1 and f.status = 'active'
    ${opts.manualOnly ? `and exists (select 1 from public.flow_triggers t where t.flow_id = f.id and t.kind = 'trigger.manual')` : ''} order by f.name`, [org]);
  return rows.map((r) => ({ id: r.id, name: r.name }));
}

/** A equipe coloca o contato da conversa num fluxo com "Início manual". */
export async function startFlowManual(tx: Tx, org: string, flowId: string, conversationId: string): Promise<string> {
  await requirePermission(tx, org, 'conversations.reply');
  if (!isUuid(flowId) || !isUuid(conversationId)) throw new DomainError('invalid', 'Dados inválidos.');
  const { rows } = await guard(tx.query<{ id: string }>('select public.flow_start_manual($1,$2,$3) as id', [org, flowId, conversationId]));
  return rows[0]!.id;
}

// ---------------------------------------------------------------------
// Execuções, histórico, erros e painel
// ---------------------------------------------------------------------
export interface FlowSessionRow {
  id: string; flowId: string; flowName: string; version: number; status: FlowSessionStatus; node: string | null; nodeLabel: string;
  contact: string; conversationId: string | null; triggerKind: string; detail: string | null; error: string | null;
  startedAt: Date; updatedAt: Date; finishedAt: Date | null; wakeAt: Date | null; depth: number;
}
export interface FlowStepRow { id: number; nodeId: string; nodeType: string; status: string; port: string | null; input: unknown; output: unknown; error: string | null; durationMs: number; tokensIn: number; tokensOut: number; costMicros: number; at: Date }
export interface FlowSessionDetail extends FlowSessionRow { vars: Record<string, unknown>; steps: FlowStepRow[]; graph: FlowGraph; effects: { key: string; kind: string; status: string; at: Date }[]; parentSessionId: string | null }

const SESSION_COLS = `s.id, s.flow_id, f.name as flow_name, v.version, s.status, s.node, s.trigger_kind, s.detail, s.error, s.started_at, s.updated_at, s.finished_at, s.wake_at, s.depth,
  s.conversation_id, coalesce(nullif(c.contact_name, ''), c.contact_wa_id, cu.name, s.contact_wa_id, '') as contact,
  (select n->>'label' from jsonb_array_elements(v.graph->'nodes') n where n->>'id' = s.node limit 1) as node_label,
  (select n->>'type' from jsonb_array_elements(v.graph->'nodes') n where n->>'id' = s.node limit 1) as node_type`;
const SESSION_FROM = `from public.flow_sessions s join public.flows f on f.id = s.flow_id join public.flow_versions v on v.id = s.version_id
  left join public.conversations c on c.id = s.conversation_id left join public.customers cu on cu.id = s.customer_id`;
const mapSession = (r: Record<string, unknown>): FlowSessionRow => ({
  id: r.id as string, flowId: r.flow_id as string, flowName: r.flow_name as string, version: Number(r.version), status: r.status as FlowSessionStatus, node: (r.node as string) ?? null,
  nodeLabel: (r.node_label as string) || (r.node_type as string) || '', contact: (r.contact as string) || '—', conversationId: (r.conversation_id as string) ?? null,
  triggerKind: r.trigger_kind as string, detail: (r.detail as string) ?? null, error: (r.error as string) ?? null, startedAt: r.started_at as Date, updatedAt: r.updated_at as Date,
  finishedAt: (r.finished_at as Date) ?? null, wakeAt: (r.wake_at as Date) ?? null, depth: Number(r.depth ?? 0),
});

export interface SessionFilter { flowId?: string; status?: string; from?: Date; to?: Date; q?: string; versionId?: string; limit?: number }
export async function listFlowSessions(tx: Tx, org: string, f: SessionFilter = {}): Promise<FlowSessionRow[]> {
  await requirePermission(tx, org, 'automations.read');
  const where = ['s.organization_id = $1']; const args: unknown[] = [org];
  if (isUuid(f.flowId)) { args.push(f.flowId); where.push(`s.flow_id = $${args.length}`); }
  if (isUuid(f.versionId)) { args.push(f.versionId); where.push(`s.version_id = $${args.length}`); }
  if (f.status === 'running') where.push(`s.status in ('active','waiting_reply','waiting_event','waiting_time')`);
  else if (f.status && ['active', 'waiting_reply', 'waiting_event', 'waiting_time', 'paused', 'transferred', 'completed', 'cancelled', 'failed'].includes(f.status)) { args.push(f.status); where.push(`s.status = $${args.length}`); }
  if (f.from) { args.push(f.from); where.push(`s.started_at >= $${args.length}`); }
  if (f.to) { args.push(f.to); where.push(`s.started_at < $${args.length}`); }
  if (f.q?.trim()) { args.push(`%${f.q.trim().slice(0, 60).replace(/[%_\\]/g, '\\$&')}%`); where.push(`(c.contact_name ilike $${args.length} or c.contact_wa_id ilike $${args.length} or s.contact_wa_id ilike $${args.length})`); }
  args.push(Math.min(Math.max(f.limit ?? 100, 1), 500));
  const { rows } = await tx.query(`select ${SESSION_COLS} ${SESSION_FROM} where ${where.join(' and ')} order by s.started_at desc limit $${args.length}`, args);
  return rows.map(mapSession);
}

export async function getFlowSession(tx: Tx, org: string, id: string): Promise<FlowSessionDetail | null> {
  await requirePermission(tx, org, 'automations.read');
  if (!isUuid(id)) return null;
  const { rows } = await tx.query(`select ${SESSION_COLS}, s.vars, s.parent_session_id, v.graph ${SESSION_FROM} where s.organization_id = $1 and s.id = $2`, [org, id]);
  const r = rows[0];
  if (!r) return null;
  // passos e efeitos detalhados só para quem pode ver os registros
  let steps: FlowStepRow[] = []; let effects: FlowSessionDetail['effects'] = [];
  const canLogs = (await tx.query<{ ok: boolean }>(`select private.has_permission($1, 'automations.logs') as ok`, [org]).catch(() => ({ rows: [{ ok: false }] }))).rows[0]?.ok === true;
  if (canLogs) {
    const st = await tx.query(`select id, node_id, node_type, status, port, input, output, error, duration_ms, tokens_in, tokens_out, cost_micros, created_at
      from public.flow_steps where organization_id = $1 and session_id = $2 order by id limit 1000`, [org, id]);
    steps = st.rows.map((x) => ({ id: Number(x.id), nodeId: x.node_id, nodeType: x.node_type, status: x.status, port: x.port, input: x.input, output: x.output, error: x.error,
      durationMs: Number(x.duration_ms), tokensIn: Number(x.tokens_in), tokensOut: Number(x.tokens_out), costMicros: Number(x.cost_micros), at: x.created_at }));
    const ef = await tx.query<{ effect_key: string; kind: string; status: string; updated_at: Date }>('select effect_key, kind, status, updated_at from public.flow_session_effects($1, $2)', [org, id]).catch(() => ({ rows: [] }));
    effects = ef.rows.map((x) => ({ key: x.effect_key, kind: x.kind, status: x.status, at: x.updated_at }));
  }
  return { ...mapSession(r), vars: (r.vars as Record<string, unknown>) ?? {}, steps, graph: parseGraph(r.graph), effects, parentSessionId: (r.parent_session_id as string) ?? null };
}

export async function controlFlowSession(tx: Tx, org: string, sessionId: string, action: 'cancel' | 'pause' | 'resume' | 'retry'): Promise<void> {
  await requirePermission(tx, org, 'automations.pause');
  if (!isUuid(sessionId) || !['cancel', 'pause', 'resume', 'retry'].includes(action)) throw new DomainError('invalid', 'Ação inválida.');
  await guard(tx.query('select public.flow_session_control($1,$2,$3)', [org, sessionId, action]));
}

export interface FlowErrorRow { stepId: number; sessionId: string; flowId: string; flowName: string; nodeId: string; nodeType: string; status: string; error: string; at: Date; contact: string }
export async function listFlowErrors(tx: Tx, org: string, f: { flowId?: string; from?: Date; to?: Date; limit?: number } = {}): Promise<FlowErrorRow[]> {
  await requirePermission(tx, org, 'automations.logs');
  const where = [`t.organization_id = $1`, `t.status in ('error', 'retry')`]; const args: unknown[] = [org];
  if (isUuid(f.flowId)) { args.push(f.flowId); where.push(`s.flow_id = $${args.length}`); }
  if (f.from) { args.push(f.from); where.push(`t.created_at >= $${args.length}`); }
  if (f.to) { args.push(f.to); where.push(`t.created_at < $${args.length}`); }
  args.push(Math.min(Math.max(f.limit ?? 200, 1), 1000));
  const { rows } = await tx.query(`select t.id, t.session_id, s.flow_id, fl.name as flow_name, t.node_id, t.node_type, t.status, coalesce(t.error, '') as error, t.created_at,
      coalesce(nullif(c.contact_name, ''), c.contact_wa_id, s.contact_wa_id, '') as contact
    from public.flow_steps t join public.flow_sessions s on s.id = t.session_id join public.flows fl on fl.id = s.flow_id left join public.conversations c on c.id = s.conversation_id
    where ${where.join(' and ')} order by t.created_at desc limit $${args.length}`, args);
  return rows.map((r) => ({ stepId: Number(r.id), sessionId: r.session_id, flowId: r.flow_id, flowName: r.flow_name, nodeId: r.node_id, nodeType: r.node_type, status: r.status,
    error: r.error, at: r.created_at, contact: r.contact || '—' }));
}

export interface FlowDashboard {
  total: number; running: number; paused: number; completed: number; failed: number; cancelled: number; transferred: number; avgSeconds: number;
  messages: number; aiCalls: number; tokensIn: number; tokensOut: number; costMicros: number;
  byFlow: { flowId: string; name: string; total: number; completed: number; failed: number; transferred: number; avgSeconds: number }[];
  byNode: { flowId: string; nodeId: string; type: string; runs: number; errors: number; avgMs: number; ports: Record<string, number> | null }[];
  abandon: { flowId: string; nodeId: string; count: number }[];
}
export async function flowDashboard(tx: Tx, org: string, f: { from: Date; to: Date; flowId?: string; versionId?: string; status?: string }): Promise<FlowDashboard> {
  await requirePermission(tx, org, 'automations.read');
  const { rows } = await guard(tx.query<{ d: FlowDashboard }>('select public.flow_dashboard($1,$2,$3,$4,$5,$6) as d',
    [org, f.from, f.to, isUuid(f.flowId) ? f.flowId : null, isUuid(f.versionId) ? f.versionId : null, f.status && /^[a-z_]{3,20}$/.test(f.status) ? f.status : null]));
  const d = rows[0]!.d;
  const n = (k: keyof FlowDashboard) => Number((d as unknown as Record<string, unknown>)[k] ?? 0);
  return { ...d, total: n('total'), running: n('running'), paused: n('paused'), completed: n('completed'), failed: n('failed'), cancelled: n('cancelled'), transferred: n('transferred'),
    avgSeconds: n('avgSeconds'), messages: n('messages'), aiCalls: n('aiCalls'), tokensIn: n('tokensIn'), tokensOut: n('tokensOut'), costMicros: n('costMicros'),
    byFlow: d.byFlow ?? [], byNode: d.byNode ?? [], abandon: d.abandon ?? [] };
}

// ---------------------------------------------------------------------
// Credenciais (segredo no Vault), webhooks de entrada
// ---------------------------------------------------------------------
export interface FlowCredential { id: string; name: string; kind: string; headerName: string; allowedHosts: string[]; hint: string; createdAt: Date; usedBy: number }
export async function listFlowCredentials(tx: Tx, org: string): Promise<FlowCredential[]> {
  await requirePermission(tx, org, 'automations.read');
  const { rows } = await tx.query(`select c.id, c.name, c.kind, c.header_name, c.allowed_hosts, c.hint, c.created_at,
      (select count(*) from public.flows f where f.organization_id = c.organization_id and f.status <> 'archived' and f.draft::text like '%' || c.id::text || '%') as used_by
    from public.flow_credentials c where c.organization_id = $1 order by c.name`, [org]);
  return rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, headerName: r.header_name, allowedHosts: r.allowed_hosts ?? [], hint: r.hint, createdAt: r.created_at, usedBy: Number(r.used_by) }));
}
export async function saveFlowCredential(tx: Tx, org: string, raw: unknown): Promise<string> {
  const i = credentialInput.parse(raw);
  await requirePermission(tx, org, 'automations.integrations');
  if (i.kind === 'header' && !i.headerName) throw new DomainError('invalid', 'Informe o nome do cabeçalho.');
  if (i.kind === 'basic' && !i.secret.includes(':')) throw new DomainError('invalid', 'Use o formato usuario:senha.');
  const { rows } = await guard(tx.query<{ id: string }>('select public.flow_credential_save($1,$2,$3,$4,$5,$6) as id', [org, i.name, i.kind, i.headerName, i.allowedHosts, i.secret]));
  return rows[0]!.id;
}
export async function deleteFlowCredential(tx: Tx, org: string, id: string): Promise<void> {
  await requirePermission(tx, org, 'automations.integrations');
  if (!isUuid(id)) throw new DomainError('not_found', 'Credencial não encontrada.');
  await guard(tx.query('select public.flow_credential_delete($1,$2)', [org, id]));
}

export interface FlowWebhook { id: string; name: string; token: string; credentialId: string; credentialName: string; enabled: boolean; lastReceivedAt: Date | null; lastPayload: unknown }
export async function listFlowWebhooks(tx: Tx, org: string): Promise<FlowWebhook[]> {
  await requirePermission(tx, org, 'automations.read');
  const { rows } = await tx.query(`select w.id, w.name, w.token, w.credential_id, c.name as cred, w.enabled, w.last_received_at, w.last_payload
    from public.flow_webhooks w join public.flow_credentials c on c.id = w.credential_id where w.organization_id = $1 order by w.created_at`, [org]);
  return rows.map((r) => ({ id: r.id, name: r.name, token: r.token, credentialId: r.credential_id, credentialName: r.cred, enabled: r.enabled, lastReceivedAt: r.last_received_at ?? null, lastPayload: r.last_payload ?? null }));
}
export async function createFlowWebhook(tx: Tx, org: string, name: string, credentialId: string): Promise<string> {
  await requirePermission(tx, org, 'automations.integrations');
  const n = name.trim();
  if (n.length < 2 || n.length > 80) throw new DomainError('invalid', 'Dê um nome de 2 a 80 letras.');
  if (!isUuid(credentialId)) throw new DomainError('invalid', 'Escolha o segredo de assinatura.');
  const c = await tx.query('select kind from public.flow_credentials where organization_id = $1 and id = $2', [org, credentialId]);
  if (c.rows[0]?.kind !== 'hmac') throw new DomainError('invalid', 'O webhook precisa de uma credencial do tipo "Segredo de assinatura (HMAC)".');
  const { rows } = await guard(tx.query<{ id: string }>('insert into public.flow_webhooks (organization_id, name, credential_id) values ($1,$2,$3) returning id', [org, n, credentialId]));
  return rows[0]!.id;
}
export async function setFlowWebhookEnabled(tx: Tx, org: string, id: string, enabled: boolean): Promise<void> {
  await requirePermission(tx, org, 'automations.integrations');
  await guard(tx.query('update public.flow_webhooks set enabled = $3 where organization_id = $1 and id = $2', [org, id, enabled]));
}
export async function deleteFlowWebhook(tx: Tx, org: string, id: string): Promise<void> {
  await requirePermission(tx, org, 'automations.integrations');
  await guard(tx.query('delete from public.flow_webhooks where organization_id = $1 and id = $2', [org, id]));
}

// ---------------------------------------------------------------------
// Agentes de IA e base de conhecimento
// ---------------------------------------------------------------------
export interface AiAgentRow { id: string; name: string; model: string; instructions: string; knowledgeIds: string[]; tools: string[]; maxTokens: number; timeoutSeconds: number;
  onError: 'transfer' | 'error_port'; handoffKeywords: string[]; enabled: boolean; updatedAt: Date }
export async function listAiAgents(tx: Tx, org: string): Promise<AiAgentRow[]> {
  await requirePermission(tx, org, 'automations.read');
  const { rows } = await tx.query('select * from public.ai_agents where organization_id = $1 order by name', [org]);
  return rows.map((r) => ({ id: r.id, name: r.name, model: r.model, instructions: r.instructions, knowledgeIds: r.knowledge_ids ?? [], tools: r.tools ?? [], maxTokens: Number(r.max_tokens),
    timeoutSeconds: Number(r.timeout_seconds), onError: r.on_error, handoffKeywords: r.handoff_keywords ?? [], enabled: r.enabled, updatedAt: r.updated_at }));
}
export async function saveAiAgent(tx: Tx, org: string, raw: unknown): Promise<string> {
  const i = agentInput.parse(raw);
  await requirePermission(tx, org, 'automations.integrations');
  if (i.knowledgeIds.length) {
    const { rows } = await tx.query('select id from public.ai_knowledge_docs where organization_id = $1 and id = any($2::uuid[])', [org, i.knowledgeIds]);
    if (rows.length !== new Set(i.knowledgeIds).size) throw new DomainError('invalid', 'Um dos documentos da base de conhecimento não existe mais.');
  }
  const vals = [i.name, i.model, i.instructions, i.knowledgeIds, i.tools, i.maxTokens, i.timeoutSeconds, i.onError, i.handoffKeywords, i.enabled];
  if (i.agentId) {
    const r = await guard(tx.query(`update public.ai_agents set name=$3, model=$4, instructions=$5, knowledge_ids=$6, tools=$7, max_tokens=$8, timeout_seconds=$9, on_error=$10,
      handoff_keywords=$11, enabled=$12 where organization_id = $1 and id = $2`, [org, i.agentId, ...vals]));
    if (!r.rowCount) throw new DomainError('not_found', 'Agente não encontrado.');
    return i.agentId;
  }
  const { rows } = await guard(tx.query<{ id: string }>(`insert into public.ai_agents (organization_id, name, model, instructions, knowledge_ids, tools, max_tokens, timeout_seconds, on_error,
    handoff_keywords, enabled) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`, [org, ...vals]));
  return rows[0]!.id;
}
export async function deleteAiAgent(tx: Tx, org: string, id: string): Promise<void> {
  await requirePermission(tx, org, 'automations.integrations');
  await guard(tx.query('delete from public.ai_agents where organization_id = $1 and id = $2', [org, id]));
}

export interface KnowledgeDoc { id: string; title: string; content: string; updatedAt: Date }
export async function listKnowledgeDocs(tx: Tx, org: string): Promise<KnowledgeDoc[]> {
  await requirePermission(tx, org, 'automations.read');
  const { rows } = await tx.query('select id, title, content, updated_at from public.ai_knowledge_docs where organization_id = $1 order by title', [org]);
  return rows.map((r) => ({ id: r.id, title: r.title, content: r.content, updatedAt: r.updated_at }));
}
export async function saveKnowledgeDoc(tx: Tx, org: string, raw: unknown): Promise<string> {
  const i = knowledgeInput.parse(raw);
  await requirePermission(tx, org, 'automations.integrations');
  if (i.docId) {
    const r = await guard(tx.query('update public.ai_knowledge_docs set title = $3, content = $4 where organization_id = $1 and id = $2', [org, i.docId, i.title, i.content]));
    if (!r.rowCount) throw new DomainError('not_found', 'Documento não encontrado.');
    return i.docId;
  }
  const { rows } = await guard(tx.query<{ id: string }>('insert into public.ai_knowledge_docs (organization_id, title, content) values ($1,$2,$3) returning id', [org, i.title, i.content]));
  return rows[0]!.id;
}
export async function deleteKnowledgeDoc(tx: Tx, org: string, id: string): Promise<void> {
  await requirePermission(tx, org, 'automations.integrations');
  await guard(tx.query(`update public.ai_agents set knowledge_ids = array_remove(knowledge_ids, $2::uuid) where organization_id = $1`, [org, id]));
  await guard(tx.query('delete from public.ai_knowledge_docs where organization_id = $1 and id = $2', [org, id]));
}

// ---------------------------------------------------------------------
// Setores de atendimento (distribuição), opt-out e limites da organização
// ---------------------------------------------------------------------
export interface ServiceDepartment { id: string; name: string; mode: string; members: { userId: string; name: string; weight: number }[] }
export async function listDepartments(tx: Tx, org: string): Promise<ServiceDepartment[]> {
  await requirePermission(tx, org, 'automations.read');
  const { rows } = await tx.query(`select d.id, d.name, d.mode, coalesce(jsonb_agg(jsonb_build_object('userId', m.user_id, 'name', coalesce(p.full_name, ''), 'weight', m.weight)
      order by p.full_name) filter (where m.user_id is not null), '[]') as members
    from public.service_departments d left join public.service_department_members m on m.department_id = d.id left join public.profiles p on p.id = m.user_id
    where d.organization_id = $1 group by d.id order by d.name`, [org]);
  return rows.map((r) => ({ id: r.id, name: r.name, mode: r.mode, members: r.members }));
}
export async function saveDepartment(tx: Tx, org: string, raw: unknown): Promise<string> {
  const i = departmentInput.parse(raw);
  await requirePermission(tx, org, 'conversations.assign');
  const users = [...new Set(i.members.map((m) => m.userId))];
  if (users.length) {
    const { rows } = await tx.query(`select user_id from public.memberships where organization_id = $1 and status = 'active' and user_id = any($2::uuid[])`, [org, users]);
    if (rows.length !== users.length) throw new DomainError('invalid', 'Uma das pessoas não faz parte da equipe.');
  }
  let id = i.departmentId;
  if (id) {
    const r = await guard(tx.query('update public.service_departments set name = $3, mode = $4 where organization_id = $1 and id = $2', [org, id, i.name, i.mode]));
    if (!r.rowCount) throw new DomainError('not_found', 'Setor não encontrado.');
    await tx.query('delete from public.service_department_members where organization_id = $1 and department_id = $2', [org, id]);
  } else {
    const { rows } = await guard(tx.query<{ id: string }>('insert into public.service_departments (organization_id, name, mode) values ($1,$2,$3) returning id', [org, i.name, i.mode]));
    id = rows[0]!.id;
  }
  for (const m of i.members.filter((x, k, a) => a.findIndex((y) => y.userId === x.userId) === k)) {
    await guard(tx.query('insert into public.service_department_members (organization_id, department_id, user_id, weight) values ($1,$2,$3,$4)', [org, id, m.userId, m.weight]));
  }
  return id!;
}
export async function deleteDepartment(tx: Tx, org: string, id: string): Promise<void> {
  await requirePermission(tx, org, 'conversations.assign');
  await guard(tx.query('delete from public.service_departments where organization_id = $1 and id = $2', [org, id]));
}

export interface FlowSuppression { waId: string; reason: string; source: 'contact' | 'team'; createdAt: Date }
export async function listFlowSuppressions(tx: Tx, org: string, q = ''): Promise<FlowSuppression[]> {
  await requirePermission(tx, org, 'automations.read');
  const digits = q.replace(/\D/g, '').slice(0, 20);
  const { rows } = await tx.query(`select wa_id, reason, source, created_at from public.flow_suppressions where organization_id = $1 ${digits ? `and wa_id like '%' || $2 || '%'` : ''}
    order by created_at desc limit 500`, digits ? [org, digits] : [org]);
  return rows.map((r) => ({ waId: r.wa_id, reason: r.reason, source: r.source, createdAt: r.created_at }));
}
export async function addFlowSuppression(tx: Tx, org: string, waId: string, reason: string): Promise<void> {
  await requirePermission(tx, org, 'automations.edit');
  const w = waId.replace(/\D/g, '');
  if (!/^[0-9]{8,20}$/.test(w)) throw new DomainError('invalid', 'Número inválido (use DDI + DDD + número).');
  await guard(tx.query(`insert into public.flow_suppressions (organization_id, wa_id, reason, source) values ($1,$2,$3,'team') on conflict do nothing`, [org, w, reason.slice(0, 200)]));
}
export async function removeFlowSuppression(tx: Tx, org: string, waId: string): Promise<void> {
  await requirePermission(tx, org, 'automations.edit');
  await guard(tx.query('delete from public.flow_suppressions where organization_id = $1 and wa_id = $2', [org, waId.replace(/\D/g, '')]));
}

export async function getFlowOrgSettings(tx: Tx, org: string): Promise<OrgFlowSettings> {
  await requirePermission(tx, org, 'automations.read');
  const { rows } = await tx.query('select * from public.flow_org_settings where organization_id = $1', [org]);
  const r = rows[0];
  return orgFlowSettingsInput.parse(r ? { optOutWords: r.opt_out_words, maxPerContactPerDay: r.max_per_contact_per_day, quietStart: r.quiet_start, quietEnd: r.quiet_end } : {});
}
export async function saveFlowOrgSettings(tx: Tx, org: string, raw: unknown): Promise<void> {
  const i = orgFlowSettingsInput.parse(raw);
  await requirePermission(tx, org, 'automations.publish');
  if ((i.quietStart === null) !== (i.quietEnd === null)) throw new DomainError('invalid', 'Informe o início e o fim do horário de silêncio (ou deixe os dois vazios).');
  await guard(tx.query(`insert into public.flow_org_settings (organization_id, opt_out_words, max_per_contact_per_day, quiet_start, quiet_end) values ($1,$2,$3,$4,$5)
    on conflict (organization_id) do update set opt_out_words = excluded.opt_out_words, max_per_contact_per_day = excluded.max_per_contact_per_day,
      quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end`, [org, i.optOutWords, i.maxPerContactPerDay, i.quietStart, i.quietEnd]));
}

/** Opções para os campos do editor (setores, pessoas, etapas, arquivos, agentes, credenciais, webhooks, fluxos). Modelos do WhatsApp vêm da API (app web). */
export interface FlowEditorOptions {
  departments: { id: string; name: string }[]; users: { id: string; name: string }[]; stages: { id: string; name: string; pipeline: string }[];
  media: { id: string; name: string; kind: string }[]; agents: { id: string; name: string }[]; credentials: { id: string; name: string; kind: string }[];
  webhooks: { id: string; name: string }[]; flows: { id: string; name: string }[]; tags: string[]; products: { id: string; name: string; kind: 'product' | 'kit' }[];
}
export async function flowEditorOptions(tx: Tx, org: string): Promise<FlowEditorOptions> {
  await requirePermission(tx, org, 'automations.read');
  const q = async <T>(sql: string) => (await tx.query(sql, [org]).catch(() => ({ rows: [] as Record<string, unknown>[] }))).rows as T[];
  const [departments, users, stages, media, agents, credentials, webhooks, flows, tags, products] = await Promise.all([
    q<{ id: string; name: string }>('select id, name from public.service_departments where organization_id = $1 order by name'),
    q<{ id: string; name: string }>(`select m.user_id as id, coalesce(p.full_name, '') as name from public.memberships m join public.profiles p on p.id = m.user_id where m.organization_id = $1 and m.status = 'active' order by p.full_name`),
    q<{ id: string; name: string; pipeline: string }>('select s.id, s.name, p.name as pipeline from public.pipeline_stages s join public.pipelines p on p.id = s.pipeline_id where s.organization_id = $1 order by p.name, s.position'),
    q<{ id: string; name: string; kind: string }>('select id, file_name as name, kind from public.funnel_media where organization_id = $1 order by created_at desc limit 300'),
    q<{ id: string; name: string }>('select id, name from public.ai_agents where organization_id = $1 and enabled order by name'),
    q<{ id: string; name: string; kind: string }>('select id, name, kind from public.flow_credentials where organization_id = $1 order by name'),
    q<{ id: string; name: string }>('select id, name from public.flow_webhooks where organization_id = $1 and enabled order by name'),
    q<{ id: string; name: string }>(`select id, name from public.flows where organization_id = $1 and status = 'active' order by name`),
    q<{ tag: string }>(`select distinct unnest(tags) as tag from public.customers where organization_id = $1 order by 1 limit 300`),
    q<{ id: string; name: string; kind: 'product' | 'kit' }>(`select id, name, 'product' as kind from public.products where organization_id = $1 and active
      union all select id, name, 'kit' from public.kits where organization_id = $1 and active order by 2 limit 500`),
  ]);
  return { departments, users, stages, media, agents, credentials, webhooks, flows, tags: tags.map((t) => (t as unknown as { tag: string }).tag), products };
}
