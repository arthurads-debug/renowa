import { after } from 'next/server';
import { getDb, withService } from '@nutra/database';
import { drainEvents } from '@/lib/whatsapp';
import { paylogSecret } from '@/lib/env';
import { validPaylogSignature } from '@/lib/paylog';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const text = (body: string, status: number) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

type Obj = Record<string, unknown>;
const o = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const s = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : null);

/**
 * Webhook v2 da Paylog (documentação oficial lida em 2026-12-02, ver INTEGRATIONS.md): eventos order.* e shipment.*.
 * O endereço leva o id da organização; o segredo fica em PAYLOG_WEBHOOK_SECRET. Idempotente por idempotency_key.
 */
export async function POST(req: Request, { params }: { params: Promise<{ org: string }> }) {
  const secret = paylogSecret();
  if (!secret) return text('Aguardando credenciais', 503);
  const { org } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(org)) return text('not found', 404);
  const raw = await req.text();
  if (raw.length > 1_000_000) return text('payload too large', 413);
  if (!validPaylogSignature(raw, req.headers.get('x-webhook-signature'), secret)) return text('invalid signature', 401);
  let p: Obj;
  try { p = o(JSON.parse(raw)); } catch { return text('invalid json', 400); }
  const isTest = req.headers.get('x-webhook-test') === 'true';
  const event = isTest ? 'test' : s(p.event) ?? s(req.headers.get('x-webhook-event')) ?? '';
  const key = s(p.idempotency_key) ?? `${event}:${s(o(p.order).pedido_id) ?? ''}:${s(o(p.shipment).tracking_code) ?? ''}:${s(p.event_timestamp) ?? ''}`;
  if (!event || key.length < 8) return text('ignored', 200);
  const order = o(p.order); const ship = o(p.shipment);
  const ref = s(order.referencia_externa) ?? '';
  const at = s(ship.occurred_at) ?? s(p.event_timestamp);
  const when = at && !Number.isNaN(Date.parse(at)) ? new Date(at) : null;
  try {
    await withService(getDb(), async (tx) => {
      const exists = await tx.query('select 1 from public.organizations where id = $1 and not is_demo', [org]);
      if (!exists.rowCount) return;
      await tx.query('select public.paylog_apply($1,$2,$3,$4,$5,$6,$7,$8)', [org, key.slice(0, 100), event,
        ref.slice(0, 60), s(ship.tracking_code)?.slice(0, 40) ?? null, s(ship.carrier)?.slice(0, 60) ?? null,
        (s(p.event_label) ?? s(o(order.status).label) ?? event).slice(0, 300), when]);
    });
  } catch (e) {
    console.error('[paylog-webhook]', (e as Error).message);
    return text('error', 500);
  }
  after(() => drainEvents(2).catch((e) => console.error('[paylog drain]', (e as Error).message)));
  return text('ok', 200);
}
