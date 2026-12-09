/**
 * Acesso ao banco do motor de fluxos (somente serviço, exceto as ações "como quem publicou").
 * O motor (packages/automation-engine/src/flows) usa estas funções; a tela nunca chama nada daqui.
 */
import type { Tx } from '@nutra/database';
import { formatBRL } from '@nutra/shared';
import {
  flowSettings, isTrigger, nextScheduleRun, norm, orgFlowSettingsInput, readConfig, type FlowGraph, type FlowSettings, type OrgFlowSettings,
} from '@nutra/validation';
import { requirePermission } from './access';
import { DomainError, guard } from './errors';
import { createDeal, createOrder, moveDeal, transitionOrder, updateCustomer } from './commercial';
import { createTask } from './team';
import { addConversationNote, setConversationStatus } from './conversations';

export type FlowSessionStatus = 'active' | 'waiting_reply' | 'waiting_event' | 'waiting_time' | 'paused' | 'transferred' | 'completed' | 'cancelled' | 'failed';
export const FLOW_LIVE: readonly FlowSessionStatus[] = ['active', 'waiting_reply', 'waiting_event', 'waiting_time', 'paused'];

export interface ClaimedFlowSession {
  id: string; org: string; flowId: string; versionId: string; conversationId: string | null; customerId: string | null; orderId: string | null;
  waId: string | null; parentSessionId: string | null; parentNode: string | null; depth: number; status: FlowSessionStatus; node: string | null;
  wait: Record<string, unknown> | null; vars: Record<string, unknown>; outputs: Record<string, unknown>; counters: Record<string, unknown>;
  event: Record<string, unknown>; triggerKind: string; wakeAt: Date | null; attempts: number; lockToken: string; startedAt: Date;
}
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const mapSession = (r: Record<string, unknown>): ClaimedFlowSession => ({
  id: r.id as string, org: r.organization_id as string, flowId: r.flow_id as string, versionId: r.version_id as string,
  conversationId: (r.conversation_id as string) ?? null, customerId: (r.customer_id as string) ?? null, orderId: (r.order_id as string) ?? null,
  waId: (r.contact_wa_id as string) ?? null, parentSessionId: (r.parent_session_id as string) ?? null, parentNode: (r.parent_node as string) ?? null,
  depth: Number(r.depth ?? 0), status: r.status as FlowSessionStatus, node: (r.node as string) ?? null, wait: r.wait ? obj(r.wait) : null,
  vars: obj(r.vars), outputs: obj(r.outputs), counters: obj(r.counters), event: obj(r.event), triggerKind: r.trigger_kind as string,
  wakeAt: (r.wake_at as Date) ?? null, attempts: Number(r.attempts ?? 0), lockToken: (r.lock_token as string) ?? '', startedAt: r.started_at as Date,
});

// ---------------------------------------------------------------------
// Fila: pegar, ler a versão, caixa de entrada, gravar e soltar
// ---------------------------------------------------------------------
export async function flowClaim(tx: Tx, limit = 20): Promise<ClaimedFlowSession[]> {
  const { rows } = await tx.query('select * from public.flow_claim($1)', [limit]);
  return rows.map(mapSession);
}

export interface FlowVersionData { versionId: string; flowId: string; flowName: string; version: number; graph: FlowGraph; settings: FlowSettings; publishedBy: string; flowStatus: string }
export async function flowVersionData(tx: Tx, versionId: string): Promise<FlowVersionData | null> {
  const { rows } = await tx.query(`select v.id, v.flow_id, f.name, v.version, v.graph, v.settings, v.published_by, f.status
    from public.flow_versions v join public.flows f on f.id = v.flow_id where v.id = $1`, [versionId]);
  const r = rows[0];
  if (!r) return null;
  return { versionId: r.id, flowId: r.flow_id, flowName: r.name, version: Number(r.version), graph: r.graph as FlowGraph,
    settings: flowSettings.parse(r.settings ?? {}), publishedBy: r.published_by, flowStatus: r.status };
}

export interface FlowInboxItem { id: number; kind: 'reply' | 'event' | 'resume'; payload: Record<string, unknown>; createdAt: Date }
export async function flowInboxNext(tx: Tx, sessionId: string): Promise<FlowInboxItem | null> {
  const { rows } = await tx.query('select id, kind, payload, created_at from public.flow_inbox where session_id = $1 and consumed_at is null order by id limit 1', [sessionId]);
  const r = rows[0];
  return r ? { id: Number(r.id), kind: r.kind, payload: obj(r.payload), createdAt: r.created_at } : null;
}
/** Ao fazer uma pergunta nova, as respostas antigas (anteriores à pergunta) não valem como resposta. */
export async function flowInboxDiscard(tx: Tx, sessionId: string, kind: 'reply' | 'event'): Promise<void> {
  await tx.query('update public.flow_inbox set consumed_at = now() where session_id = $1 and kind = $2 and consumed_at is null', [sessionId, kind]);
}

export interface FlowSessionPatch {
  status: FlowSessionStatus; node: string | null; wait: Record<string, unknown> | null; vars: Record<string, unknown>; outputs: Record<string, unknown>;
  counters: Record<string, unknown>; wakeAt: Date | null; attempts: number; detail: string | null; error: string | null;
  customerId: string | null; orderId: string | null;
}
export interface FlowStepLog {
  nodeId: string; nodeType: string; status: 'ok' | 'waiting' | 'error' | 'retry' | 'skipped' | 'info'; port: string | null;
  input: unknown; output: unknown; error: string | null; durationMs: number; tokensIn: number; tokensOut: number; costMicros: number;
}
const TERMINAL = new Set<FlowSessionStatus>(['transferred', 'completed', 'cancelled', 'failed']);
const clip = (v: unknown, max = 8000): unknown => {
  if (v === undefined) return null;
  try { const s = JSON.stringify(v); return s.length <= max ? v : { truncated: true, preview: s.slice(0, max) }; } catch { return null; }
};

