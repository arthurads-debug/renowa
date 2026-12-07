import 'server-only';
import { getDb, withService, type Tx } from '@nutra/database';
import { capiDatasetSave, capiPrepare, capiResult, capiRetryTargets } from '@nutra/domain';
import type { InlineConsumer } from '@nutra/events/outbox';
import { metaCapi, whatsapp } from '@nutra/integrations';
import { whatsappEnv } from './env';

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

/** Envia as compras pendentes (e as que aguardavam credenciais ou falharam), uma por pedido. */
export async function sendPendingPurchases(limit = 30): Promise<{ sent: number; waiting: number; failed: number }> {
  const db = getDb(); const run = <T,>(fn: (tx: Tx) => Promise<T>) => withService(db, fn);
  const out = { sent: 0, waiting: 0, failed: 0 };
  const targets = await run((tx) => capiRetryTargets(tx, limit));
  if (targets.length === 0) return out;
  const env = whatsappEnv();
  const cfg = env ? { token: env.token, version: whatsapp.WA_VERSION(env.version) } : null;
  for (const t of targets) {
    const p = await run((tx) => capiPrepare(tx, t.org, t.orderId));
    const set = (status: 'sent' | 'waiting' | 'failed' | 'skipped', reason: string | null) => run((tx) => capiResult(tx, t.org, t.orderId, status, reason));
    if (p.skip) { if (p.skip !== 'já enviado') await set('skipped', p.skip); continue; }
    if (!cfg) { await set('waiting', 'Aguardando o token do WhatsApp no servidor (WHATSAPP_ACCESS_TOKEN).'); out.waiting++; continue; }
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
