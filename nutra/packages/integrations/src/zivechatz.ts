import { createHash, randomBytes } from 'node:crypto';

/**
 * ZiveChatz (plataforma de atendimento): leitura das conversas pelo servidor MCP deles, com login OAuth 2.1 (PKCE).
 * Lido e testado em 28/12/2026 (INTEGRATIONS.md). O escopo é "read", mas o servidor oferece também envio e edição:
 * por isso só as três consultas de READ_TOOLS passam por aqui. Limite deles: 60 chamadas por minuto.
 */
export const ZIVE_BASE = 'https://backend2.zivechatz.com.br';
export type ZiveFetch = typeof fetch;
export interface ZiveTokens { access: string; refresh: string | null; expiresAt: number }
export interface ZiveConnection { id: number; name: string; number: string | null; type: string; status: string | null }
export interface ZiveTicket { id: number; connectionId: number | null; isGroup: boolean; number: string; name: string | null; updatedAt: string }
export interface ZiveMessage { key: string; dir: 'in' | 'out'; kind: string; body: string; at: string }

/** `login`: o acesso acabou ou foi cancelado; só entrando de novo. */
export class ZiveError extends Error { constructor(message: string, public readonly login = false, public readonly detail = '') { super(message); } }
const DOWN = 'A ZiveChatz não respondeu. O Nutra tenta de novo sozinho.';
const LOGIN = 'O acesso à ZiveChatz terminou. Gere uma chave nova lá e cole aqui para continuar trazendo as conversas.';
const READ_TOOLS = ['list_connections', 'list_tickets', 'get_conversation'] as const;

const b64 = (n: number) => randomBytes(n).toString('base64url');
export const sha256 = (v: string) => createHash('sha256').update(v).digest('base64url');
export const newLogin = () => ({ state: b64(24), verifier: b64(48) });

async function http(f: ZiveFetch, url: string, init: RequestInit): Promise<Response> {
  try { return await f(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(20_000) }); } catch (e) { throw new ZiveError(DOWN, false, (e as Error).name); }
}
const form = (v: Record<string, string>): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(v).toString() });