/** Grava o estado e o passo; só vale se a trava ainda é desta execução (humano assumiu ou outra instância pegou = false). */
export async function flowPersist(tx: Tx, s: { id: string; org: string; lockToken: string; parentSessionId: string | null; parentNode: string | null },
  p: FlowSessionPatch, step: FlowStepLog | null, consumeInbox: number | null): Promise<boolean> {
  const done = TERMINAL.has(p.status);
  const r = await tx.query(`update public.flow_sessions set status = $3, node = $4, wait = $5, vars = $6, outputs = $7, counters = $8, wake_at = $9,
      attempts = $10, detail = $11, error = $12, customer_id = coalesce($13, customer_id), order_id = coalesce($14, order_id),
      finished_at = case when $15 then now() else null end,
      locked_until = case when $15 then null else locked_until end, lock_token = case when $15 then null else lock_token end
    where id = $1 and lock_token = $2 and status in ('active', 'waiting_reply', 'waiting_event', 'waiting_time', 'paused')`,
  [s.id, s.lockToken, p.status, p.node, p.wait ? JSON.stringify(p.wait) : null, JSON.stringify(p.vars), JSON.stringify(clip(p.outputs, 380_000)),
    JSON.stringify(p.counters), p.wakeAt, Math.min(p.attempts, 50), p.detail?.slice(0, 1000) ?? null, p.error?.slice(0, 2000) ?? null,
    p.customerId, p.orderId, done]);
  if (!r.rowCount) return false;
  if (step) {
    await tx.query(`insert into public.flow_steps (organization_id, session_id, node_id, node_type, status, port, input, output, error, duration_ms, tokens_in, tokens_out, cost_micros)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [s.org, s.id, step.nodeId.slice(0, 40), step.nodeType.slice(0, 60), step.status, step.port?.slice(0, 60) ?? null, JSON.stringify(clip(step.input, 4000)),
      JSON.stringify(clip(step.output)), step.error?.slice(0, 2000) ?? null, Math.max(0, Math.round(step.durationMs)), step.tokensIn, step.tokensOut, step.costMicros]);
  }
  if (consumeInbox) await tx.query('update public.flow_inbox set consumed_at = now() where id = $1 and session_id = $2', [consumeInbox, s.id]);
  if (done && s.parentSessionId) {
    // subfluxo terminou: o fluxo pai continua pela saída "Concluiu" ou "Não concluiu"
    await tx.query(`insert into public.flow_inbox (organization_id, session_id, kind, payload, dedup_key) values ($1,$2,'event',$3,$4) on conflict do nothing`,
      [s.org, s.parentSessionId, JSON.stringify({ event: 'subflow', ok: p.status === 'completed', child: s.id, vars: p.vars }), `subflow:${s.id}`]);
    await tx.query(`update public.flow_sessions set wake_at = now() where id = $1 and status = 'waiting_event'`, [s.parentSessionId]);
  }
  return true;
}

export async function flowRelease(tx: Tx, id: string, lockToken: string): Promise<void> {
  await tx.query('update public.flow_sessions set locked_until = null, lock_token = null where id = $1 and lock_token = $2', [id, lockToken]);
}
/** Renova a trava antes de um efeito externo; false = a execução não é mais desta instância (ou um humano assumiu). */
export async function flowLockTouch(tx: Tx, id: string, lockToken: string): Promise<boolean> {
  const r = await tx.query(`update public.flow_sessions set locked_until = now() + interval '3 minutes'
    where id = $1 and lock_token = $2 and status in ('active', 'waiting_reply', 'waiting_event', 'waiting_time', 'paused')`, [id, lockToken]);
  return (r.rowCount ?? 0) > 0;
}

// ---------------------------------------------------------------------
// Efeitos externos (livro-razão): o mesmo efeito nunca roda duas vezes sem conferência
// ---------------------------------------------------------------------
export type EffectStatus = 'pending' | 'done' | 'unknown' | 'failed';
export async function flowEffectBegin(tx: Tx, org: string, sessionId: string, key: string, kind: string):
  Promise<{ fresh: true } | { fresh: false; status: EffectStatus; ref: string | null; result: unknown }> {
  const ins = await tx.query(`insert into public.flow_effects (organization_id, session_id, effect_key, kind) values ($1,$2,$3,$4)
    on conflict (session_id, effect_key) do nothing returning id`, [org, sessionId, key.slice(0, 200), kind.slice(0, 40)]);
  if (ins.rowCount) return { fresh: true };
  const { rows } = await tx.query('select status, ref, result from public.flow_effects where session_id = $1 and effect_key = $2', [sessionId, key.slice(0, 200)]);
  return { fresh: false, status: rows[0]?.status ?? 'unknown', ref: rows[0]?.ref ?? null, result: rows[0]?.result ?? null };
}
export async function flowEffectSet(tx: Tx, sessionId: string, key: string, status: EffectStatus, ref: string | null, result: unknown): Promise<void> {
  await tx.query('update public.flow_effects set status = $3, ref = coalesce($4, ref), result = coalesce($5, result) where session_id = $1 and effect_key = $2',
    [sessionId, key.slice(0, 200), status, ref?.slice(0, 200) ?? null, result === undefined ? null : JSON.stringify(clip(result, 20_000))]);
}
/** Uma mensagem gravada antes do envio: saiu (tem id do WhatsApp), falhou ou ficou sem resposta (desconhecido). */
export async function flowMessageOutcome(tx: Tx, messageId: number): Promise<'done' | 'failed' | 'unknown'> {
  const { rows } = await tx.query('select status, external_id from public.conversation_messages where id = $1', [messageId]);
  const r = rows[0];
  if (!r) return 'failed';
  if (r.external_id) return 'done';
  if (r.status === 'failed') return 'failed';
  return 'unknown';
}

// ---------------------------------------------------------------------
// Contexto da execução (contato, conversa, pedido, pagamento, CRM)
// ---------------------------------------------------------------------
export interface FlowContextData {
  contact: { name: string; phone: string; waId: string; tags: string[]; customerId: string | null; ownerId: string | null };
  conversation: { id: string | null; status: string; assigneeId: string | null; assigneeName: string; lastInboundAt: Date | null; lastInboundWamid: string | null; phoneNumberId: string | null };
  order: null | { id: string; number: string; totalCents: number; receivedCents: number; commercial: string; logistics: string; financial: string; trackingCode: string; carrier: string; items: string; method: string; sellerId: string | null };
  deal: null | { id: string; stage: string; pipeline: string; valueCents: number };
}
export async function flowContextData(tx: Tx, org: string, ref: { conversationId: string | null; customerId: string | null; orderId: string | null; waId: string | null }): Promise<FlowContextData> {
  const conv = ref.conversationId
    ? (await tx.query(`select c.id, c.status, c.assignee_user_id, p.full_name, c.last_inbound_at, c.contact_wa_id, c.contact_name, c.customer_id,
          (select external_id from public.conversation_messages m where m.conversation_id = c.id and m.direction = 'in' order by m.occurred_at desc, m.id desc limit 1) as wamid,
          private.wa_phone_for(c.organization_id, c.id) as phone_id
        from public.conversations c left join public.profiles p on p.id = c.assignee_user_id where c.id = $1 and c.organization_id = $2`, [ref.conversationId, org])).rows[0]
    : null;
  const customerId = ref.customerId ?? conv?.customer_id ?? null;
  const cust = customerId ? (await tx.query('select id, name, phone, tags, owner_user_id from public.customers where id = $1 and organization_id = $2', [customerId, org])).rows[0] : null;
  const order = ref.orderId ? (await tx.query(`select o.id, o.number, o.total_cents, o.received_cents, o.commercial_status, o.logistics_status, o.financial_status,
        o.tracking_code, o.carrier, o.seller_user_id,
        (select string_agg(i.quantity || '× ' || i.description, ', ') from public.order_items i where i.order_id = o.id) as items,
        (select p.method from public.order_payments p where p.order_id = o.id order by p.paid_at desc limit 1) as method
      from public.orders o where o.id = $1 and o.organization_id = $2`, [ref.orderId, org])).rows[0] : null;
  const deal = customerId ? (await tx.query(`select d.id, s.name as stage, pl.name as pipeline, d.value_cents from public.deals d
      join public.pipeline_stages s on s.id = d.stage_id join public.pipelines pl on pl.id = d.pipeline_id
      where d.organization_id = $1 and d.customer_id = $2 and d.status = 'open' order by d.updated_at desc limit 1`, [org, customerId])).rows[0] : null;
  const waId = conv?.contact_wa_id ?? ref.waId ?? (cust?.phone ? String(cust.phone).replace(/\D/g, '') : '');
  return {
    contact: { name: cust?.name ?? conv?.contact_name ?? '', phone: cust?.phone ?? (waId ? `+${waId}` : ''), waId, tags: cust?.tags ?? [], customerId: cust?.id ?? null, ownerId: cust?.owner_user_id ?? null },
    conversation: { id: conv?.id ?? null, status: conv?.status ?? '', assigneeId: conv?.assignee_user_id ?? null, assigneeName: conv?.full_name ?? '',
      lastInboundAt: conv?.last_inbound_at ?? null, lastInboundWamid: conv?.wamid ?? null, phoneNumberId: conv?.phone_id ?? null },
    order: order ? { id: order.id, number: `#${order.number}`, totalCents: Number(order.total_cents), receivedCents: Number(order.received_cents), commercial: order.commercial_status,
      logistics: order.logistics_status, financial: order.financial_status, trackingCode: order.tracking_code ?? '', carrier: order.carrier ?? '', items: order.items ?? '',
      method: order.method ?? '', sellerId: order.seller_user_id ?? null } : null,
    deal: deal ? { id: deal.id, stage: deal.stage, pipeline: deal.pipeline, valueCents: Number(deal.value_cents) } : null,
  };
}
export const money = (c: number) => formatBRL(c);

