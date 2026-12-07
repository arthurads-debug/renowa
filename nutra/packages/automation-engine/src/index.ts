/**
 * Motor de automações: consome eventos do outbox e executa as automações da organização.
 * Idempotente: o consumidor roda uma vez por evento (processed_events) e cada automação registra
 * uma execução por evento (automation_runs, único por automação × evento).
 */
import type { Tx } from '@nutra/database';
import {
  automationContext, automationConversation, automationRun, automationTargets, conversationWindowOpen, DomainError, integrationFailed,
  sendBegin, sendFinish, type Automation, type AutomationCtx, type AutomationTrigger,
} from '@nutra/domain';
import type { DomainEvent } from '@nutra/events/catalog';
import type { InlineConsumer } from '@nutra/events/outbox';
import { whatsapp } from '@nutra/integrations';
import { formatBRL } from '@nutra/shared';

export interface EngineDeps { whatsapp: whatsapp.WaConfig | null }

/** Evento → gatilho da automação. */
export function triggerOf(e: DomainEvent): { trigger: AutomationTrigger; status: string | null; orderId: string | null; conversationId: string | null } | null {
  const p = e.payload as Record<string, unknown>;
  if (e.type === 'conversation.message_received' && p.new_conversation === true) return { trigger: 'conversation.new', status: null, orderId: null, conversationId: String(p.conversation_id) };
  if (e.type === 'order.commercial_status_changed' && p.to === 'confirmed') return { trigger: 'order.confirmed', status: 'confirmed', orderId: String(p.order_id), conversationId: null };
  if (e.type === 'order.logistics_status_changed') return { trigger: 'order.logistics', status: String(p.to), orderId: String(p.order_id), conversationId: null };
  if (e.type === 'order.financial_status_changed') return { trigger: 'order.financial', status: String(p.to), orderId: String(p.order_id), conversationId: null };
  return null;
}

export function variables(c: AutomationCtx | null): Record<string, string> {
  const nome = (c?.customer_name ?? '').trim();
  return {
    nome, primeiro_nome: nome.split(/\s+/)[0] ?? '', pedido: c?.number ? `#${c.number}` : '', valor: c?.total_cents != null ? formatBRL(Number(c.total_cents)) : '',
    rastreio: c?.tracking_code ?? '', transportadora: c?.carrier ?? '', vendedor: (c?.seller_name ?? '').trim(),
  };
}

/** Troca {nome}, {pedido}… pelos dados do pedido/atendimento. */
export function render(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\s*([a-z_]+)\s*\}/g, (m, k: string) => (k in vars ? vars[k]! : m)).trim();
}

async function runOne(tx: Tx, deps: EngineDeps, e: DomainEvent, a: Automation, t: NonNullable<ReturnType<typeof triggerOf>>): Promise<void> {
  const org = e.organizationId!;
  const ctx = await automationContext(tx, org, t.orderId, t.conversationId);
  const vars = variables(ctx);
  const log = (status: 'done' | 'skipped' | 'failed', detail: string | null, text = a.name, conv = t.conversationId ?? ctx?.conversation_id ?? null) =>
    automationRun(tx, org, { automationId: a.id, eventId: e.id, orderId: t.orderId, conversationId: conv, status, detail, text });

  if (a.action !== 'whatsapp') { await log('done', null, render(a.message ?? a.name, vars) || a.name); return; }

  if (!deps.whatsapp) { await log('skipped', 'WhatsApp não conectado (falta o token no servidor).'); return; }
  if (!ctx?.wa_id || !/^[0-9]{8,20}$/.test(ctx.wa_id)) { await log('skipped', 'Cliente sem telefone de WhatsApp.'); return; }
  const convId = ctx.conversation_id ?? await automationConversation(tx, org, ctx.wa_id, ctx.customer_name ?? null, ctx.customer_id ?? null);
  const open = await conversationWindowOpen(tx, org, convId);
  const text = a.message ? render(a.message, vars) : '';
  const useTemplate = !(open && text) && !!a.templateName;
  if (!useTemplate && !(open && text)) {
    await log('skipped', 'Passaram mais de 24 h desde a última mensagem do cliente: escolha um modelo aprovado nesta automação.', a.name, convId); return;
  }
  const params = a.templateParams.map((k) => vars[k] ?? '');
  const body = useTemplate ? `[Modelo ${a.templateName}] ${params.filter(Boolean).join(' · ')}`.trim() : text;
  let ticket;
  try { ticket = await sendBegin(tx, org, { conversationId: convId, body }, useTemplate ? 'template' : 'text'); }
  catch (err) { if (err instanceof DomainError) { await log('skipped', err.message, a.name, convId); return; } throw err; }
  try {
    const wamid = useTemplate
      ? await whatsapp.waSendTemplate(deps.whatsapp, ticket.phoneNumberId, ticket.waId, a.templateName!, a.templateLang ?? 'pt_BR', params)
      : await whatsapp.waSendText(deps.whatsapp, ticket.phoneNumberId, ticket.waId, text);
    await sendFinish(tx, org, ticket.messageId, wamid, null);
    await log('done', null, a.name, convId);
  } catch (err) {
    if (!(err instanceof whatsapp.WaApiError)) throw err;
    if (!err.permanent) throw err;                       // tenta de novo mais tarde (a fila desfaz o registro)
    await sendFinish(tx, org, ticket.messageId, null, err.message);
    if (err.code === 190) await integrationFailed(tx, org, 'whatsapp_cloud', err.message);
    await log('failed', err.message, a.name, convId);
  }
}

export function automationConsumer(deps: EngineDeps): InlineConsumer {
  return {
    name: 'automations',
    handles: (type) => type === 'conversation.message_received' || /^order\.(commercial|logistics|financial)_status_changed$/.test(type),
    handler: async (tx, e) => {
      if (!e.organizationId) return;
      const t = triggerOf(e);
      if (!t) return;
      const list = await automationTargets(tx, e.organizationId, t.trigger, t.status, e.occurredAt);
      for (const a of list) await runOne(tx, deps, e, a, t);
    },
  };
}
export * from './funnel';
