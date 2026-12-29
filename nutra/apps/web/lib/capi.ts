import 'server-only';
import { getDb, withService, type Tx } from '@nutra/database';
import { capiDatasetSave, capiOrderEventEnqueue, capiOrderEventPrepare, capiOrderEventResult, capiOrderEventTargets, capiPrepare, capiResult, capiRetryTargets, manualConversionPrepare, manualConversionResult, saleConversionTargets } from '@nutra/domain';
import type { InlineConsumer } from '@nutra/events/outbox';
import { metaAds, metaCapi, whatsapp } from '@nutra/integrations';
import { adsEnv } from './env';
import { waConfigFor } from './wa-config';

const MAX_AGE_S = 7 * 24 * 3600; // a atribuição pelo clique vale para interações dos últimos 7 dias

/**
 * Pedido confirmado → entra na fila de "compra para a Meta" (só se a conversa veio de um anúncio com ctwa_clid).
 * Aqui só grava; o envio pela internet acontece em sendPendingPurchases, fora da transação.
 */
export const capiConsumer: InlineConsumer = {
  name: 'meta-conversions',
  handles: (type) => type === 'order.commercial_status_changed',
  handler: async (tx, e) => {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    if (!e.organizationId || p.to !== 'confirmed' || typeof p.order_id !== 'string') return;
    await capiPrepare(tx, e.organizationId, p.order_id);
  },
};

const AXIS: Record<string, string> = {
  'order.logistics_status_changed': 'logistics', 'order.commercial_status_changed': 'commercial', 'order.financial_status_changed': 'financial',
};

/**
 * Etapas do pedido para a Meta: enviado (OrderShipped), entregue (OrderDelivered), cancelado/frustrado (OrderCanceled),
 * devolvido/estornado (OrderReturned). Só grava na fila; o banco decide se o pedido se qualifica.
 */
export const capiOrderEventsConsumer: InlineConsumer = {
  name: 'meta-order-events',
  handles: (type) => type in AXIS,
  handler: async (tx, e) => {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    if (!e.organizationId || typeof p.order_id !== 'string' || typeof p.to !== 'string') return;
    await capiOrderEventEnqueue(tx, e.organizationId, p.order_id, AXIS[e.type]!, p.to);
  },
};

/** Envia as compras pendentes (e as que aguardavam credenciais ou falharam), uma por pedido. */
export async function sendPendingPurchases(limit = 30): Promise<{ sent: number; waiting: number; failed: number }> {
  const db = getDb(); const run = <T,>(fn: (tx: Tx) => Promise<T>) => withService(db, fn);
  const out = { sent: 0, waiting: 0, failed: 0 };
  const targets = await run((tx) => capiRetryTargets(tx, limit));
  if (targets.length === 0) return out;
  const cfgs = new Map<string, whatsapp.WaConfig | null>();
  for (const t of targets) {
    if (!cfgs.has(t.org)) cfgs.set(t.org, await waConfigFor(t.org));
    const cfg = cfgs.get(t.org) ?? null;
    const p = await run((tx) => capiPrepare(tx, t.org, t.orderId));
    const set = (status: 'sent' | 'waiting' | 'failed' | 'skipped', reason: string | null) => run((tx) => capiResult(tx, t.org, t.orderId, status, reason));
    if (p.skip) { if (p.skip !== 'já enviado') await set('skipped', p.skip); continue; }
    if (!cfg) { await set('waiting', 'Aguardando a conexão do WhatsApp (Integrações › WhatsApp).'); out.waiting++; continue; }
    if (!p.wabaId) { await set('waiting', 'Conecte o número do WhatsApp em Integrações.'); out.waiting++; continue; }
    if (Date.now() / 1000 - (p.eventTime ?? 0) > MAX_AGE_S) { await set('skipped', 'Venda confirmada há mais de 7 dias.'); continue; }
    try {
      let dataset = p.datasetId;
      if (!dataset) {
        dataset = await metaCapi.capiDataset(cfg, p.wabaId);
        const d = dataset;
        await run((tx) => capiDatasetSave(tx, t.org, d));
      }
      await metaCapi.capiSendPurchase(cfg, dataset, { wabaId: p.wabaId, ctwaClid: p.ctwaClid!, valueCents: p.valueCents ?? 0, currency: 'BRL', eventTime: p.eventTime! });
      await set('sent', null); out.sent++;
    } catch (err) {
      const msg = err instanceof metaCapi.CapiError ? `${err.message} (${err.detail})` : String((err as Error)?.message ?? err);
      await set('failed', msg); out.failed++;
    }
  }
  return out;
}