/** Registra o Nutra no servidor de login deles (uma vez por endereço de volta). */
export async function register(redirectUri: string, base = ZIVE_BASE, f: ZiveFetch = fetch): Promise<string> {
  const r = await http(f, `${base}/mcp-oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    client_name: 'Renowa Nutra', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', scope: 'read' }) });
  const j = await r.json().catch(() => null) as { client_id?: unknown } | null;
  if (!r.ok || typeof j?.client_id !== 'string') throw new ZiveError('A ZiveChatz não aceitou iniciar o login. Tente de novo em alguns minutos.', false, `register ${r.status}`);
  return j.client_id;
}

export function authUrl(o: { clientId: string; redirectUri: string; state: string; verifier: string }, base = ZIVE_BASE): string {
  return `${base}/mcp-oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: o.clientId, redirect_uri: o.redirectUri, scope: 'read', state: o.state,
    code_challenge: sha256(o.verifier), code_challenge_method: 'S256', resource: `${base}/mcp` })}`;
}

async function token(body: Record<string, string>, base: string, f: ZiveFetch, old: string | null): Promise<ZiveTokens> {
  const r = await http(f, `${base}/mcp-oauth/token`, form({ ...body, resource: `${base}/mcp` }));
  const j = await r.json().catch(() => null) as Record<string, unknown> | null;
  if (r.status >= 500 || r.status === 429) throw new ZiveError(DOWN, false, `token ${r.status}`);
  if (!r.ok || typeof j?.access_token !== 'string') throw new ZiveError(LOGIN, true, `token ${r.status} ${String(j?.error ?? '')}`.slice(0, 80));
  return { access: j.access_token, refresh: typeof j.refresh_token === 'string' ? j.refresh_token : old, expiresAt: Date.now() + Math.max(60, Number(j.expires_in) || 3600) * 1000 };
}
export const exchangeCode = (o: { clientId: string; redirectUri: string; code: string; verifier: string }, base = ZIVE_BASE, f: ZiveFetch = fetch) =>
  token({ grant_type: 'authorization_code', client_id: o.clientId, redirect_uri: o.redirectUri, code: o.code, code_verifier: o.verifier }, base, f, null);
export function refreshTokens(clientId: string, t: ZiveTokens, base = ZIVE_BASE, f: ZiveFetch = fetch): Promise<ZiveTokens> {
  if (!t.refresh) return Promise.reject(new ZiveError(LOGIN, true, 'sem renovação'));
  return token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: t.refresh }, base, f, t.refresh);
}
/** Conexão pela chave manual (Integrações › Claude): vale até ser removida ou vencer lá; não há renovação automática. */
export const MANUAL = 'chave-manual';
export const manualTokens = (key: string): ZiveTokens => ({ access: key, refresh: null, expiresAt: Date.UTC(2100, 0, 1) });
/** Aceita só a chave ou o comando inteiro que a ZiveChatz mostra. */
export function readKey(raw: string): string | null {
  const v = raw.trim(); const k = /Bearer\s+([^\s"'\\]+)/i.exec(v)?.[1] ?? /"authorization_token"\s*:\s*"([^"]+)"/.exec(v)?.[1] ?? v;
  return /^[!-~]{16,2000}$/.test(k) && !/^https?:/i.test(k) ? k : null;
}
/** Cancela o acesso lá também; se falhar, o acesso já foi apagado do Nutra. */
export async function revoke(clientId: string, t: ZiveTokens, base = ZIVE_BASE, f: ZiveFetch = fetch): Promise<void> {
  if (clientId === MANUAL) return; // a chave manual se remove no painel deles
  for (const v of [t.refresh, t.access]) if (v) await http(f, `${base}/mcp-oauth/revoke`, form({ token: v, client_id: clientId })).catch(() => undefined);
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
const iso = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

export class ZiveClient {
  private session: string | null = null; private id = 0; calls = 0;
  constructor(private access: string, private base = ZIVE_BASE, private f: ZiveFetch = fetch) {}

  private async rpc(method: string, params: unknown, note = false): Promise<Record<string, unknown>> {
    this.calls++;
    const r = await http(this.f, `${this.base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${this.access}`,
      'mcp-protocol-version': '2025-06-18', ...(this.session ? { 'mcp-session-id': this.session } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', ...(note ? {} : { id: ++this.id }), method, params }) });
    this.session = r.headers.get('mcp-session-id') ?? this.session;
    const text = await r.text().catch(() => '');
    if (r.status === 401) throw new ZiveError(LOGIN, true, 'mcp 401');
    if (r.status === 403) throw new ZiveError('A ZiveChatz bloqueou a leitura. Confira lá, em Integrações, se as conexões de assistentes estão permitidas.', false, 'mcp 403');
    if (!r.ok) throw new ZiveError(DOWN, false, `mcp ${r.status}`);
    if (note) return {};
    // resposta em JSON ou em eventos (SSE): vale o último "data:"
    const raw = text.trimStart().startsWith('{') ? text : text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).at(-1) ?? '';
    let j: Record<string, unknown>;
    try { j = obj(JSON.parse(raw)); } catch { throw new ZiveError(DOWN, false, 'resposta ilegível'); }
    if (j.error) throw new ZiveError(DOWN, false, String(obj(j.error).message ?? '').slice(0, 120));
    return obj(j.result);
  }
  async start(): Promise<this> {
    await this.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'renowa-nutra', version: '1' } });
    await this.rpc('notifications/initialized', {}, true);
    return this;
  }
  private async read(name: (typeof READ_TOOLS)[number], args: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!READ_TOOLS.includes(name)) throw new Error('só leitura');
    const r = await this.rpc('tools/call', { name, arguments: args });
    const text = Array.isArray(r.content) ? r.content.map((c) => String(obj(c).text ?? '')).join('') : '';
    if (r.isError) throw new ZiveError(DOWN, false, text.slice(0, 120));
    if (r.structuredContent) return obj(r.structuredContent);
    try { return obj(JSON.parse(text)); } catch { throw new ZiveError(DOWN, false, 'conteúdo ilegível'); }
  }

  async connections(): Promise<ZiveConnection[]> {
    const r = await this.read('list_connections', {});
    return (Array.isArray(r.items) ? r.items : []).map(obj).filter((x) => Number.isSafeInteger(x.id) && (x.type === 'whatsapp' || x.type === 'waoficial'))
      .map((x) => ({ id: Number(x.id), name: String(x.name ?? x.id).slice(0, 120), number: str(x.number), type: String(x.type), status: str(x.status) }));
  }
  /** Atendimentos de todas as conexões que o login vê, do mais recente para o mais antigo. */
  async tickets(page: number): Promise<{ items: ZiveTicket[]; more: boolean }> {
    const r = await this.read('list_tickets', { page });
    if (!Array.isArray(r.items)) throw new ZiveError(DOWN, false, 'lista ausente');
    const items = r.items.map(obj).flatMap((x) => {
      const c = obj(x.contact); const at = iso(x.updatedAt);
      return Number.isSafeInteger(x.id) && at ? [{ id: Number(x.id), connectionId: Number(obj(x.connection).id) || null, isGroup: x.isGroup === true, number: String(c.number ?? '').replace(/\D/g, ''), name: str(c.name), updatedAt: at }] : [];
    });
    return { items, more: r.hasMore === true };
  }
  async messages(ticketId: number): Promise<ZiveMessage[]> {
    const r = await this.read('get_conversation', { ticketId, maxMessages: 300 });
    if (!Array.isArray(r.messages)) throw new ZiveError(DOWN, false, 'mensagens ausentes');
    return parseMessages(r.messages);
  }
}

const KINDS: Record<string, string> = { image: 'image', imagem: 'image', foto: 'image', audio: 'audio', ptt: 'audio', video: 'video', document: 'document', documento: 'document', arquivo: 'document',
  sticker: 'sticker', figurinha: 'sticker', location: 'location', localizacao: 'location', contact: 'contacts', contacts: 'contacts', contato: 'contacts', reaction: 'reaction', reacao: 'reaction' };
/** A ZiveChatz não manda o ID da mensagem: a chave é hora (ms) + lado + ordem entre iguais, que não muda de uma leitura para outra. */
export function parseMessages(list: unknown[]): ZiveMessage[] {
  const seen = new Map<string, number>();
  return list.map(obj).flatMap((m) => {
    const at = iso(m.createdAt); if (!at || typeof m.fromMe !== 'boolean') return [];
    const body = String(m.body ?? '').replaceAll('\u0000', '').slice(0, 4096);
    const mark = /^\[([^\]\s]{2,20})\]$/.exec(body.trim())?.[1]?.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const kind = mark ? KINDS[mark] ?? 'text' : 'text';
    const base = `${Date.parse(at)}:${m.fromMe ? 'o' : 'i'}`; const n = seen.get(base) ?? 0; seen.set(base, n + 1);
    return [{ key: n ? `${base}:${n}` : base, dir: m.fromMe ? 'out' as const : 'in' as const, kind, body: kind === 'text' ? body : '', at }];
  });
}