export async function flowOrgSettings(tx: Tx, org: string): Promise<OrgFlowSettings> {
  const { rows } = await tx.query('select * from public.flow_org_settings where organization_id = $1', [org]);
  const r = rows[0];
  return orgFlowSettingsInput.parse(r ? { optOutWords: r.opt_out_words, maxPerContactPerDay: r.max_per_contact_per_day, quietStart: r.quiet_start, quietEnd: r.quiet_end } : {});
}
export async function flowIsSuppressed(tx: Tx, org: string, waId: string | null): Promise<boolean> {
  if (!waId) return false;
  const { rows } = await tx.query('select 1 from public.flow_suppressions where organization_id = $1 and wa_id = $2', [org, waId]);
  return rows.length > 0;
}
export async function flowSuppress(tx: Tx, org: string, waId: string, reason: string): Promise<void> {
  if (!/^\d{8,20}$/.test(waId)) return;
  await tx.query(`insert into public.flow_suppressions (organization_id, wa_id, reason, source) values ($1,$2,$3,'contact') on conflict do nothing`, [org, waId, reason.slice(0, 200)]);
}
/** Mensagens automáticas (sem autor) enviadas à conversa nas últimas 24 h. */
export async function flowSentToday(tx: Tx, conversationId: string): Promise<number> {
  const { rows } = await tx.query(`select count(*)::int as n from public.conversation_messages where conversation_id = $1 and direction = 'out'
    and author_user_id is null and created_at > now() - interval '24 hours'`, [conversationId]);
  return rows[0]?.n ?? 0;
}
export async function flowSendBegin(tx: Tx, org: string, conversationId: string, kind: string, body: string): Promise<number> {
  const { rows } = await tx.query<{ id: string }>('select public.flow_send_begin($1,$2,$3,$4) as id', [org, conversationId, kind, body]);
  return Number(rows[0]!.id);
}
export async function flowTransfer(tx: Tx, org: string, conversationId: string, t: { target: 'auto' | 'department' | 'user'; departmentId: string | null; userId: string | null; mode: string; preferOwner: boolean; note: string }, flowName: string): Promise<string | null> {
  const { rows } = await tx.query<{ who: string | null }>('select public.flow_transfer($1,$2,$3,$4,$5,$6,$7,$8,$9) as who',
    [org, conversationId, t.target, t.departmentId, t.userId, t.mode, t.preferOwner, t.note, flowName]);
  return rows[0]?.who ?? null;
}
export async function flowConversationText(tx: Tx, conversationId: string, limit = 40): Promise<{ who: 'cliente' | 'empresa' | 'nota'; text: string }[]> {
  const { rows } = await tx.query(`select direction, coalesce(body, '') as body from public.conversation_messages where conversation_id = $1
    and kind not in ('system') order by occurred_at desc, id desc limit $2`, [conversationId, limit]);
  return rows.reverse().map((r) => ({ who: r.direction === 'in' ? 'cliente' : r.direction === 'out' ? 'empresa' : 'nota', text: String(r.body).slice(0, 1500) }));
}
export async function flowCredentialSecret(tx: Tx, org: string, id: string): Promise<{ kind: string; headerName: string; allowedHosts: string[]; secret: string } | null> {
  const { rows } = await tx.query('select * from public.flow_credential_secret($1,$2)', [org, id]);
  const r = rows[0];
  return r ? { kind: r.kind, headerName: r.header_name, allowedHosts: r.allowed_hosts ?? [], secret: r.secret } : null;
}
export interface FlowAgentData { id: string; name: string; model: string; instructions: string; knowledgeIds: string[]; tools: string[]; maxTokens: number; timeoutSeconds: number; onError: 'transfer' | 'error_port'; handoffKeywords: string[]; enabled: boolean }
export async function flowAgent(tx: Tx, org: string, id: string): Promise<FlowAgentData | null> {
  const { rows } = await tx.query('select * from public.ai_agents where id = $1 and organization_id = $2', [id, org]);
  const r = rows[0];
  return r ? { id: r.id, name: r.name, model: r.model, instructions: r.instructions, knowledgeIds: r.knowledge_ids ?? [], tools: r.tools ?? [], maxTokens: r.max_tokens,
    timeoutSeconds: r.timeout_seconds, onError: r.on_error, handoffKeywords: r.handoff_keywords ?? [], enabled: r.enabled === true } : null;
}
export async function flowKnowledge(tx: Tx, org: string, ids: string[]): Promise<{ title: string; content: string }[]> {
  if (!ids.length) return [];
  const { rows } = await tx.query('select title, content from public.ai_knowledge_docs where organization_id = $1 and id = any($2::uuid[]) order by title', [org, ids]);
  return rows.map((r) => ({ title: r.title, content: r.content }));
}

