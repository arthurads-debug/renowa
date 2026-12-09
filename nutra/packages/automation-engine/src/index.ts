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

/** Configuração do WhatsApp: fixa (testes) ou buscada por organização/número (token de cada número ou empresa, no cofre). */
export type WaSource = whatsapp.WaConfig | null | ((org: string, phoneNumberId?: string | null) => Promise<whatsapp.WaConfig | null>);
export const waFor = async (src: WaSource, org: string, phoneNumberId?: string | null) =>
  (typeof src === 'function' ? src(org, phoneNumberId).catch(() => null) : src);
export interface EngineDeps { whatsapp: WaSource }
interface OrgDeps { whatsapp: whatsapp.WaConfig | null; forPhone: (phoneNumberId: string) => Promise<whatsapp.WaConfig | null> }

/** Evento → gatilho da automação. */
export function triggerOf(e: DomainEvent): { trigger: AutomationTrigger; status: string | null; orderId: string | null; conversationId: string | null } | null {
  const p = e.payload as Record<string, unknown>;
  if (e.type === 'conversation.message_received' && p.new_conversation === true) return { trigger: 'conversation.new', status: null, orderId: null, conversationId: String(p.conversation_id) };
  if (e.type === 'order.commercial_status_changed' && p.to === 'confirmed') return { trigger: 'order.confirmed', status: 'confirmed', orderId: String(p.order_id), conversationId: null };
  if (e.type === 'order.logistics_status_changed') return { trigger: 'order.logistics', status: String(p.to), orderId: String(p.order_id), conversationId: null };
  if (e.type === 'order.financial_status_changed') return { trigger: 'order.financial', status: String(p.to), orderId: String(p.order_id), conversationId: null };
  return null;
}

/** Telefone do cliente com DDI (só dígitos): número brasileiro sem 55 ganha o 55. */
export function phoneDigits(raw: string | null | undefined): string | null {
  const d = (raw ?? '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) return `55${d}`;
  return d.length >= 12 && d.length <= 15 ? d : null;
}
/** +55 (11) 98765-4321 */
export function formatPhone(d: string | null): string {
  if (!d) return '';
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(d);
  return m ? `+55 (${m[1]}) ${m[2]}-${m[3]}` : `+${d}`;
}
function oneLineAddress(a: AutomationCtx['shipping_address']): string {
  if (!a?.street) return '';
  const zip = a.zip && /^\d{8}$/.test(a.zip) ? `${a.zip.slice(0, 5)}-${a.zip.slice(5)}` : a.zip;
  return [`${a.street}, ${a.number ?? 's/n'}${a.complement ? ` (${a.complement})` : ''}`, a.district, a.city && a.state ? `${a.city}/${a.state}` : a.city, zip ? `CEP ${zip}` : null]
    .filter(Boolean).join(' · ');
}

export function variables(c: AutomationCtx | null): Record<string, string> {
  const nome = (c?.customer_name ?? '').trim();
  const phone = phoneDigits(c?.wa_id ?? c?.customer_phone);
  const total = c?.total_cents != null ? Number(c.total_cents) : null;
  const got = c?.received_cents != null ? Number(c.received_cents) : null;
  return {
    nome, primeiro_nome: nome.split(/\s+/)[0] ?? '', pedido: c?.number ? `#${c.number}` : '', valor: total != null ? formatBRL(total) : '',
    rastreio: c?.tracking_code ?? '', transportadora: c?.carrier ?? '', vendedor: (c?.seller_name ?? '').trim(),
    telefone: formatPhone(phone), link_whatsapp: phone ? `https://wa.me/${phone}` : '', endereco: oneLineAddress(c?.shipping_address),
    itens: c?.items ?? '', recebido: got != null ? formatBRL(got) : '', a_receber: total != null ? formatBRL(Math.max(0, total - (got ?? 0))) : '',
  };
}

/**
 * Valor de variável de modelo do WhatsApp em uma linha só. Medida de cautela: a documentação lida não lista essa regra
 * (ver INTEGRATIONS.md), mas quebras de linha e espaços em sequência dentro de variáveis são recusados na prática.
 */
export function templateParam(v: string): string {
  return v.replace(/[\r\n\t]+/g, ' · ').replace(/ {2,}/g, ' ').trim() || '-';
}

/** Mensagem padrão para a atendente quando o pedido é entregue. */
export const SELLER_DELIVERED_MESSAGE = [
  '📦 Pedido {pedido} entregue!', '', 'Cliente: {nome}', 'WhatsApp: {telefone}', 'Endereço: {endereco}', '',
  'Itens: {itens}', 'Total: {valor} · já recebido: {recebido}', 'Falta receber: {a_receber}', '',
  'Toque para abrir a conversa e cobrar: {link_whatsapp}',
].join('\n');

/** Troca {nome}, {pedido}… pelos dados do pedido/atendimento. */
export function render(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\s*([a-z_]+)\s*\}/g, (m, k: string) => (k in vars ? vars[k]! : m)).trim();
}

