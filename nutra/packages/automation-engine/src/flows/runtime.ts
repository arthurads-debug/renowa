/**
 * Motor real dos fluxos.
 * - flowConsumer: consumidor do outbox (idempotente via consumeOnce). Mensagem recebida, pedido, pagamento, CRM, etiqueta,
 *   conversa encerrada e webhook: entrega a quem espera ou inicia execuções. Só banco, na mesma transação do consumidor.
 * - runFlows: fora das transações, pega execuções com algo a fazer (FOR UPDATE SKIP LOCKED + trava com token), roda o
 *   intérprete e grava estado/passo a cada bloco. Esperas longas ficam no banco (wake_at) e sobrevivem a deploys.
 * - Efeitos externos passam pelo livro-razão flow_effects (ver ADR-F4 em docs/AUTOMACOES_FLUXOS.md).
 */
import type { Tx } from '@nutra/database';
import {
  flowActClose, flowActCrmStage, flowActCustomerGet, flowActCustomerUpdate, flowActNote, flowActOrderCreate, flowActOrderGet, flowActOrderUpdate, flowActTag, flowActTask,
  flowAgent, flowClaim, flowContextData, flowConversationText, flowCredentialSecret, flowEffectBegin, flowEffectSet, flowInboundMessage, flowInboxDiscard, flowInboxNext,
  flowIsSuppressed, flowKnowledge, flowLockTouch, flowMessageOutcome, flowNotify, flowOrgSettings, flowPersist, flowRelease, flowRouteEvent, flowScheduleDue,
  flowSendBegin, flowSentToday, flowStartChild, flowSuppress, flowTransfer, flowVersionData, funnelMediaCache, funnelMediaForSend, integrationFailed, money, sendFinish,
  DomainError, type ClaimedFlowSession, type FlowVersionData,
} from '@nutra/domain';
import type { InlineConsumer } from '@nutra/events/outbox';
import { whatsapp } from '@nutra/integrations';
import type { OrgFlowSettings } from '@nutra/validation';
import { advance, wakeAtOf } from './interpreter';
import { safeRequest, signBody } from './ssrf';
import {
  FlowError, LockLost, type Counters, type FlowAi, type FlowIo, type FlowSession, type Inbound, type OutMessage, type StepRecord, type WaitState,
} from './types';

export type ServiceRunner = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
export type UserRunner = <T>(userId: string, fn: (tx: Tx) => Promise<T>) => Promise<T>;
export interface FlowDeps {
  run: ServiceRunner;
  /** Ações internas com as permissões de quem publicou a versão (RLS + requirePermission valem). */
  runAs: UserRunner;
  whatsapp: (org: string, phoneNumberId?: string | null) => Promise<whatsapp.WaConfig | null>;
  /** null = IA aguardando credenciais: blocos de IA vão para a porta de erro com a mensagem clara. */
  ai: FlowAi | null;
  fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; now?: () => number; budgetMs?: number;
}
export interface FlowRunResult { sessions: number; failed: number; started: number }

const FLOW_EVENTS = new Set(['conversation.message_received', 'conversation.status_changed', 'customer.created', 'customer.updated', 'deal.created', 'deal.updated',
  'order.created', 'order.commercial_status_changed', 'order.logistics_status_changed', 'order.financial_status_changed', 'flow.webhook_received']);

export function flowConsumer(): InlineConsumer {
  return {
    name: 'flows',
    handles: (type) => FLOW_EVENTS.has(type),
    handler: async (tx, e) => {
      if (!e.organizationId) return;
      if (await demoOrg(tx, e.organizationId)) return;
      const p = e.payload as Record<string, unknown>;
      if (e.type === 'conversation.message_received') {
        if (!p.conversation_id || p.message_id === undefined) return;
        await flowInboundMessage(tx, e.organizationId, String(p.conversation_id), Number(p.message_id), p.new_conversation === true);
        return;
      }
      await flowRouteEvent(tx, { organizationId: e.organizationId, type: e.type, payload: { ...p }, id: e.id });
    },
  };
}
async function demoOrg(tx: Tx, org: string): Promise<boolean> {
  const { rows } = await tx.query('select is_demo from public.organizations where id = $1', [org]);
  return rows[0]?.is_demo === true;
}