// ---------------------------------------------------------------------
// Início de execuções (gatilhos) e entrega de respostas/eventos às execuções que esperam
// ---------------------------------------------------------------------
interface StartArgs {
  org: string; flowId: string; versionId: string; nodeId: string; triggerKind: string; settings: FlowSettings;
  conversationId: string | null; customerId: string | null; orderId: string | null; waId: string | null; event: Record<string, unknown>;
  dedupKey: string | null; parent?: { id: string; node: string; depth: number };
}
/** Cria a execução respeitando reentrada, deduplicação, opt-out e "um robô por conversa". Devolve o id ou o motivo de não iniciar. */
export async function flowStart(tx: Tx, a: StartArgs): Promise<{ id: string | null; reason: string }> {
  const contactCol = a.conversationId ? 'conversation_id' : a.customerId ? 'customer_id' : a.waId ? 'contact_wa_id' : null;
  const contactVal = a.conversationId ?? a.customerId ?? a.waId;
  if (!a.parent && contactCol) {
    if (await flowIsSuppressed(tx, a.org, a.waId)) return { id: null, reason: 'contato pediu para não receber mensagens automáticas' };
    const q = (cond: string, extra: unknown[] = []) => tx.query(`select 1 from public.flow_sessions where flow_id = $1 and ${contactCol} = $2 and parent_session_id is null and ${cond} limit 1`, [a.flowId, contactVal, ...extra]);
    if (a.settings.dedupMinutes > 0 && (await q(`started_at > now() - make_interval(mins => $3)`, [a.settings.dedupMinutes])).rowCount) return { id: null, reason: 'duplicado (janela de deduplicação)' };
    if (a.settings.reentry === 'once' && (await q('true')).rowCount) return { id: null, reason: 'o contato já passou por este fluxo' };
    if (a.settings.reentry === 'after_end' && (await q(`status in ('active','waiting_reply','waiting_event','waiting_time','paused')`)).rowCount) return { id: null, reason: 'já há uma execução em andamento' };
    if (a.settings.reentry === 'cooldown' && (await q(`started_at > now() - make_interval(mins => $3)`, [a.settings.cooldownMinutes])).rowCount) return { id: null, reason: 'dentro do intervalo de reentrada' };
  }
  const { rows } = await tx.query<{ id: string }>(`insert into public.flow_sessions (organization_id, flow_id, version_id, conversation_id, customer_id, order_id, contact_wa_id,
      parent_session_id, parent_node, depth, status, node, trigger_kind, event, dedup_key, wake_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'active',$11,$12,$13,$14,now()) on conflict do nothing returning id`,
  [a.org, a.flowId, a.versionId, a.conversationId, a.customerId, a.orderId, a.waId && /^\d{8,20}$/.test(a.waId) ? a.waId : null,
    a.parent?.id ?? null, a.parent?.node ?? null, a.parent ? a.parent.depth + 1 : 0, a.nodeId, a.triggerKind, JSON.stringify(clip(a.event, 40_000)), a.dedupKey]);
  return rows[0] ? { id: rows[0].id, reason: 'iniciado' } : { id: null, reason: 'já existe execução para esta conversa ou evento' };
}

interface TriggerRow { flowId: string; versionId: string; nodeId: string; kind: string; config: Record<string, unknown>; settings: FlowSettings; flowName: string }
async function triggersFor(tx: Tx, org: string, kinds: string[]): Promise<TriggerRow[]> {
  const { rows } = await tx.query(`select t.flow_id, t.version_id, t.node_id, t.kind, t.config, v.settings, f.name from public.flow_triggers t
      join public.flows f on f.id = t.flow_id and f.status = 'active' join public.flow_versions v on v.id = t.version_id
     where t.organization_id = $1 and t.kind = any($2::text[]) order by t.priority desc, f.published_at`, [org, kinds]);
  return rows.map((r) => ({ flowId: r.flow_id, versionId: r.version_id, nodeId: r.node_id, kind: r.kind, config: obj(r.config), settings: flowSettings.parse(r.settings ?? {}), flowName: r.name }));
}
const passesFilters = (s: FlowSettings, tags: string[], assignee: string | null) => {
  const t = new Set(tags.map(norm));
  if (s.filters.tagsAny.length && !s.filters.tagsAny.some((x) => t.has(norm(x)))) return false;
  if (s.filters.excludeTags.some((x) => t.has(norm(x)))) return false;
  if (s.filters.onlyWithoutAssignee && assignee) return false;
  return true;
};
/** Compara palavras sem acento, maiúsculas nem pontuação ("Robô, cadê meu pedido?" contém "robo"). */
const plain = (s: string) => norm(s).replace(/[.,:/@-]+/g, ' ').replace(/\s+/g, ' ').trim();
const keywordMatch = (cfg: Record<string, unknown>, text: string) => {
  const match = cfg.match as string; const words = ((cfg.keywords as string[]) ?? []).map(plain).filter(Boolean);
  if (match === 'any' || !match) return true;
  const t = plain(text);
  if (match === 'exact') return words.includes(t);
  return words.some((w) => ` ${t} `.includes(` ${w} `) || (w.includes(' ') && t.includes(w)));
};

