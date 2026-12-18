import type { Tx } from '@nutra/database';
import { log123Apply, log123CatalogSave, log123Claim, log123Mark, log123Result, log123Targets, type Log123Job, type Log123Outcome } from '@nutra/domain';

/**
 * 123log, API v1 (https://app.123log.com.br/api/docs/, lida em 18/12/2026; ver INTEGRATIONS.md).
 * Autenticação: Authorization: Api-Key <chave>. Sem webhook: a rotina envia a fila e consulta os envios abertos.
 */
export const LOG123_API = 'https://app.123log.com.br/api/v1';
export const LOG123_ORIGIN = 'Nutra';
export type ServiceRun = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
type Obj = Record<string, unknown>;
const o = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const digits = (v: unknown) => (s(v) ?? '').replace(/\D/g, '');
const decimal = (cents: number) => `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
const plain = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Pedido do Nutra → corpo do POST /pedidos/external. */
export function buildOrder(j: Log123Job): Obj {
  const a = j.address ?? {}; const c = j.customer!;
  const phone = digits(c.phone).replace(/^55(?=\d{10,11}$)/, '');
  return {
    order_number: j.number, origin: LOG123_ORIGIN, sale_type: 'standard', is_after_pay: j.after_pay === true,
    customer_name: c.name, customer_type: 'F',
    ...(c.email ? { customer_email: c.email } : {}), ...(phone ? { customer_phone: phone.slice(0, 20) } : {}), ...(c.cpf ? { customer_doc: c.cpf } : {}),
    customer_address: s(a.street), customer_number: s(a.number), ...(s(a.complement) ? { customer_complement: s(a.complement) } : {}),
    customer_district: s(a.district)?.slice(0, 100), customer_zipcode: digits(a.zip), customer_city: s(a.city)?.slice(0, 100), customer_state: s(a.state)?.toUpperCase(),
    total_value: decimal(j.total_cents ?? 0),
    ...(j.nfe ? { fiscal_document_type: 'nfe', fiscal_document_key: j.nfe } : {}),
    products: (j.items ?? []).map((i) => ({ code: i.code, name: i.name.slice(0, 255), price: decimal(i.unit_cents), quantity: String(i.quantity), total_amount: decimal(i.total_cents) })),
  };
}

/**
 * Situação do envio para o Nutra. "done" NÃO quer dizer entregue (a documentação ainda aceita suspender nesse status):
 * entrega só vem do evento da transportadora, e texto em dúvida fica só registrado no rastreio.
 */
export function shipmentTarget(status: string | null, event: string | null): string | null {
  if (status === 'returned') return 'returned';
  if (status !== 'expedited' && status !== 'done') return null;
  const t = plain(event ?? '');
  if (/remetente|devolu|devolvid/.test(t)) return 'returning';
  if (/\bnao\b|tentativa|ausente|insucesso/.test(t)) return 'in_transit';
  if (/saiu para entrega|em rota de entrega|saiu para o destinatario/.test(t)) return 'out_for_delivery';
  if (/aguardando retirada|disponivel para retirada/.test(t)) return 'awaiting_pickup';
  if (/^(objeto |pedido |encomenda |pacote )?(foi )?entregue( (ao|para o) (destinatario|cliente)| com sucesso)?[.!]?$/.test(t)) return 'delivered';
  if (/em transito|em transferencia|encaminhad/.test(t)) return 'in_transit';
  return 'posted';
}

/** Pedido consultado (GET /pedidos/external/{n}) → entrada de log123_apply. */
export function parseDetail(body: unknown): Obj {
  const b = o(body); const d = o(b.delivery); const e = o(d.last_event);
  const status = s(b.status); const event = s(e.description);
  const errors = Array.isArray(b.validation_errors) ? b.validation_errors.map((x) => s(o(x).description) ?? s(o(x).code)).filter(Boolean) : [];
  return {
    status, carrier: s(d.carrier), tracking_code: s(d.tracking_code), event, event_code: s(e.code), event_date: s(e.date),
    location: s(e.city) ? [s(e.city), s(e.state)].filter(Boolean).join('/') : s(e.location),
    problem: errors.length ? `A 123log apontou: ${errors.join('; ')}. Corrija no painel da 123log.` : status === 'validation_error' ? 'A 123log recusou os dados do pedido. Confira no painel da 123log.' : null,
    target: shipmentTarget(status, event),
  };
}

interface Reply { status: number; body: unknown }
class AuthError extends Error {}

async function call(f: typeof fetch, token: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<Reply> {
  const res = await f(`${LOG123_API}${path}`, {
    method: init.method ?? 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12_000),
    headers: { authorization: `Api-Key ${token}`, accept: 'application/json', ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  let body: unknown = null;
  try { body = await res.json(); } catch { body = null; }
  if (res.status === 401 || res.status === 403) throw new AuthError('A 123log recusou a chave da API: confira a chave no painel da 123log e cole de novo.');
  return { status: res.status, body };
}

/** Erros da API ({ campo: ["motivo"] } ou { detail }) em uma frase. */
export function errorText(r: Reply): string {
  const parts: string[] = [];
  const walk = (v: unknown, key: string) => {
    if (parts.length >= 5) return;
    if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, ['detail', 'non_field_errors', 'error', 'message'].includes(k) ? key : k));
    else if (s(v)) parts.push(key ? `${key}: ${s(v)}` : s(v)!);
  };
  walk(r.body, '');
  return (parts.join('; ') || `A 123log respondeu com erro ${r.status}.`).slice(0, 450);
}
const temporary = (st: number) => st === 408 || st === 429 || st >= 500;

/** Lista por cursor. A página pode vir como lista pura ou { results, next }; do "next" só se usa o cursor (a chave nunca sai do endereço oficial). */
async function listAll(f: typeof fetch, token: string, path: string): Promise<Obj[]> {
  const out: Obj[] = []; let cursor: string | null = null;
  for (let i = 0; i < 10; i++) {
    const q = new URLSearchParams({ page_size: '100', ...(cursor ? { cursor } : {}) });
    const r = await call(f, token, `${path}?${q}`);
    if (r.status !== 200) throw new Error(errorText(r));
    const list = Array.isArray(r.body) ? r.body : o(r.body).results;
    if (!Array.isArray(list)) throw new Error('A 123log respondeu num formato que o Nutra não reconhece.');
    out.push(...list.map(o));
    const next = s(o(r.body).next);
    cursor = next ? new URL(next, LOG123_API).searchParams.get('cursor') : null;
    if (!cursor) break;
  }
  return out;
}

async function syncCatalog(run: ServiceRun, org: string, token: string, f: typeof fetch) {
  const offers = (await listAll(f, token, '/ofertas/external')).map((x) => ({
    code: s(x.code), name: s(x.name), price_cents: Math.round(Number(x.price ?? 0) * 100) || 0,
    contents: Array.isArray(x.products) ? x.products.map((p) => `${s(o(p).quantity) ?? '?'}× ${s(o(p).name) ?? s(o(p).code)}`).join(', ') || null : null,
  })).filter((x) => x.code && x.name);
  const stock = (await listAll(f, token, '/produtos/external')).map((x) => ({ code: s(x.code), name: s(x.name), quantity: Math.trunc(Number(x.stock_quantity ?? 0)) || 0 })).filter((x) => x.code && x.name);
  await run((tx) => log123CatalogSave(tx, org, offers, stock));
}

async function sendOrder(f: typeof fetch, token: string, j: Log123Job): Promise<{ outcome: Log123Outcome; message: string | null }> {
  if (!j.items?.length || j.items.some((i) => !i.code)) return { outcome: 'error', message: 'Há produto sem oferta da 123log ligada (Integrações › 123log).' };
  const r = await call(f, token, '/pedidos/external', { method: 'POST', body: buildOrder(j) });
  if (r.status === 200 || r.status === 201) return { outcome: 'ok', message: null };
  if (r.status === 409) {
    // Já existe lá: é o nosso se uma tentativa anterior chegou sem resposta. Confere antes de assumir.
    const g = await call(f, token, `/pedidos/external/${encodeURIComponent(j.number)}`);
    if (g.status !== 200) return { outcome: 'retry', message: errorText(g) };
    const b = o(g.body);
    const same = s(b.origin) === LOG123_ORIGIN && Math.round(Number(b.total_amount) * 100) === Number(j.total_cents) && plain(s(b.customer_name) ?? '') === plain(j.customer!.name);
    return same ? { outcome: 'ok', message: null } : { outcome: 'error', message: `Já existe outro pedido com o número ${j.number} na 123log.` };
  }
  return { outcome: temporary(r.status) ? 'retry' : 'error', message: errorText(r) };
}

async function work(run: ServiceRun, f: typeof fetch, token: string, j: Log123Job) {
  const path = `/pedidos/external/${encodeURIComponent(j.number)}`;
  try {
    if (j.kind === 'send') {
      const r = await sendOrder(f, token, j);
      await run((tx) => log123Result(tx, j.id, 'send', r.outcome, r.message, r.outcome === 'ok' ? j.nfe : null));
    } else if (j.kind === 'suspend') {
      const r = await call(f, token, `${path}/suspender`, { method: 'POST', body: { suspended_reason: j.reason || 'Cancelado no Nutra' } });
      const outcome: Log123Outcome = r.status === 200 ? 'ok' : r.status === 404 ? 'absent' : temporary(r.status) ? 'retry' : 'error';
      await run((tx) => log123Result(tx, j.id, 'suspend', outcome, outcome === 'ok' ? null : errorText(r)));
    } else {
      if (j.nfe) {
        const n = await call(f, token, `${path}/nota-fiscal`, { method: 'POST', body: { fiscal_document_key: j.nfe, fiscal_document_type: 'nfe' } });
        await run((tx) => log123Result(tx, j.id, 'nfe', n.status === 200 ? 'ok' : temporary(n.status) ? 'retry' : 'error', n.status === 200 ? null : errorText(n), j.nfe));
      }
      const r = await call(f, token, path);
      if (r.status === 200) await run((tx) => log123Apply(tx, j.id, parseDetail(r.body)));
      else await run((tx) => log123Result(tx, j.id, 'check', 'retry', r.status === 404 ? 'O pedido não foi encontrado na 123log.' : null));
    }
  } catch (e) {
    const auth = e instanceof AuthError;
    await run((tx) => log123Result(tx, j.id, j.kind, 'retry', auth ? e.message : 'A 123log não respondeu; o Nutra tenta de novo sozinho.'));
    throw e;
  }
}

/** Rodada: catálogo (a cada 15 min), fila de envios/cancelamentos e consulta dos envios abertos, com limite de tempo. */
export async function syncLog123(run: ServiceRun, f: typeof fetch = fetch, opts: { org?: string; max?: number; budgetMs?: number; catalog?: boolean } = {}): Promise<{ orgs: number; done: number; failed: number }> {
  const end = Date.now() + (opts.budgetMs ?? 15_000);
  const targets = (await run((tx) => log123Targets(tx))).filter((t) => !opts.org || t.org === opts.org);
  let done = 0; let failed = 0;
  for (const t of targets) {
    let error: string | null = null; let spoke = false;
    try {
      for (let i = 0; i < (opts.max ?? 10) && Date.now() < end; i++) {
        const j = await run((tx) => log123Claim(tx, t.org));
        if (!j) break;
        await work(run, f, t.token, j); spoke = true; done++;
      }
      if ((t.catalogDue || opts.catalog) && Date.now() < end) { await syncCatalog(run, t.org, t.token, f); spoke = true; }
    } catch (e) {
      failed++;
      error = e instanceof AuthError || (e as Error).message.startsWith('A 123log') ? (e as Error).message : 'A 123log não respondeu agora; o Nutra tenta de novo sozinho.';
      console.error('[123log]', (e as Error).name);
    }
    if (error || spoke) await run((tx) => log123Mark(tx, t.org, error));
  }
  return { orgs: targets.length, done, failed };
}
