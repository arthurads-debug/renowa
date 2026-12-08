import { after } from 'next/server';
import { getDb, withService } from '@nutra/database';
import { afterpayApply, afterpayCredentials } from '@nutra/domain';
import { drainEvents } from '@/lib/whatsapp';
import { validAfterpaySignature, webhookInput } from '@/lib/afterpay-core';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const text = (body: string, status: number) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

/**
 * Webhook de saída da AfterPay (docs /docs/webhooks, lidas em 08/12/2026; ver INTEGRATIONS.md).
 * O endereço leva o id da organização; o segredo do webhook fica no Vault dessa organização.
 * Responde rápido (a AfterPay espera 30 s e pausa o webhook após 3 falhas); idempotente por idempotency_key.
 */
export async function POST(req: Request, { params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(org)) return text('not found', 404);
  const raw = await req.text();
  if (raw.length > 1_000_000) return text('payload too large', 413);
  const db = getDb();
  let secret: string | null = null;
  try { secret = (await withService(db, (tx) => afterpayCredentials(tx, org)))?.webhookSecret ?? null; }
  catch (e) { console.error('[afterpay-webhook]', (e as Error).message); return text('error', 500); }
  if (!secret) return text('Aguardando credenciais', 503);
  if (!validAfterpaySignature(raw, req.headers.get('x-webhook-signature'), secret)) return text('invalid signature', 401);
  let p: Record<string, unknown>;
  try { const j = JSON.parse(raw); p = j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return text('invalid json', 400); }
  const input = webhookInput(p, req.headers.get('x-webhook-event'));
  if (!input) return text('ignored', 200);
  try { await withService(db, (tx) => afterpayApply(tx, org, input)); }
  catch (e) { console.error('[afterpay-webhook]', (e as Error).message); return text('error', 500); }
  // avisos para a equipe (notificações push) saem pela fila de sempre
  after(() => drainEvents(1).catch((e) => console.error('[afterpay drain]', (e as Error).message)));
  return text('ok', 200);
}
