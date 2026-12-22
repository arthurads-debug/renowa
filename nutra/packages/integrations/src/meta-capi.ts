/**
 * API de Conversões da Meta para mensagens (anúncios que abrem conversa no WhatsApp).
 * Documentação oficial lida em 2026-12-06 (ver INTEGRATIONS.md):
 * - marketing-api/conversions-api/business-messaging ("Ads That Click to WhatsApp")
 * - graph-api/reference/whats-app-business-account/dataset
 *
 * - Conjunto de dados: POST /{waba_id}/dataset?access_token= → { id } (devolve o já ligado, se existir).
 * - Evento: POST /{dataset_id}/events?access_token= com
 *   { data: [{ event_name: "Purchase", event_time, action_source: "business_messaging", messaging_channel: "whatsapp",
 *              user_data: { whatsapp_business_account_id, ctwa_clid }, custom_data: { currency, value } }] }
 * - Permissões do token: whatsapp_business_management e whatsapp_business_manage_events (acesso avançado).
 * - A Meta não deduplica eventos de mensagens: quem envia garante um evento por venda.
 * - Etapas do pedido (lidas em 2026-12-07): OrderShipped, OrderDelivered, OrderCanceled e OrderReturned são eventos
 *   aceitos para business_messaging; currency/value só são exigidos no Purchase. Se qualquer event_time do lote tiver
 *   mais de 7 dias, a requisição inteira é recusada → enviamos um evento por requisição.
 */
import { createHash } from 'node:crypto';

export interface CapiConfig { token: string; version: string }
export interface CapiPurchase { wabaId: string; ctwaClid: string; valueCents: number; currency: string; eventTime: number }

export class CapiError extends Error {
  constructor(message: string, public readonly status: number, public readonly detail: string, public readonly retry: boolean) { super(message); }
}

const GRAPH = (v: string) => `https://graph.facebook.com/${v}`;

async function body(res: Response): Promise<Record<string, unknown>> {
  const t = await res.text();
  try { return JSON.parse(t) as Record<string, unknown>; } catch { return { raw: t.slice(0, 300) }; }
}

function fail(status: number, b: Record<string, unknown>, manual = false): never {
  const e = (b.error ?? {}) as Record<string, unknown>;
  const code = Number(e.code ?? 0);
  const limited = [4, 17, 32, 613, 80000, 80004].includes(code) || status >= 500;
  const msg = code === 190 ? 'O token do WhatsApp expirou ou foi removido.'
    : code === 200 || code === 10 || code === 3 ? 'O token do WhatsApp não tem a permissão whatsapp_business_manage_events.'
    : limited ? 'A Meta limitou as chamadas por agora; o envio tenta de novo.'
    : 'A Meta recusou o envio da venda.';
  if (manual && !limited) {
    throw new CapiError(code === 190 ? 'O código de acesso do Facebook não vale mais. Gere outro e cole em Tráfego › Conexões.'
      : [200, 10, 3, 100].includes(code) ? 'O Facebook não aceitou: confira se o número do conjunto de dados e o código de acesso são do mesmo lugar.' : 'O Facebook recusou o envio da venda.',
    status, `code ${code}: ${String(e.message ?? b.raw ?? '').slice(0, 300)}`, false);
  }
  throw new CapiError(msg, status, `code ${code}: ${String(e.message ?? b.raw ?? '').slice(0, 300)}`, limited);
}

/** Valor em reais com 2 casas, sem ponto flutuante acumulado (centavos inteiros → número). */
export const centsToValue = (c: number) => Math.round(c) / 100;

/** Corpo do evento de compra, exatamente no formato do guia. */
export function purchasePayload(p: CapiPurchase): Record<string, unknown> {
  return {
    data: [{
      event_name: 'Purchase',
      event_time: Math.floor(p.eventTime),
      action_source: 'business_messaging',
      messaging_channel: 'whatsapp',
      user_data: { whatsapp_business_account_id: p.wabaId, ctwa_clid: p.ctwaClid },
      custom_data: { currency: p.currency, value: centsToValue(p.valueCents) },
    }],
  };
}

export type CapiOrderEventName = 'OrderShipped' | 'OrderDelivered' | 'OrderCanceled' | 'OrderReturned';
export interface CapiOrderEvent { eventName: CapiOrderEventName; wabaId: string; ctwaClid: string; eventTime: number }