/** Mensagem recebida: entrega à execução que espera; senão, inicia o fluxo certo (antes dos funis antigos). */
export async function flowInboundMessage(tx: Tx, org: string, conversationId: string, messageId: number, isNew: boolean): Promise<string> {
  const { rows: mr } = await tx.query(`select m.id, m.kind, coalesce(m.body, '') as body, m.reply_id, m.occurred_at, c.contact_wa_id, c.customer_id, c.assignee_user_id, c.ad_source_id, c.campaign_id,
      coalesce(cu.tags, '{}') as tags
    from public.conversation_messages m join public.conversations c on c.id = m.conversation_id left join public.customers cu on cu.id = c.customer_id
    where m.id = $1 and m.organization_id = $2 and m.conversation_id = $3 and m.direction = 'in'`, [messageId, org, conversationId]);
  const m = mr[0];
  if (!m) return 'sem mensagem';
  const payload = { text: String(m.body).slice(0, 4000), replyId: m.reply_id ?? null, kind: m.kind, messageId: Number(m.id), at: (m.occurred_at as Date).toISOString() };
  // execução em andamento nesta conversa (a mais profunda: subfluxo recebe antes do pai)
  const { rows: live } = await tx.query(`select id, status from public.flow_sessions where conversation_id = $1 and status in ('active','waiting_reply','waiting_event','waiting_time','paused')
    order by depth desc, started_at desc limit 1`, [conversationId]);
  if (live[0]) {
    await tx.query(`insert into public.flow_inbox (organization_id, session_id, kind, payload, dedup_key) values ($1,$2,'reply',$3,$4) on conflict do nothing`,
      [org, live[0].id, JSON.stringify(payload), `msg:${m.id}`]);
    if (live[0].status === 'waiting_reply') await tx.query(`update public.flow_sessions set wake_at = now() where id = $1`, [live[0].id]);
    return 'resposta entregue';
  }
  const os = await flowOrgSettings(tx, org);
  const t = norm(payload.text);
  if (t && os.optOutWords.some((w) => norm(w) === t)) { await flowSuppress(tx, org, m.contact_wa_id, `Pediu: "${payload.text.slice(0, 60)}"`); return 'opt-out'; }
  if ((await tx.query(`select 1 from public.funnel_runs where conversation_id = $1 and status in ('running','waiting_reply','waiting_time')`, [conversationId])).rowCount) return 'funil em andamento';
  const triggers = await triggersFor(tx, org, isNew ? ['trigger.conversation_new', 'trigger.message_received'] : ['trigger.message_received']);
  for (const tr of triggers) {
    if (tr.kind === 'trigger.conversation_new') {
      const src = tr.config.source as string;
      const fromAd = Boolean(m.ad_source_id || m.campaign_id);
      if ((src === 'ad' && !fromAd) || (src === 'organic' && fromAd)) continue;
    } else if (!keywordMatch(tr.config, payload.text)) continue;
    if (!passesFilters(tr.settings, m.tags ?? [], m.assignee_user_id)) continue;
    const r = await flowStart(tx, { org, flowId: tr.flowId, versionId: tr.versionId, nodeId: tr.nodeId, triggerKind: tr.kind, settings: tr.settings,
      conversationId, customerId: m.customer_id, orderId: null, waId: m.contact_wa_id, event: { type: 'conversation.message_received', ...payload, new_conversation: isNew },
      dedupKey: `msg:${m.id}:${tr.nodeId}` });
    if (r.id) {
      // a mensagem que iniciou já está no contexto (message.*): não vale como resposta da primeira pergunta
      return `iniciado: ${tr.flowName}`;
    }
  }
  return 'nenhum fluxo';
}

/** Conversa do cliente (a mais recente) para fluxos iniciados por pedido, CRM ou etiqueta. */
async function conversationFor(tx: Tx, org: string, customerId: string | null): Promise<{ id: string | null; waId: string | null; assignee: string | null }> {
  if (!customerId) return { id: null, waId: null, assignee: null };
  const { rows } = await tx.query(`select c.id, c.contact_wa_id, c.assignee_user_id from public.conversations c where c.organization_id = $1 and c.customer_id = $2
    order by c.last_message_at desc limit 1`, [org, customerId]);
  if (rows[0]) return { id: rows[0].id, waId: rows[0].contact_wa_id, assignee: rows[0].assignee_user_id };
  const { rows: cu } = await tx.query('select phone from public.customers where id = $1', [customerId]);
  const d = String(cu[0]?.phone ?? '').replace(/\D/g, '');
  return { id: null, waId: d.length >= 10 ? (d.length <= 11 ? `55${d}` : d) : null, assignee: null };
}

