import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

/** Assinatura dos webhooks v2 da Paylog: X-Webhook-Signature: sha256=<hex HMAC-SHA256(segredo, corpo bruto)>. */
export function validPaylogSignature(raw: string, header: string | null, secret: string): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const got = header.slice(7).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(got)) return false;
  const want = createHmac('sha256', secret).update(raw).digest('hex');
  return timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(want, 'hex'));
}
