import { after } from 'next/server';
import { createHash, timingSafeEqual } from 'node:crypto';
import { getDb, withService } from '@nutra/database';
import { flowCredentialSecret, flowWebhookByToken, flowWebhookReceived } from '@nutra/domain';
import { flows } from '@nutra/automation-engine';
import { drainEvents } from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const text = (body: string, status: number) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
const TOLERANCE_S = 300;

/**
 * Webhook de entrada dos fluxos (gatilho "Webhook recebido").
 * Contrato (documentado na tela de Credenciais e em INTEGRATIONS.md):
 *   POST /nutra/api/webhooks/fluxos/<token>   corpo JSON (até 256 KB)
 *   x-nutra-timestamp: segundos Unix (tolerância de 5 min)
 *   x-nutra-signature: sha256=<hex de HMAC-SHA256(segredo, "<timestamp>.<corpo>")>
 *   x-nutra-delivery (opcional): id da entrega para não processar duas vezes
 * O segredo é uma credencial "Segredo de assinatura (HMAC)" guardada no Vault; o token sozinho não basta.
 */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const raw = await req.text();
  if (raw.length > 256_000) return text('payload too large', 413);
  const db = getDb();
  let hook: Awaited<ReturnType<typeof flowWebhookByToken>> = null;
  let secret: string | null = null;
  try {
    hook = await withService(db, (tx) => flowWebhookByToken(tx, token));
    if (hook) secret = (await withService(db, (tx) => flowCredentialSecret(tx, hook!.org, hook!.credentialId)))?.secret ?? null;
  } catch (e) { console.error('[fluxos-webhook]', (e as Error).message); return text('error', 500); }
  if (!hook) return text('not found', 404);
  if (!hook.enabled) return text('disabled', 410);
  if (!secret) return text('Aguardando credenciais', 503);

  const ts = Number(req.headers.get('x-nutra-timestamp') ?? '');
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > TOLERANCE_S) return text('invalid timestamp', 401);
  const got = (req.headers.get('x-nutra-signature') ?? '').replace(/^sha256=/, '');
  const want = flows.signBody(secret, raw, ts);
  if (got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) return text('invalid signature', 401);

  let body: Record<string, unknown>;
  try { const j = JSON.parse(raw || '{}'); body = j && typeof j === 'object' && !Array.isArray(j) ? j : { value: j }; } catch { return text('invalid json', 400); }
  const phone = String(body.wa_id ?? body.whatsapp ?? body.telefone ?? body.phone ?? '').replace(/\D/g, '');
  const waId = /^[0-9]{10,15}$/.test(phone) ? phone : null;
  const delivery = (req.headers.get('x-nutra-delivery') ?? '').slice(0, 100).replace(/[^\w.:-]/g, '') || createHash('sha256').update(`${ts}.${raw}`).digest('hex').slice(0, 40);
  try { await withService(db, (tx) => flowWebhookReceived(tx, hook!, body, waId, delivery)); }
  catch (e) { console.error('[fluxos-webhook]', (e as Error).message); return text('error', 500); }
  after(() => drainEvents(2).catch((e) => console.error('[fluxos-webhook drain]', (e as Error).message)));
  return text('ok', 202);
}