interface EventLike { organizationId: string | null; type: string; payload: Record<string, unknown>; id?: string }
/** Eventos do Nutra (pedido, pagamento, CRM, etiqueta, conversa encerrada, webhook): acorda quem espera e inicia gatilhos. */
export async function flowRouteEvent(tx: Tx, e: EventLike): Promise<string[]> {
  const org = e.organizationId; if (!org) return [];
  const p = e.payload; const out: string[] = [];
  let kinds: string[] = []; let waitEvents: string[] = [];
  let orderId: string | null = null; let customerId: string | null = null; let convId: string | null = null; let waId: string | null = null;
  const match: Record<string, (cfg: Record<string, unknown>) => boolean> = {};
  const after = obj(p.after); const before = obj(p.before);
  switch (true) {
    case e.type === 'order.created': {
      orderId = (after.id as string) ?? null; customerId = (after.customer_id as string) ?? null; kinds = ['trigger.order_created']; break;
    }
    case /^order\.(commercial|logistics|financial)_status_changed$/.test(e.type): {
      orderId = String(p.order_id ?? ''); const axis = e.type.split('.')[1]!.replace('_status_changed', ''); const to = String(p.to ?? '');
      kinds = ['trigger.order_updated']; waitEvents = ['order_updated'];
      match['trigger.order_updated'] = (c) => (c.axis === 'any' || c.axis === axis) && (!c.status || c.status === to);
      if (axis === 'logistics' && to === 'delivered') { kinds.push('trigger.order_delivered'); waitEvents.push('order_delivered'); }
      if (axis === 'financial' && to === 'received') { kinds.push('trigger.payment_confirmed'); waitEvents.push('payment_confirmed'); }
      break;
    }
    case e.type === 'customer.created': customerId = (after.id as string) ?? null; kinds = ['trigger.customer_new']; break;
    case e.type === 'customer.updated': {
      customerId = (after.id as string) ?? null;
      const prev = new Set(((before.tags as string[]) ?? []).map(norm));
      const added = ((after.tags as string[]) ?? []).filter((t) => !prev.has(norm(t)));
      if (!added.length) return [];
      kinds = ['trigger.tag_added']; waitEvents = ['tag_added'];
      match['trigger.tag_added'] = (c) => added.some((t) => norm(t) === norm(String(c.tag ?? '')));
      p.added_tags = added; break;
    }
    case e.type === 'deal.created' || e.type === 'deal.updated': {
      customerId = (after.customer_id as string) ?? null;
      const moved = e.type === 'deal.created' || (before.stage_id && before.stage_id !== after.stage_id);
      if (!moved) return [];
      kinds = ['trigger.crm_event']; waitEvents = e.type === 'deal.updated' ? ['deal_moved'] : [];
      const ev = e.type === 'deal.created' ? 'deal_created' : 'deal_moved';
      match['trigger.crm_event'] = (c) => c.event === ev && (!c.stageId || c.stageId === after.stage_id); break;
    }
    case e.type === 'conversation.status_changed': {
      if (p.to !== 'closed') return [];
      convId = String(p.conversation_id ?? ''); kinds = ['trigger.conversation_closed']; break;
    }
    case e.type === 'flow.webhook_received': {
      const body = obj(p.body); kinds = ['trigger.webhook']; waitEvents = ['webhook'];
      match['trigger.webhook'] = (c) => c.webhookId === p.webhook_id;
      waId = typeof p.wa_id === 'string' ? p.wa_id : null; p.body = body; break;
    }
    default: return [];
  }
  if (orderId) {
    const { rows } = await tx.query('select customer_id, conversation_id from public.orders where id = $1 and organization_id = $2', [orderId, org]);
    if (!rows[0]) return [];
    customerId = customerId ?? rows[0].customer_id; convId = convId ?? rows[0].conversation_id ?? null;
  }
  let assignee: string | null = null;
  if (convId) {
    const { rows } = await tx.query('select contact_wa_id, customer_id, assignee_user_id from public.conversations where id = $1 and organization_id = $2', [convId, org]);
    waId = rows[0]?.contact_wa_id ?? waId; customerId = customerId ?? rows[0]?.customer_id ?? null; assignee = rows[0]?.assignee_user_id ?? null;
  } else if (waId) {
    const { rows } = await tx.query(`select id, customer_id, assignee_user_id from public.conversations where organization_id = $1 and contact_wa_id = $2`, [org, waId]);
    convId = rows[0]?.id ?? null; customerId = customerId ?? rows[0]?.customer_id ?? null; assignee = rows[0]?.assignee_user_id ?? null;
  } else if (customerId) {
    const c = await conversationFor(tx, org, customerId); convId = c.id; waId = c.waId; assignee = c.assignee;
  }
  const event = { type: e.type, ...p };

  // 1) execuções esperando este evento, do mesmo pedido/cliente/contato
  if (waitEvents.length) {
    const { rows } = await tx.query(`select id from public.flow_sessions where organization_id = $1 and status = 'waiting_event' and wait->>'event' = any($2::text[])
        and (($3::uuid is not null and order_id = $3) or ($4::uuid is not null and customer_id = $4) or ($5::text is not null and contact_wa_id = $5)
             or ($6::uuid is not null and conversation_id = $6))`, [org, waitEvents, orderId, customerId, waId, convId]);
    for (const r of rows) {
      await tx.query(`insert into public.flow_inbox (organization_id, session_id, kind, payload, dedup_key) values ($1,$2,'event',$3,$4) on conflict do nothing`,
        [org, r.id, JSON.stringify(clip({ event: waitEvents, data: event }, 40_000)), `ev:${e.id ?? `${e.type}:${orderId ?? customerId}`}`]);
      await tx.query('update public.flow_sessions set wake_at = now() where id = $1', [r.id]);
      out.push(`acordou ${r.id}`);
    }
  }
  // 2) gatilhos
  const { rows: tagRows } = customerId ? await tx.query('select tags from public.customers where id = $1', [customerId]) : { rows: [] as { tags: string[] }[] };
  for (const tr of await triggersFor(tx, org, kinds)) {
    if (match[tr.kind] && !match[tr.kind]!(tr.config)) continue;
    if (!passesFilters(tr.settings, tagRows[0]?.tags ?? [], assignee)) continue;
    const r = await flowStart(tx, { org, flowId: tr.flowId, versionId: tr.versionId, nodeId: tr.nodeId, triggerKind: tr.kind, settings: tr.settings,
      conversationId: convId, customerId, orderId, waId, event, dedupKey: `ev:${e.id ?? e.type}:${tr.nodeId}` });
    out.push(`${tr.flowName}: ${r.reason}`);
  }
  return out;
}

/** Agendamentos vencidos: inicia a execução (sem contato) e marca o próximo horário. */
export async function flowScheduleDue(tx: Tx, nowMs = Date.now()): Promise<number> {
  const { rows } = await tx.query(`select t.id, t.organization_id, t.flow_id, t.version_id, t.node_id, t.config, t.next_run_at, v.settings from public.flow_triggers t
      join public.flows f on f.id = t.flow_id and f.status = 'active' join public.flow_versions v on v.id = t.version_id
     where t.kind = 'trigger.schedule' and t.next_run_at <= $1 for update of t skip locked limit 50`, [new Date(nowMs)]);
  let n = 0;
  for (const r of rows) {
    const cfg = readConfig('trigger.schedule', r.config).config as Parameters<typeof nextScheduleRun>[0];
    const settings = flowSettings.parse(r.settings ?? {});
    const at = (r.next_run_at as Date).toISOString();
    const s = await flowStart(tx, { org: r.organization_id, flowId: r.flow_id, versionId: r.version_id, nodeId: r.node_id, triggerKind: 'trigger.schedule', settings,
      conversationId: null, customerId: null, orderId: null, waId: null, event: { type: 'schedule', scheduled_at: at }, dedupKey: `sched:${r.id}:${at}` });
    if (s.id) n++;
    await tx.query('update public.flow_triggers set last_run_at = $2, next_run_at = $3 where id = $1', [r.id, new Date(nowMs), new Date(nextScheduleRun(cfg, nowMs))]);
  }
  return n;
}