const errText = (e: unknown) => (e instanceof whatsapp.WaApiError ? e.message : String((e as Error)?.message ?? e)).slice(0, 900);
const toCounters = (c: Record<string, unknown>): Counters => ({
  ...c, steps: Number(c.steps ?? 0), messages: Number(c.messages ?? 0), invalid: Number(c.invalid ?? 0),
  visits: (c.visits as Record<string, number>) ?? {}, aiTurns: (c.aiTurns as Record<string, number>) ?? {},
});

export function sessionFrom(r: ClaimedFlowSession, v: FlowVersionData): FlowSession {
  return {
    id: r.id, org: r.org, flowId: r.flowId, flowName: v.flowName, versionId: r.versionId, version: v.version, graph: v.graph, settings: v.settings,
    status: r.status, node: r.node, wait: r.wait as WaitState | null, vars: r.vars, outputs: r.outputs, counters: toCounters(r.counters), event: r.event,
    startedAt: r.startedAt.getTime(), attempts: r.attempts, depth: r.depth, triggerKind: r.triggerKind, detail: null, error: null,
    conversationId: r.conversationId, customerId: r.customerId, orderId: r.orderId, waId: r.waId, parentSessionId: r.parentSessionId, parentNode: r.parentNode,
  };
}

/** Converte o item da caixa de entrada no que acorda o bloco. */
export function inboundOf(item: { kind: string; payload: Record<string, unknown> } | null): Inbound | null {
  if (!item) return null;
  const p = item.payload;
  if (item.kind === 'reply') return { kind: 'reply', id: Number(p.messageId ?? 0), text: String(p.text ?? ''), replyId: (p.replyId as string) ?? null, msgKind: String(p.kind ?? 'text'), at: Date.parse(String(p.at ?? '')) || Date.now() };
  if (item.kind === 'resume') return { kind: 'resume' };
  if (p.event === 'subflow') return { kind: 'subflow', ok: p.ok === true, vars: (p.vars as Record<string, unknown>) ?? {} };
  const ev = Array.isArray(p.event) ? String(p.event[0] ?? '') : String(p.event ?? '');
  return { kind: 'event', event: ev, data: (p.data as Record<string, unknown>) ?? {} };
}