async function runOne(tx: Tx, deps: OrgDeps, e: DomainEvent, a: Automation, t: NonNullable<ReturnType<typeof triggerOf>>): Promise<void> {
  const org = e.organizationId!;
  const ctx = await automationContext(tx, org, t.orderId, t.conversationId);
  const vars = variables(ctx);
  const log = (status: 'done' | 'skipped' | 'failed', detail: string | null, text = a.name, conv = t.conversationId ?? ctx?.conversation_id ?? null) =>
    automationRun(tx, org, { automationId: a.id, eventId: e.id, orderId: t.orderId, conversationId: conv, status, detail, text });

  if (a.action === 'whatsapp_seller') { await toSeller(deps, a, ctx, vars, log); return; }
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
  const cfg = (await deps.forPhone(ticket.phoneNumberId)) ?? deps.whatsapp;   // token do número da conversa
  try {
    const wamid = useTemplate
      ? await whatsapp.waSendTemplate(cfg, ticket.phoneNumberId, ticket.waId, a.templateName!, a.templateLang ?? 'pt_BR', params)
      : await whatsapp.waSendText(cfg, ticket.phoneNumberId, ticket.waId, text);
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

type Log = (status: 'done' | 'skipped' | 'failed', detail: string | null, text?: string) => Promise<unknown>;

/** Mensagem no WhatsApp da atendente do pedido (direto para o número dela, sem abrir conversa no atendimento). */
async function toSeller(deps: OrgDeps, a: Automation, ctx: AutomationCtx | null, vars: Record<string, string>, log: Log): Promise<void> {
  if (!deps.whatsapp) { await log('skipped', 'WhatsApp não conectado (falta o token no servidor).'); return; }
  if (!ctx?.phone_number_id) { await log('skipped', 'Número de WhatsApp da empresa não conectado.'); return; }
  const who = (ctx.seller_name ?? '').trim() || 'A vendedora';
  if (!ctx.seller_id) { await log('skipped', 'Pedido sem vendedora.'); return; }
  if (!ctx.seller_whatsapp) { await log('skipped', `${who} ainda não cadastrou o WhatsApp (Notificações › Receber no celular).`); return; }
  const text = a.message ? render(a.message, vars) : '';
  try {
    if (a.templateName) {
      const params = a.templateParams.map((k) => templateParam(vars[k] ?? ''));
      await whatsapp.waSendTemplate((await deps.forPhone(ctx.phone_number_id)) ?? deps.whatsapp, ctx.phone_number_id, ctx.seller_whatsapp, a.templateName, a.templateLang ?? 'pt_BR', params);
    } else {
      await whatsapp.waSendText((await deps.forPhone(ctx.phone_number_id)) ?? deps.whatsapp, ctx.phone_number_id, ctx.seller_whatsapp, text);
    }
    await log('done', null, `${a.name} → ${who}`);
  } catch (err) {
    if (!(err instanceof whatsapp.WaApiError) || !err.permanent) throw err;   // falha passageira: a fila tenta de novo
    const msg = err.code === 131047
      ? `${who} não escreveu para o número da empresa nas últimas 24 h, então o WhatsApp só aceita modelo aprovado: escolha um modelo nesta automação.`
      : err.message;
    await log('failed', msg);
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
      if (!list.length) return;
      const org = e.organizationId;
      const orgDeps: OrgDeps = { whatsapp: await waFor(deps.whatsapp, org), forPhone: (pid) => waFor(deps.whatsapp, org, pid) };
      for (const a of list) await runOne(tx, orgDeps, e, a, t);
    },
  };
}
export * from './funnel';
export * as flows from './flows';