/** Subfluxo: nova execução filha, presa à versão publicada do fluxo chamado. */
export async function flowStartChild(tx: Tx, parent: { id: string; org: string; conversationId: string | null; customerId: string | null; orderId: string | null; waId: string | null; depth: number; event: Record<string, unknown> }, node: string, childFlowId: string): Promise<string> {
  const { rows } = await tx.query(`select f.published_version_id, f.status, v.graph, v.settings from public.flows f join public.flow_versions v on v.id = f.published_version_id
    where f.id = $1 and f.organization_id = $2`, [childFlowId, parent.org]);
  const r = rows[0];
  if (!r) throw new DomainError('invalid', 'O subfluxo não está publicado.');
  if (r.status === 'archived') throw new DomainError('invalid', 'O subfluxo foi arquivado.');
  const start = ((r.graph as FlowGraph).nodes ?? []).find((n) => isTrigger(n.type));
  if (!start) throw new DomainError('invalid', 'O subfluxo não tem gatilho.');
  const s = await flowStart(tx, { org: parent.org, flowId: childFlowId, versionId: r.published_version_id, nodeId: start.id, triggerKind: 'subflow',
    settings: flowSettings.parse(r.settings ?? {}), conversationId: parent.conversationId, customerId: parent.customerId, orderId: parent.orderId, waId: parent.waId,
    event: { ...parent.event, type: 'subflow', parent_session_id: parent.id }, dedupKey: `sub:${parent.id}:${node}:${Date.now()}`, parent: { id: parent.id, node, depth: parent.depth } });
  if (!s.id) throw new DomainError('invalid', `Subfluxo não iniciou: ${s.reason}`);
  return s.id;
}

// ---------------------------------------------------------------------
// Webhook de entrada (rota pública com assinatura HMAC)
// ---------------------------------------------------------------------
export async function flowWebhookByToken(tx: Tx, token: string): Promise<{ id: string; org: string; credentialId: string; enabled: boolean } | null> {
  if (!/^[0-9a-f]{36}$/.test(token)) return null;
  const { rows } = await tx.query('select id, organization_id, credential_id, enabled from public.flow_webhooks where token = $1', [token]);
  const r = rows[0];
  return r ? { id: r.id, org: r.organization_id, credentialId: r.credential_id, enabled: r.enabled === true } : null;
}
export async function flowWebhookReceived(tx: Tx, hook: { id: string; org: string }, body: Record<string, unknown>, waId: string | null, deliveryId: string): Promise<void> {
  await tx.query('update public.flow_webhooks set last_received_at = now(), last_payload = $2 where id = $1', [hook.id, JSON.stringify(clip(body, 10_000))]);
  await tx.query(`select private.emit_event($1, 'flow.webhook_received', 'flow_webhooks', $2, $3, $4)`,
    [hook.org, hook.id, JSON.stringify({ webhook_id: hook.id, body: clip(body, 40_000), wa_id: waId }), `flow-hook:${hook.id}:${deliveryId}`]);
}

// ---------------------------------------------------------------------
// Ações internas com a identidade (e as permissões) de quem publicou o fluxo
// ---------------------------------------------------------------------
export interface FlowActRef { org: string; conversationId: string | null; customerId: string | null; orderId: string | null; waId: string | null; contactName: string }

async function ensureCustomer(tx: Tx, r: FlowActRef): Promise<string> {
  if (r.customerId) return r.customerId;
  await requirePermission(tx, r.org, 'customers.manage');
  if (!r.waId) throw new DomainError('invalid', 'Sem cliente e sem telefone para cadastrar.');
  const local = r.waId.startsWith('55') ? r.waId.slice(2) : r.waId;
  const { rows: ex } = await tx.query(`select id from public.customers where organization_id = $1 and regexp_replace(coalesce(phone,''), '\\D', '', 'g') in ($2, $3) limit 1`, [r.org, r.waId, local]);
  let id = ex[0]?.id as string | undefined;
  if (!id) {
    const { rows } = await guard(tx.query<{ id: string }>(`insert into public.customers (organization_id, name, phone, tags, owner_user_id) values ($1,$2,$3,'{}',auth.uid()) returning id`,
      [r.org, (r.contactName || `+${r.waId}`).slice(0, 160).padEnd(2, ' '), `+${r.waId}`]));
    id = rows[0]!.id;
  }
  if (r.conversationId) await guard(tx.query('select public.conversation_link_customer($1,$2,$3)', [r.org, r.conversationId, id]));
  return id;
}

