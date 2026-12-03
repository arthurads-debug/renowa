/**
 * Segredos de integração (tokens OAuth) cifrados com AES-256-GCM usando NUTRA_SECRETS_KEY (32 bytes, base64 ou hex).
 * Formato: "v1.<iv>.<tag>.<cifra>" em base64url. A chave nunca vai ao banco nem ao navegador.
 * O mesmo segredo deriva (HKDF) a chave que assina o "state" do OAuth.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

export function parseKey(raw: string | undefined | null): Buffer | null {
  const v = (raw ?? '').trim();
  if (!v) return null;
  const b = /^[0-9a-fA-F]{64}$/.test(v) ? Buffer.from(v, 'hex') : Buffer.from(v.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  return b.length === 32 ? b : null;
}

const b64 = (b: Buffer) => b.toString('base64url');

export function encryptSecret(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', b64(iv), b64(c.getAuthTag()), b64(ct)].join('.');
}

export function decryptSecret(box: string, key: Buffer): string {
  const [v, iv, tag, ct] = box.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('segredo em formato desconhecido');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

const stateKey = (key: Buffer) => Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), 'nutra-oauth-state', 32));

/** Valor assinado e com validade (state do OAuth). */
export function signState(payload: Record<string, unknown>, key: Buffer): string {
  const body = b64(Buffer.from(JSON.stringify(payload)));
  return `${body}.${b64(createHmac('sha256', stateKey(key)).update(body).digest())}`;
}

export function verifyState<T extends { exp: number }>(token: string | null | undefined, key: Buffer, now = Date.now()): T | null {
  if (!token || token.length > 4000) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const want = createHmac('sha256', stateKey(key)).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const v = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
    return typeof v.exp === 'number' && v.exp > now ? v : null;
  } catch { return null; }
}