/** Corpo de uma etapa do pedido (sem valor: não é compra, para não somar receita duas vezes na Meta). */
export function orderEventPayload(p: CapiOrderEvent): Record<string, unknown> {
  return {
    data: [{
      event_name: p.eventName,
      event_time: Math.floor(p.eventTime),
      action_source: 'business_messaging',
      messaging_channel: 'whatsapp',
      user_data: { whatsapp_business_account_id: p.wabaId, ctwa_clid: p.ctwaClid },
    }],
  };
}

export async function capiDataset(cfg: CapiConfig, wabaId: string, f: typeof fetch = fetch): Promise<string> {
  const res = await f(`${GRAPH(cfg.version)}/${encodeURIComponent(wabaId)}/dataset?${new URLSearchParams({ access_token: cfg.token })}`,
    { method: 'POST', signal: AbortSignal.timeout(20_000) });
  const b = await body(res);
  if (!res.ok || !/^\d+$/.test(String(b.id ?? ''))) fail(res.status, b);
  return String(b.id);
}

export async function capiSendPurchase(cfg: CapiConfig, datasetId: string, p: CapiPurchase, f: typeof fetch = fetch): Promise<void> {
  await postEvents(cfg, datasetId, purchasePayload(p), f);
}

export async function capiSendOrderEvent(cfg: CapiConfig, datasetId: string, p: CapiOrderEvent, f: typeof fetch = fetch): Promise<void> {
  await postEvents(cfg, datasetId, orderEventPayload(p), f);
}

async function postEvents(cfg: CapiConfig, datasetId: string, payload: Record<string, unknown>, f: typeof fetch, manual = false): Promise<void> {
  const res = await f(`${GRAPH(cfg.version)}/${encodeURIComponent(datasetId)}/events?${new URLSearchParams({ access_token: cfg.token })}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(20_000),
  });
  const b = await body(res);
  if (!res.ok || b.error || (manual && b.events_received === 0)) fail(res.status, b, manual);
}

// ---------------------------------------------------------------------
// Envio manual da venda ao conjunto de dados (pixel) da empresa, sem o WhatsApp oficial.
// Documentação lida em 2026-12-21 (ver INTEGRATIONS.md): conversions-api/using-the-api, parameters/server-event,
// parameters/customer-information-parameters. O telefone vai só como SHA-256; a Meta tenta reconhecer a pessoa por ele.
// ---------------------------------------------------------------------
export interface ManualPurchase { orderId: string; phone: string; valueCents: number; currency: string; eventTime: number }

/** Telefone como a Meta pede: só dígitos, com código do país, sem zeros à esquerda → SHA-256 em hexadecimal. */
export const hashPhone = (phone: string) => createHash('sha256').update(phone.replace(/\D/g, '').replace(/^0+/, '')).digest('hex');

/** event_id fixo por pedido: se a mesma venda chegar duas vezes, a Meta fica só com a primeira. */
export function manualPurchasePayload(p: ManualPurchase): Record<string, unknown> {
  return {
    data: [{
      event_name: 'Purchase', event_time: Math.floor(p.eventTime), event_id: `nutra-${p.orderId}`, action_source: 'chat',
      user_data: { ph: [hashPhone(p.phone)] },
      custom_data: { currency: p.currency, value: centsToValue(p.valueCents), order_id: p.orderId },
    }],
  };
}

export async function capiSendManualPurchase(cfg: CapiConfig, datasetId: string, p: ManualPurchase, f: typeof fetch = fetch): Promise<void> {
  await postEvents(cfg, datasetId, manualPurchasePayload(p), f, true);
}

/** Nome do conjunto de dados. Código inválido (190) é erro; sem permissão de leitura devolve null (o teste de verdade é o primeiro envio). */
export async function capiDatasetName(cfg: CapiConfig, datasetId: string, f: typeof fetch = fetch): Promise<string | null> {
  const res = await f(`${GRAPH(cfg.version)}/${encodeURIComponent(datasetId)}?${new URLSearchParams({ fields: 'id,name', access_token: cfg.token })}`, { signal: AbortSignal.timeout(15_000) });
  const b = await body(res);
  if (Number(((b.error ?? {}) as Record<string, unknown>).code) === 190) fail(res.status, b, true);
  return res.ok && typeof b.name === 'string' ? b.name.slice(0, 200) : null;
}
