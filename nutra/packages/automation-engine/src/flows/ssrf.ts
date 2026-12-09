/**
 * Requisições HTTP dos fluxos com proteção contra SSRF:
 * - só https, sem usuário/senha na URL, portas 443/8443;
 * - nomes internos bloqueados (localhost, *.local, *.internal…);
 * - o endereço é conferido NA CONEXÃO (lookup próprio): IP privado, loopback, link-local, metadados de nuvem, CGNAT,
 *   multicast e IPv6 local são recusados, inclusive quando o DNS muda entre a checagem e a conexão (DNS rebinding);
 * - redirecionamentos seguidos à mão (até 3), cada um conferido de novo;
 * - resposta limitada a 1 MB e tempo limite por requisição.
 */
import { lookup as dnsLookup } from 'node:dns';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { createHmac } from 'node:crypto';
import { FlowError } from './types';

const BLOCKED_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain|metadata\.google\.internal)$/i;

function v4(ip: string): number[] | null {
  const p = ip.split('.').map(Number);
  return p.length === 4 && p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? p : null;
}
/** Endereços que um fluxo nunca pode alcançar. */
export function isPrivateAddress(ip: string): boolean {
  const lower = ip.toLowerCase().replace(/^\[|\]$/g, '');
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]!);
  const a = v4(lower);
  if (a) {
    const [x, y] = a as [number, number, number, number];
    return x === 0 || x === 10 || x === 127 || (x === 100 && y >= 64 && y <= 127) || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31)
      || (x === 192 && y === 168) || (x === 192 && y === 0) || (x === 198 && (y === 18 || y === 19)) || x >= 224;
  }
  if (isIP(lower) === 6) {
    return lower === '::' || lower === '::1' || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || /^ff/.test(lower) || lower.startsWith('64:ff9b:') || lower.startsWith('2001:db8');
  }
  return true; // não é IP: quem chama deve resolver antes
}

export function checkUrl(raw: string, allowedHosts: string[] = []): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new FlowError('permanent', 'Endereço inválido.'); }
  if (u.protocol !== 'https:') throw new FlowError('permanent', 'Só endereços https:// são permitidos.');
  if (u.username || u.password) throw new FlowError('permanent', 'Não coloque usuário e senha no endereço: use uma credencial.');
  if (u.port && !['443', '8443'].includes(u.port)) throw new FlowError('permanent', 'Porta não permitida (use 443).');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (BLOCKED_NAMES.test(host) || !host.includes('.') && !isIP(host)) throw new FlowError('permanent', 'Endereço interno bloqueado.');
  if (isIP(host) && isPrivateAddress(host)) throw new FlowError('permanent', 'Endereço de rede interna bloqueado.');
  if (allowedHosts.length && !allowedHosts.some((h) => host === h || host.endsWith(`.${h}`))) {
    throw new FlowError('permanent', `A credencial só pode ser usada em: ${allowedHosts.join(', ')}.`);
  }
  return u;
}

/** lookup que recusa endereço interno no momento da conexão. */
const safeLookup: typeof dnsLookup = ((hostname: string, options: unknown, cb: (err: NodeJS.ErrnoException | null, address?: string | { address: string; family: number }[], family?: number) => void) => {
  const opts = typeof options === 'object' && options ? options as { all?: boolean } : {};
  dnsLookup(hostname, { all: true }, (err, addrs) => {
    if (err) return cb(err);
    const list = addrs as { address: string; family: number }[];
    if (!list.length || list.some((a) => isPrivateAddress(a.address))) {
      const e = new Error('endereço de rede interna bloqueado') as NodeJS.ErrnoException; e.code = 'EBLOCKED';
      return cb(e);
    }
    if (opts.all) return cb(null, list);
    return cb(null, list[0]!.address, list[0]!.family);
  });
}) as typeof dnsLookup;

export interface SafeResponse { status: number; body: string; contentType: string }
const MAX_BYTES = 1_000_000;

function once(u: URL, method: string, headers: Record<string, string>, body: string | null, deadline: number): Promise<SafeResponse & { location: string | null }> {
  return new Promise((resolve, reject) => {
    const left = Math.max(1, deadline - Date.now());
    const req = httpsRequest(u, { method, headers: { 'user-agent': 'Nutra-Fluxos/1.0', ...headers, ...(body !== null ? { 'content-length': String(Buffer.byteLength(body)) } : {}) },
      lookup: safeLookup, timeout: left }, (res) => {
      const chunks: Buffer[] = []; let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_BYTES) { req.destroy(new FlowError('permanent', 'Resposta grande demais (limite de 1 MB).')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8'), contentType: String(res.headers['content-type'] ?? ''), location: (res.headers.location as string) ?? null }));
      res.on('error', reject);
    });
    const timer = setTimeout(() => req.destroy(new FlowError('permanent', 'Tempo esgotado.', 'timeout')), left);
    req.on('timeout', () => req.destroy(new FlowError('permanent', 'Tempo esgotado.', 'timeout')));
    req.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (e instanceof FlowError) return reject(e);
      if (e.code === 'EBLOCKED') return reject(new FlowError('permanent', 'Endereço de rede interna bloqueado.'));
      if (['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EPIPE'].includes(e.code ?? '')) return reject(new FlowError('transient', `Falha de rede (${e.code}).`, 'network'));
      reject(new FlowError('permanent', `Falha na requisição: ${e.message}`));
    });
    req.on('close', () => clearTimeout(timer));
    if (body !== null) req.write(body);
    req.end();
  });
}

export async function safeRequest(r: { method: string; url: string; headers: Record<string, string>; body: string | null; timeoutMs: number; allowedHosts?: string[] }): Promise<SafeResponse> {
  const deadline = Date.now() + r.timeoutMs;
  let u = checkUrl(r.url, r.allowedHosts);
  let method = r.method; let body = r.body;
  for (let hop = 0; hop <= 3; hop++) {
    const res = await once(u, method, r.headers, body, deadline);
    if (res.status >= 300 && res.status < 400 && res.location) {
      if (hop === 3) throw new FlowError('permanent', 'Redirecionamentos demais.');
      u = checkUrl(new URL(res.location, u).toString(), r.allowedHosts);
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method !== 'GET')) { method = 'GET'; body = null; }
      continue;
    }
    return { status: res.status, body: res.body, contentType: res.contentType };
  }
  throw new FlowError('permanent', 'Redirecionamentos demais.');
}

/** Assinatura dos webhooks enviados: HMAC-SHA256 de `timestamp.corpo`. */
export function signBody(secret: string, body: string, timestamp: number): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}