/** Envia as etapas do pedido pendentes, uma por requisição, depois da compra do mesmo pedido. */
export async function sendPendingOrderEvents(limit = 30): Promise<{ sent: number; waiting: number; failed: number }> {
  const db = getDb(); const run = <T,>(fn: (tx: Tx) => Promise<T>) => withService(db, fn);
  const out = { sent: 0, waiting: 0, failed: 0 };
  const targets = await run((tx) => capiOrderEventTargets(tx, limit));
  if (targets.length === 0) return out;
  const cfgs = new Map<string, whatsapp.WaConfig | null>();
  for (const t of targets) {
    if (!cfgs.has(t.org)) cfgs.set(t.org, await waConfigFor(t.org));
    const cfg = cfgs.get(t.org) ?? null;
    const p = await run((tx) => capiOrderEventPrepare(tx, t.org, t.orderId, t.eventName));
    const set = (status: 'sent' | 'waiting' | 'failed' | 'skipped', reason: string | null) => run((tx) => capiOrderEventResult(tx, t.org, t.orderId, t.eventName, status, reason));
    if (p.skip) { if (p.skip !== 'já enviado') await set('skipped', p.skip); continue; }
    if (p.hold) { await set('waiting', p.hold); out.waiting++; continue; }
    if (!cfg) { await set('waiting', 'Aguardando a conexão do WhatsApp (Integrações › WhatsApp).'); out.waiting++; continue; }
    if (!p.wabaId || !p.datasetId) { await set('waiting', 'Conecte o número do WhatsApp em Integrações.'); out.waiting++; continue; }
    if (Date.now() / 1000 - (p.eventTime ?? 0) > MAX_AGE_S) { await set('skipped', 'Etapa aconteceu há mais de 7 dias.'); continue; }
    try {
      await metaCapi.capiSendOrderEvent(cfg, p.datasetId, { eventName: p.eventName!, wabaId: p.wabaId, ctwaClid: p.ctwaClid!, eventTime: p.eventTime! });
      await set('sent', null); out.sent++;
    } catch (err) {
      const msg = err instanceof metaCapi.CapiError ? `${err.message} (${err.detail})` : String((err as Error)?.message ?? err);
      await set('failed', msg); out.failed++;
    }
  }
  return out;
}

export const metaVersion = () => metaAds.META_VERSION(adsEnv().meta?.version);

/** Vendas confirmadas que vão sozinhas ao conjunto de dados, pelo telefone do cliente. Chamado a cada minuto. */
export async function sendConfirmedSales(limit = 10): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 };
  for (const t of await withService(getDb(), (tx) => saleConversionTargets(tx, limit))) {
    if (await sendManualPurchase(t.org, t.orderId) === null) out.sent++; else out.failed++;
  }
  return out;
}

/** Envia a venda reservada (pela rotina ou pelo botão do pedido, em startManualConversion). Devolve null se deu certo, ou o motivo. */
export async function sendManualPurchase(org: string, orderId: string): Promise<string | null> {
  const db = getDb(); const run = <T,>(fn: (tx: Tx) => Promise<T>) => withService(db, fn);
  const p = await run((tx) => manualConversionPrepare(tx, org, orderId));
  if (!p) return 'Não achei o envio desta venda. Tente de novo.';
  let why: string | null = null; let detail: string | null = null;
  try {
    await metaCapi.capiSendManualPurchase({ token: p.token, version: metaVersion() }, p.datasetId, { orderId, phone: p.phone, valueCents: p.valueCents, currency: 'BRL', eventTime: p.eventTime });
  } catch (err) {
    const api = err instanceof metaCapi.CapiError;
    why = api ? (err.retry ? 'O Facebook está limitando os envios agora. Tente de novo em alguns minutos.' : err.message) : 'Não consegui falar com o Facebook. Tente de novo: a venda não conta duas vezes.';
    detail = api ? `${why} (${err.detail})` : why;
    if (!api) console.error('[capi-manual]', (err as Error)?.name);
  }
  await run((tx) => manualConversionResult(tx, org, orderId, why === null, detail));
  return why;
}