/** Io real: banco, WhatsApp Cloud API, HTTP protegido e IA. */
export function realIo(deps: FlowDeps, lock: { id: string; token: string }, uploads: Map<string, Promise<string>>): FlowIo {
  const now = deps.now ?? Date.now; const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const cache = new Map<string, unknown>();
  let ctxData: Awaited<ReturnType<typeof flowContextData>> | null = null;
  const touch = async () => { if (!(await deps.run((tx) => flowLockTouch(tx, lock.id, lock.token)))) throw new LockLost(); };
  const actRef = (s: FlowSession) => ({ org: s.org, conversationId: s.conversationId, customerId: s.customerId, orderId: s.orderId, waId: s.waId, contactName: ctxData?.contact.name ?? '' });
  /** Ação interna como quem publicou; erro de permissão/regra vira erro permanente do bloco. */
  const asPublisher = async <T>(s: FlowSession, fn: (tx: Tx) => Promise<T>): Promise<T> => {
    const who = cache.get(`pub:${s.versionId}`) as string | undefined;
    if (!who) throw new FlowError('permanent', 'Versão sem autor de publicação.');
    try { return await deps.runAs(who, fn); }
    catch (e) {
      if (e instanceof DomainError) throw new FlowError('permanent', e.code === 'forbidden' ? `Quem publicou o fluxo não tem permissão: ${e.message}` : e.message);
      const pg = e as { code?: string; message?: string };
      if (pg.code === '42501') throw new FlowError('permanent', 'Quem publicou o fluxo não tem permissão para esta ação.');
      if (pg.code && /^(23|22|P0)/.test(pg.code)) throw new FlowError('permanent', String(pg.message ?? 'Dados inválidos.').slice(0, 300));
      if (e && typeof e === 'object' && 'issues' in e) throw new FlowError('permanent', 'Dados inválidos para esta ação (confira as variáveis do bloco).');
      throw new FlowError('transient', errText(e));
    }
  };
  const io: FlowIo = {
    simulated: false, now, random: Math.random, sleep,
    async context(s) {
      const d = await deps.run((tx) => flowContextData(tx, s.org, { conversationId: s.conversationId, customerId: s.customerId, orderId: s.orderId, waId: s.waId }));
      ctxData = d;
      if (!s.customerId && d.contact.customerId) s.customerId = d.contact.customerId;
      if (!s.waId && d.contact.waId) s.waId = d.contact.waId;
      const first = d.contact.name.trim().split(/\s+/)[0] ?? '';
      const win = !!d.conversation.lastInboundAt && d.conversation.lastInboundAt.getTime() > now() - 24 * 3_600_000;
      return {
        contact: { name: d.contact.name, first_name: first, phone: d.contact.phone, wa_id: d.contact.waId, tags: d.contact.tags, customer_id: d.contact.customerId },
        conversation: { id: d.conversation.id, status: d.conversation.status, is_new: s.event.new_conversation === true, assignee_id: d.conversation.assigneeId, assignee_name: d.conversation.assigneeName, window_open: win },
        channel: { type: s.conversationId ? 'whatsapp' : 'internal', phone_number_id: d.conversation.phoneNumberId ?? '', display: '' },
        user: { id: d.conversation.assigneeId, name: d.conversation.assigneeName },
        order: d.order ? { id: d.order.id, number: d.order.number, total: money(d.order.totalCents), total_cents: d.order.totalCents, commercial: d.order.commercial, logistics: d.order.logistics,
          financial: d.order.financial, tracking_code: d.order.trackingCode, carrier: d.order.carrier, items: d.order.items }
          : { id: null, number: '', total: '', total_cents: 0, commercial: '', logistics: '', financial: '', tracking_code: '', carrier: '', items: '' },
        payment: d.order ? { status: d.order.financial, received: money(d.order.receivedCents), to_receive: money(Math.max(0, d.order.totalCents - d.order.receivedCents)), method: d.order.method }
          : { status: '', received: '', to_receive: '', method: '' },
        crm: d.deal ? { deal_id: d.deal.id, stage: d.deal.stage, pipeline: d.deal.pipeline, value: money(d.deal.valueCents) } : { deal_id: null, stage: '', pipeline: '', value: '' },
        ownerId: d.contact.ownerId, windowOpen: win, lastInboundAt: d.conversation.lastInboundAt?.getTime() ?? null,
      };
    },
    async orgSettings(s) {
      const k = `os:${s.org}`;
      if (!cache.has(k)) cache.set(k, await deps.run((tx) => flowOrgSettings(tx, s.org)));
      return cache.get(k) as OrgFlowSettings;
    },
    async effect<T>(s: FlowSession, key: string, kind: string, run: (setRef: (ref: string) => Promise<void>) => Promise<T>, verify?: (ref: string) => Promise<'done' | 'failed' | 'unknown'>): Promise<T> {
      await touch();
      const b = await deps.run((tx) => flowEffectBegin(tx, s.org, s.id, key, kind));
      if (!b.fresh) {
        if (b.status === 'done') return b.result as T;
        let st: 'done' | 'failed' | 'unknown' = b.status === 'failed' ? 'failed' : 'unknown';
        if (st === 'unknown' && b.ref && verify) st = await verify(b.ref);
        if (st === 'done') { await deps.run((tx) => flowEffectSet(tx, s.id, key, 'done', null, b.result)); return b.result as T; }
        if (st === 'unknown') {
          await deps.run((tx) => flowEffectSet(tx, s.id, key, 'unknown', null, null));
          throw new FlowError('unknown', 'A ação anterior pode ter sido feita, mas não houve confirmação. Confira manualmente antes de repetir.');
        }
        // falhou antes: pode tentar de novo com segurança
        await deps.run((tx) => flowEffectSet(tx, s.id, key, 'pending', null, null));
      }
      try {
        const out = await run((ref) => deps.run((tx) => flowEffectSet(tx, s.id, key, 'pending', ref, null)));
        await deps.run((tx) => flowEffectSet(tx, s.id, key, 'done', null, out ?? null));
        return out;
      } catch (e) {
        if (e instanceof FlowError && e.kind === 'unknown') { await deps.run((tx) => flowEffectSet(tx, s.id, key, 'unknown', null, null)).catch(() => undefined); throw e; }
        await deps.run((tx) => flowEffectSet(tx, s.id, key, 'failed', null, { error: errText(e) })).catch(() => undefined);
        throw e;
      }
    },
    async send(s, key, m, typing, preview) {
      const d = ctxData;
      const phoneId = d?.conversation.phoneNumberId ?? null;
      const cfg = await deps.whatsapp(s.org, phoneId).catch(() => null);
      if (!cfg || !phoneId) throw new FlowError('permanent', 'WhatsApp não conectado (aguardando credenciais do número em Integrações).');
      const to = d?.contact.waId || s.waId;
      if (!to) throw new FlowError('permanent', 'Contato sem número de WhatsApp.');
      const f = deps.fetch;
      const kind = m.kind === 'media' ? m.media : m.kind === 'buttons' || m.kind === 'list' ? 'interactive' : m.kind;
      await io.effect(s, key, 'whatsapp', async (setRef) => {
        const mid = await deps.run((tx) => flowSendBegin(tx, s.org, s.conversationId!, kind, preview));
        await setRef(String(mid));
        try {
          let mediaId: string | null = null;
          if (m.kind === 'media') {
            const md = await deps.run((tx) => funnelMediaForSend(tx, m.mediaId, phoneId));
            if (!md) throw new FlowError('permanent', 'Arquivo apagado da biblioteca.');
            mediaId = md.waMediaId;
            if (!mediaId) {
              const k = `${m.mediaId}:${phoneId}`;
              let up = uploads.get(k);
              if (!up) {
                up = whatsapp.waUploadMedia(cfg, phoneId, md.data!, md.mime, md.fileName, f).then(async (wa) => { await deps.run((tx) => funnelMediaCache(tx, m.mediaId, phoneId, wa)); return wa; });
                up.catch(() => uploads.delete(k)); uploads.set(k, up);
              }
              mediaId = await up;
            }
            (m as { fileName?: string; voice?: boolean }).fileName = md.fileName; (m as { voice?: boolean }).voice = md.voice;
          }
          if (typing > 0 && d?.conversation.lastInboundWamid) {
            await whatsapp.waTyping(cfg, phoneId, d.conversation.lastInboundWamid, f).catch(() => undefined);
            await sleep(Math.min(typing, 25) * 1000);
            await touch();
          }
          const wamid = await sendWa(cfg, phoneId, to, m, mediaId, f);
          await deps.run((tx) => sendFinish(tx, s.org, mid, wamid, null));
          return { wamid };
        } catch (e) {
          await deps.run((tx) => sendFinish(tx, s.org, mid, null, errText(e))).catch(() => undefined);
          if (e instanceof whatsapp.WaApiError) {
            if (e.code === 190) await deps.run((tx) => integrationFailed(tx, s.org, 'whatsapp_cloud', e.message)).catch(() => undefined);
            throw new FlowError(e.permanent ? 'permanent' : 'transient', e.message);
          }
          throw e;
        }
      }, (ref) => deps.run((tx) => flowMessageOutcome(tx, Number(ref))));
    },
    suppressed: (s) => deps.run((tx) => flowIsSuppressed(tx, s.org, s.waId)),
    suppress: (s, reason) => deps.run((tx) => flowSuppress(tx, s.org, s.waId ?? '', reason)),
    sentToday: (s) => (s.conversationId ? deps.run((tx) => flowSentToday(tx, s.conversationId!)) : Promise.resolve(0)),
    async transfer(s, t) {
      if (!s.conversationId) throw new FlowError('permanent', 'Sem conversa para transferir.');
      await touch();
      return deps.run((tx) => flowTransfer(tx, s.org, s.conversationId!, t, s.flowName));
    },
    note: (s, text) => asPublisher(s, (tx) => flowActNote(tx, actRef(s), text)),
    async tag(s, tag, add) {
      const id = await asPublisher(s, (tx) => flowActTag(tx, actRef(s), tag, add));
      s.customerId = s.customerId ?? id;
    },
    closeConversation: (s) => asPublisher(s, (tx) => flowActClose(tx, actRef(s))),
    customerGet: (s) => asPublisher(s, (tx) => flowActCustomerGet(tx, actRef(s))),
    async customerUpdate(s, patch) { const id = await asPublisher(s, (tx) => flowActCustomerUpdate(tx, actRef(s), patch)); s.customerId = s.customerId ?? id; },
    orderGet: (s, which, number) => asPublisher(s, (tx) => flowActOrderGet(tx, actRef(s), which, number)),
    orderCreate: (s, key, items, confirm, note) => io.effect(s, key, 'order', () => asPublisher(s, (tx) => flowActOrderCreate(tx, actRef(s), items, confirm, note))),
    orderUpdate: (s, axis, to, note) => asPublisher(s, (tx) => flowActOrderUpdate(tx, actRef(s), axis, to, note)),
    crmStage: (s, stageId, title, create) => asPublisher(s, (tx) => flowActCrmStage(tx, actRef(s), stageId, title, create)),
    taskCreate: (s, key, t) => io.effect(s, key, 'task', async () => { await asPublisher(s, (tx) => flowActTask(tx, actRef(s), t)); return { ok: true }; }).then(() => undefined),
    async notifyUser(s, userId, title, body) {
      try { await deps.run((tx) => flowNotify(tx, s.org, userId, title, body, s.conversationId ? `/atendimentos/${s.conversationId}` : '/automacoes/execucoes')); }
      catch (e) { throw new FlowError('permanent', errText(e)); }
    },
    async http(s, key, r) {
      let headers: Record<string, string> = {};
      for (const h of r.headers) if (h.key.trim() && /^[A-Za-z0-9-]{1,100}$/.test(h.key.trim())) headers[h.key.trim()] = h.value.replace(/[\r\n]/g, ' ');
      if (r.body !== null) headers['content-type'] = headers['content-type'] ?? 'application/json';
      let allowed: string[] = [];
      if (r.credentialId) {
        const cred = await deps.run((tx) => flowCredentialSecret(tx, s.org, r.credentialId!));
        if (!cred) throw new FlowError('permanent', 'Credencial apagada: integração aguardando credenciais.');
        allowed = cred.allowedHosts;
        const ts = Math.floor(now() / 1000);
        if (r.sign || cred.kind === 'hmac') {
          if (cred.kind !== 'hmac') throw new FlowError('permanent', 'A credencial escolhida não é um segredo de assinatura (HMAC).');
          headers['x-nutra-timestamp'] = String(ts); headers['x-nutra-signature'] = `sha256=${signBody(cred.secret, r.body ?? '', ts)}`;
        } else if (cred.kind === 'bearer') headers.authorization = `Bearer ${cred.secret}`;
        else if (cred.kind === 'basic') headers.authorization = `Basic ${Buffer.from(cred.secret).toString('base64')}`;
        else if (cred.kind === 'header') headers = { ...headers, [cred.headerName || 'x-api-key']: cred.secret };
      }
      const idempotent = r.method === 'GET';
      const call = async () => {
        const res = await safeRequest({ method: r.method, url: r.url, headers: { ...headers, 'x-nutra-idempotency-key': `${s.id}:${key}` }, body: r.body, timeoutMs: r.timeoutMs, allowedHosts: allowed });
        let body: unknown = res.body;
        if (/json/i.test(res.contentType) || /^\s*[[{]/.test(res.body)) { try { body = JSON.parse(res.body); } catch { /* texto */ } }
        if (typeof body === 'string') body = body.slice(0, 20_000);
        return { status: res.status, body };
      };
      // GET pode repetir; escrita passa pelo livro-razão (tempo esgotado = resultado desconhecido, não repete sozinho)
      if (idempotent) return call();
      return io.effect(s, key, 'http', async () => {
        try { return await call(); }
        catch (e) {
          if (e instanceof FlowError && e.code === 'timeout') throw new FlowError('permanent', 'Tempo esgotado (o destino pode ter recebido: não será repetido).', 'timeout');
          throw e;
        }
      });
    },
    conversationText: (s) => (s.conversationId ? deps.run((tx) => flowConversationText(tx, s.conversationId!)) : Promise.resolve([])),
    agentGet: (s, id) => deps.run((tx) => flowAgent(tx, s.org, id)),
    knowledge: (s, ids) => deps.run((tx) => flowKnowledge(tx, s.org, ids)),
    async subflowStart(s, node, flowId) {
      try { return await deps.run((tx) => flowStartChild(tx, { id: s.id, org: s.org, conversationId: s.conversationId, customerId: s.customerId, orderId: s.orderId, waId: s.waId, depth: s.depth, event: s.event }, node, flowId)); }
      catch (e) { throw new FlowError('permanent', errText(e)); }
    },
    discardPending: (s, kind) => deps.run((tx) => flowInboxDiscard(tx, s.id, kind)),
    ai: deps.ai ?? missingAi,
  };
  return Object.assign(io, { __cache: cache });
}

const noAi = () => { throw new FlowError('permanent', 'IA aguardando credenciais: configure a chave da Anthropic no servidor.'); };
export const missingAi: FlowAi = { agent: noAi, classify: noAi, summarize: noAi, extract: noAi, knowledge: noAi };

async function sendWa(cfg: whatsapp.WaConfig, phoneId: string, to: string, m: OutMessage, mediaId: string | null, f?: typeof fetch): Promise<string> {
  switch (m.kind) {
    case 'text': return whatsapp.waSendText(cfg, phoneId, to, m.text.slice(0, 4096), f);
    case 'template': return whatsapp.waSendTemplate(cfg, phoneId, to, m.name, m.lang, m.params, f);
    case 'buttons': return whatsapp.waSendInteractive(cfg, phoneId, to, m.text, m.buttons, undefined, f);
    case 'list': return whatsapp.waSendPayload(cfg, phoneId, to, whatsapp.listPayload(m.text, m.button, m.rows), f);
    case 'media': {
      const x = m as typeof m & { fileName?: string; voice?: boolean };
      return whatsapp.waSendMedia(cfg, phoneId, to, m.media, mediaId!, { caption: m.caption, fileName: x.fileName, voice: x.voice }, f);
    }
  }
}

/** Processa as execuções com algo a fazer agora. Chamado depois do webhook e pela rotina de cada minuto. */
export async function runFlows(deps: FlowDeps, limit = 20): Promise<FlowRunResult> {
  const now = deps.now ?? Date.now;
  const result: FlowRunResult = { sessions: 0, failed: 0, started: 0 };
  result.started = await deps.run((tx) => flowScheduleDue(tx, now()));
  const claimed = await deps.run((tx) => flowClaim(tx, limit));
  const versions = new Map<string, Promise<FlowVersionData | null>>();
  const uploads = new Map<string, Promise<string>>();
  await Promise.all(claimed.map(async (r) => {
    result.sessions++;
    let v = versions.get(r.versionId);
    if (!v) { v = deps.run((tx) => flowVersionData(tx, r.versionId)); versions.set(r.versionId, v); }
    const ver = await v;
    if (!ver) { await deps.run((tx) => flowRelease(tx, r.id, r.lockToken)); return; }
    const s = sessionFrom(r, ver);
    const io = realIo(deps, { id: r.id, token: r.lockToken }, uploads);
    (io as unknown as { __cache: Map<string, unknown> }).__cache.set(`pub:${ver.versionId}`, ver.publishedBy);
    // fluxo pausado/arquivado: execuções em espera ficam como estão (sem disparar), exceto retomada manual
    const item = await deps.run((tx) => flowInboxNext(tx, r.id));
    let inbound = inboundOf(item);
    if (!inbound && r.status !== 'active' && r.wakeAt && r.wakeAt.getTime() <= now()) inbound = { kind: 'timeout' };
    if (ver.flowStatus === 'paused' && inbound?.kind !== 'resume' && r.status !== 'paused') {
      // pausar o fluxo segura as execuções: nada é enviado até reativar
      await deps.run((tx) => tx.query(`update public.flow_sessions set wake_at = now() + interval '5 minutes', locked_until = null, lock_token = null where id = $1 and lock_token = $2`, [r.id, r.lockToken]));
      return;
    }
    try {
      await advance(s, io, inbound, {
        budgetMs: deps.budgetMs ?? 40_000,
        persist: async (st, step, consumed) => {
          const ok = await deps.run((tx) => flowPersist(tx, { id: st.id, org: st.org, lockToken: r.lockToken, parentSessionId: st.parentSessionId, parentNode: st.parentNode },
            { status: st.status, node: st.node, wait: st.wait as Record<string, unknown> | null, vars: st.vars, outputs: st.outputs, counters: st.counters as Record<string, unknown>,
              wakeAt: wakeAtOf(st) !== null ? new Date(wakeAtOf(st)!) : null, attempts: st.attempts, detail: st.detail, error: st.error, customerId: st.customerId, orderId: st.orderId },
            step ? stepRow(step) : null, consumed && item ? item.id : null));
          if (!ok) throw new LockLost();
        },
      });
      if (s.status === 'failed') result.failed++;
    } catch (e) {
      if (e instanceof LockLost) return;
      console.error('[flows]', errText(e));
      result.failed++;
      await deps.run((tx) => tx.query(`update public.flow_sessions set wake_at = now() + interval '1 minute', detail = 'Erro interno: nova tentativa em 1 minuto', locked_until = null, lock_token = null
        where id = $1 and lock_token = $2`, [r.id, r.lockToken])).catch(() => undefined);
      return;
    }
    await deps.run((tx) => flowRelease(tx, r.id, r.lockToken)).catch(() => undefined);
  }));
  return result;
}

const stepRow = (s: StepRecord) => ({ nodeId: s.nodeId, nodeType: s.nodeType, status: s.status, port: s.port, input: s.input, output: s.output, error: s.error,
  durationMs: s.durationMs, tokensIn: s.usage.tokensIn, tokensOut: s.usage.tokensOut, costMicros: s.usage.costMicros });
