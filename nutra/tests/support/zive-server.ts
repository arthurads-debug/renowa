// Imitação da ZiveChatz para testes: mesmo login (OAuth + PKCE) e mesmas respostas vistas em 28/12/2026
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';

export interface FakeTicket { id: number; connectionId: number; number: string; name: string; updatedAt: string; isGroup?: boolean; messages: { fromMe: boolean; body: string; createdAt: string }[] }
export async function startZive(tickets: FakeTicket[], port = 0) {
  const st = { tickets, down: false, calls: [] as string[], access: 'acesso-1-xxxxxxxxxxxxxxxx', refresh: 'renova-1-xxxxxxxxxxxxxxxx', n: 1, revoked: [] as string[], expiresIn: 3600, code: null as null | { challenge: string } };
  const srv = createServer(async (q, r) => {
    const u = new URL(q.url!, 'http://x'); let b = ''; for await (const c of q) b += c;
    const json = (s: number, v: unknown) => { r.statusCode = s; r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(v)); };
    if (st.down) return json(503, {});
    if (u.pathname === '/mcp-oauth/register') return json(201, { client_id: 'cliente-teste' });
    if (u.pathname === '/mcp-oauth/authorize') { st.code = { challenge: u.searchParams.get('code_challenge')! }; r.statusCode = 302; r.setHeader('location', `${u.searchParams.get('redirect_uri')}?code=codigo-ok&state=${u.searchParams.get('state')}`); return r.end(); }
    if (u.pathname === '/mcp-oauth/revoke') { st.revoked.push(new URLSearchParams(b).get('token')!); return json(200, {}); }
    if (u.pathname === '/mcp-oauth/token') {
      const f = new URLSearchParams(b);
      const good = f.get('grant_type') === 'refresh_token' ? f.get('refresh_token') === st.refresh
        : f.get('code') === 'codigo-ok' && st.code?.challenge === createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url');
      if (!good) return json(400, { error: 'invalid_grant' });
      st.n++; st.access = `acesso-${st.n}-xxxxxxxxxxxxxxxx`; st.refresh = `renova-${st.n}-xxxxxxxxxxxxxxxx`;
      return json(200, { access_token: st.access, refresh_token: st.refresh, expires_in: st.expiresIn, scope: 'read' });
    }
    if (u.pathname !== '/mcp') return json(404, {});
    if (q.headers.authorization !== `Bearer ${st.access}`) return json(401, {});
    const m = JSON.parse(b) as { id?: number; method: string; params?: { name: string; arguments: Record<string, number> } };
    if (m.id === undefined) { r.statusCode = 202; return r.end(); }
    const conn = (id: number) => ({ id, name: id === 3616 ? 'Clarissa' : 'SAMY', type: 'whatsapp' });
    const view = (t: FakeTicket) => ({ id: t.id, status: 'pending', channel: 'whatsapp', isGroup: t.isGroup ?? false, contact: { id: t.id, name: t.name, number: t.number, email: '' }, connection: conn(t.connectionId), createdAt: t.updatedAt, updatedAt: t.updatedAt });
    let out: unknown = { protocolVersion: '2025-06-18' };
    if (m.method === 'tools/call') {
      const { name, arguments: a } = m.params!; st.calls.push(name); let v: unknown;
      if (name === 'list_connections') v = { items: [{ ...conn(3616), status: 'CONNECTED', number: '559191783585' }, { ...conn(2969), status: 'CONNECTED', number: '559192600223' }] };
      else if (name === 'list_tickets') { const l = [...st.tickets].sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)); const s = ((a.page ?? 1) - 1) * 20; v = { items: l.slice(s, s + 20).map(view), page: a.page, count: l.length, hasMore: l.length > s + 20 }; }
      else if (name === 'get_conversation') { const t = st.tickets.find((x) => x.id === a.ticketId)!; v = { ticket: view(t), messageCount: t.messages.length, messages: t.messages.slice(-300) }; }
      else return json(200, { jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: 'proibido no teste' }] } });
      out = { content: [{ type: 'text', text: JSON.stringify(v) }] };
    }
    r.setHeader('content-type', 'text/event-stream'); r.setHeader('mcp-session-id', 'sessao'); r.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: out })}\n\n`);
  });
  await new Promise<void>((ok) => srv.listen(port, '127.0.0.1', ok));
  return { st, base: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, stop: () => new Promise((ok) => srv.close(ok)) };
}