export async function flowActTag(tx: Tx, r: FlowActRef, tag: string, add: boolean): Promise<string> {
  const id = await ensureCustomer(tx, r);
  const { rows } = await tx.query('select name, phone, email, notes, tags from public.customers where id = $1 and organization_id = $2', [id, r.org]);
  const c = rows[0]; if (!c) throw new DomainError('not_found', 'Cliente não encontrado.');
  const tags: string[] = c.tags ?? [];
  const has = tags.some((t) => norm(t) === norm(tag));
  if (add === has) return id;
  const next = add ? [...tags, tag.trim().slice(0, 40)].slice(0, 20) : tags.filter((t) => norm(t) !== norm(tag));
  await updateCustomer(tx, r.org, id, { name: c.name, phone: c.phone ?? undefined, email: c.email ?? undefined, notes: c.notes ?? undefined, tags: next });
  return id;
}
export async function flowActCustomerUpdate(tx: Tx, r: FlowActRef, patch: { name: string; email: string; appendNote: string }): Promise<string> {
  const id = await ensureCustomer(tx, r);
  const { rows } = await tx.query('select name, phone, email, notes, tags from public.customers where id = $1 and organization_id = $2', [id, r.org]);
  const c = rows[0]; if (!c) throw new DomainError('not_found', 'Cliente não encontrado.');
  const notes = patch.appendNote.trim() ? [c.notes, patch.appendNote.trim()].filter(Boolean).join('\n').slice(-4000) : c.notes;
  await updateCustomer(tx, r.org, id, { name: patch.name.trim() || c.name, phone: c.phone ?? undefined, email: patch.email.trim() || c.email || undefined, notes: notes ?? undefined, tags: c.tags ?? [] });
  return id;
}
export async function flowActCustomerGet(tx: Tx, r: FlowActRef): Promise<Record<string, unknown> | null> {
  await requirePermission(tx, r.org, 'customers.read');
  if (!r.customerId) return null;
  const { rows } = await tx.query(`select c.id, c.name, c.email, c.tags, (select count(*)::int from public.orders o where o.customer_id = c.id and o.commercial_status <> 'canceled') as orders
    from public.customers c where c.id = $1 and c.organization_id = $2`, [r.customerId, r.org]);
  return rows[0] ? { id: rows[0].id, name: rows[0].name, email: rows[0].email ?? '', tags: rows[0].tags ?? [], orders: rows[0].orders } : null;
}
export async function flowActOrderGet(tx: Tx, r: FlowActRef, which: 'latest' | 'number', number: string): Promise<Record<string, unknown> | null> {
  await requirePermission(tx, r.org, 'orders.read');
  const n = number.replace(/\D/g, '');
  const { rows } = which === 'number'
    ? (n ? await tx.query('select id from public.orders where organization_id = $1 and number = $2::bigint', [r.org, n]) : { rows: [] })
    : r.orderId ? { rows: [{ id: r.orderId }] }
      : r.customerId ? await tx.query('select id from public.orders where organization_id = $1 and customer_id = $2 order by created_at desc limit 1', [r.org, r.customerId]) : { rows: [] };
  if (!rows[0]) return null;
  const d = await flowContextData(tx, r.org, { conversationId: null, customerId: null, orderId: rows[0].id, waId: null });
  if (!d.order) return null;
  return { id: d.order.id, number: d.order.number, total: money(d.order.totalCents), total_cents: d.order.totalCents, commercial: d.order.commercial, logistics: d.order.logistics,
    financial: d.order.financial, tracking_code: d.order.trackingCode, carrier: d.order.carrier, items: d.order.items, received: money(d.order.receivedCents),
    to_receive: money(Math.max(0, d.order.totalCents - d.order.receivedCents)), method: d.order.method };
}
export async function flowActOrderCreate(tx: Tx, r: FlowActRef, items: { productId: string | null; kitId: string | null; quantity: number }[], confirm: boolean, note: string): Promise<{ id: string; number: string }> {
  const customerId = await ensureCustomer(tx, r);
  const id = await createOrder(tx, r.org, { customerId, items: items.map((i) => ({ productId: i.productId ?? undefined, kitId: i.kitId ?? undefined, quantity: i.quantity })),
    discountCents: 0, shippingCents: 0, notes: note || undefined, conversationId: r.conversationId ?? undefined });
  if (confirm) await transitionOrder(tx, r.org, { orderId: id, axis: 'commercial', to: 'confirmed', note: 'Confirmado pelo fluxo' });
  const { rows } = await tx.query('select number from public.orders where id = $1', [id]);
  return { id, number: `#${rows[0]?.number ?? ''}` };
}
export async function flowActOrderUpdate(tx: Tx, r: FlowActRef, axis: 'commercial' | 'logistics', to: string, note: string): Promise<void> {
  if (!r.orderId) throw new DomainError('invalid', 'Esta execução não tem pedido.');
  await transitionOrder(tx, r.org, { orderId: r.orderId, axis, to, note: note || undefined });
}
export async function flowActCrmStage(tx: Tx, r: FlowActRef, stageId: string, title: string, create: boolean): Promise<void> {
  await requirePermission(tx, r.org, 'crm.read');
  const { rows: st } = await tx.query('select pipeline_id from public.pipeline_stages where id = $1 and organization_id = $2', [stageId, r.org]);
  if (!st[0]) throw new DomainError('not_found', 'Etapa do CRM não existe mais.');
  const customerId = r.customerId ?? (create ? await ensureCustomer(tx, r) : null);
  const { rows } = customerId ? await tx.query(`select id from public.deals where organization_id = $1 and customer_id = $2 and pipeline_id = $3 and status = 'open' order by updated_at desc limit 1`,
    [r.org, customerId, st[0].pipeline_id]) : { rows: [] };
  if (rows[0]) { await moveDeal(tx, r.org, { dealId: rows[0].id, stageId }); return; }
  if (!create) throw new DomainError('not_found', 'O cliente não tem negócio neste funil do CRM.');
  await createDeal(tx, r.org, { pipelineId: st[0].pipeline_id, stageId, title: (title.trim() || r.contactName || 'Contato do WhatsApp').slice(0, 160).padEnd(2, ' '), valueCents: 0, customerId: customerId ?? undefined });
}
export async function flowActTask(tx: Tx, r: FlowActRef, t: { title: string; description: string; assigneeId: string | null; dueHours: number; priority: 'low' | 'normal' | 'high' }): Promise<string> {
  const due = t.dueHours > 0 ? new Date(Date.now() + t.dueHours * 3_600_000) : null;
  const local = due ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Belem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(due).replace(' ', 'T') : undefined;
  return createTask(tx, r.org, { title: t.title.slice(0, 200).padEnd(2, ' '), description: t.description || undefined, priority: t.priority, dueAt: local,
    assigneeId: t.assigneeId ?? undefined, customerId: r.customerId ?? undefined, orderId: r.orderId ?? undefined });
}
export async function flowActNote(tx: Tx, r: FlowActRef, text: string): Promise<void> {
  if (!r.conversationId) throw new DomainError('invalid', 'Sem conversa para anotar.');
  await addConversationNote(tx, r.org, { conversationId: r.conversationId, body: text.slice(0, 4000) || '-' });
}
export async function flowActClose(tx: Tx, r: FlowActRef): Promise<void> {
  if (!r.conversationId) throw new DomainError('invalid', 'Sem conversa para encerrar.');
  await setConversationStatus(tx, r.org, { conversationId: r.conversationId, status: 'closed' });
}
/** Aviso no sino do Nutra (somente serviço: o destinatário pode não ser quem publicou). */
export async function flowNotify(tx: Tx, org: string, userId: string, title: string, body: string, link: string | null): Promise<void> {
  const { rows } = await tx.query(`select 1 from public.memberships where organization_id = $1 and user_id = $2 and status = 'active'`, [org, userId]);
  if (!rows[0]) throw new DomainError('invalid', 'A pessoa não está mais na equipe.');
  await tx.query('select private.notify($1,$2,$3,$4,$5,$6)', [org, userId, 'flow.notice', title.slice(0, 120) || 'Aviso do fluxo', body.slice(0, 500), link]);
}
