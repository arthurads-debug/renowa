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
 */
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

function fail(status: number, b: Record<string, unknown>): never {
  const e = (b.error ?? {}) as Record<string, unknown>;
  const code = Number(e.code ?? 0);
  const limited = [4, 17, 32, 613, 80000, 80004].includes(code) || status >= 500;
  const msg = code === 190 ? 'O token do WhatsApp expirou ou foi removido.'
    : code === 200 || code === 10 || code === 3 ? 'O token do WhatsApp não tem a permissão whatsapp_business_manage_events.'
    : limited ? 'A Meta limitou as chamadas por agora; o envio tenta de novo.'
    : 'A Meta recusou o envio da venda.';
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

export async function capiDataset(cfg: CapiConfig, wabaId: string, f: typeof fetch = fetch): Promise<string> {
  const res = await f(`${GRAPH(cfg.version)}/${encodeURIComponent(wabaId)}/dataset?${new URLSearchParams({ access_token: cfg.token })}`,
    { method: 'POST', signal: AbortSignal.timeout(20_000) });
  const b = await body(res);
  if (!res.ok || !/^\d+$/.test(String(b.id ?? ''))) fail(res.status, b);
  return String(b.id);
}

export async function capiSendPurchase(cfg: CapiConfig, datasetId: string, p: CapiPurchase, f: typeof fetch = fetch): Promise<void> {
  const res = await f(`${GRAPH(cfg.version)}/${encodeURIComponent(datasetId)}/events?${new URLSearchParams({ access_token: cfg.token })}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(purchasePayload(p)), signal: AbortSignal.timeout(20_000),
  });
  const b = await body(res);
  if (!res.ok || b.error) fail(res.status, b);
}
