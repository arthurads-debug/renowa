import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Tx } from '@nutra/database';
import { afterpayApply, afterpayCredentials, afterpaySyncSave, afterpaySyncTargets, type AfterpayApplyInput } from '@nutra/domain';

/**
 * AfterPay (afterpaylog.com). Documentação oficial lida em 08/12/2026 (ver INTEGRATIONS.md):
 * - Webhook: POST JSON, X-Webhook-Event, X-Webhook-Signature: sha256=<hex HMAC-SHA256(segredo, corpo bruto)>, idempotency_key estável.
 * - API v1: Authorization: Bearer <token>; GET /api/v1/me; GET /api/v1/orders?updated_since&per_page&page
 *   (com updated_since, ordem crescente por updated_at e inclusivo: deduplicar pelo código). O formato da resposta não é
 *   documentado: a leitura aceita as variações comuns e, se não reconhecer, registra só os nomes dos campos (nunca valores).
 */
export const AFTERPAY_API = 'https://afterpaylog.com';
const PER_PAGE = 100;

export type ServiceRun = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
type Obj = Record<string, unknown>;
const o = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);

export function validAfterpaySignature(raw: string, header: string | null, secret: string): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const got = header.slice(7).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(got)) return false;
  const want = createHmac('sha256', secret).update(raw).digest('hex');
  return timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(want, 'hex'));
}

/** Situação: texto ("em_transito") ou objeto ({ value | key | slug | status }). */
const status = (v: unknown) => s(v) ?? s(o(v).value) ?? s(o(v).key) ?? s(o(v).slug) ?? s(o(v).status);
const when = (v: unknown) => { const t = s(v); return t && !Number.isNaN(Date.parse(t)) ? new Date(t) : null; };

/** Corpo do webhook → entrada de afterpay_apply. Sem pedido (teste do painel) ainda é registrado. */
export function webhookInput(p: Obj, headerEvent: string | null): AfterpayApplyInput | null {
  const event = (s(p.event) ?? s(headerEvent) ?? '').toLowerCase();
  const key = s(p.idempotency_key);
  if (!event || !key || key.length < 8) return null;
  const order = o(p.order); const tracking = o(p.tracking);
  return {
    key: key.slice(0, 100), status: event, order,
    extra: { tracking_code: s(p.tracking_code) ?? s(tracking.code), carrier: s(tracking.type) ?? s(p.carrier),
      payment_status: s(p.payment_status) ?? status(order.payment_status), label: s(p.event_status) ?? event },
    at: when(p.event_timestamp), quiet: false,
  };
}

export interface ListedOrder { input: AfterpayApplyInput; updatedAt: Date | null }

/** Página da listagem → pedidos; null quando o formato não é reconhecido. */
export function parseOrderPage(body: unknown): ListedOrder[] | null {
  const root = o(body);
  const list = Array.isArray(body) ? body : Array.isArray(root.data) ? root.data : Array.isArray(o(root.data).data) ? o(root.data).data as unknown[]
    : Array.isArray(root.orders) ? root.orders : null;
  if (!list) return null;
  const out: ListedOrder[] = [];
  for (const raw of list) {
    const r = o(raw); const code = s(r.code);
    if (!code) continue;
    const st = status(r.platform_status) ?? status(r.status) ?? '';
    // Listagem real (08/12/2026): client{name,email,document,phone_number}, product, offer{code,title,name},
    // amounts{original_price_cents,total_price_cents,amount_paid_cents,amount_discount_cents}, shipping{tracking_code,carrier}; sem endereço.
    const tracking = o(r.tracking); const shipping = o(r.shipping); const amounts = o(r.amounts);
    const c = Object.keys(o(r.customer)).length ? o(r.customer) : o(r.client);
    const customer = { ...c, phone: c.phone ?? c.phone_number ?? null };
    const offer = o(r.offer);
    const items = Array.isArray(r.items) ? r.items : Object.keys(o(r.product)).length ? [{
      product: r.product,
      offer: { code: offer.code ?? null, title: s(offer.title) ?? s(offer.name), price_cents: amounts.original_price_cents ?? amounts.total_price_cents ?? offer.price_cents ?? null,
        number_of_items: offer.number_of_items ?? null },
    }] : [];
    out.push({
      updatedAt: when(r.updated_at),
      input: {
        key: null, status: st.toLowerCase(),
        order: { ...r, code, customer, items, amount_total_cents: r.amount_total_cents ?? amounts.total_price_cents ?? r.total_cents ?? null },
        extra: { tracking_code: s(r.tracking_code) ?? s(tracking.code) ?? s(shipping.tracking_code), carrier: s(tracking.type) ?? s(shipping.carrier) ?? s(r.carrier),
          payment_status: status(r.payment_status), created_at: s(r.created_at), label: s(o(r.platform_status).label) ?? st },
        at: when(r.updated_at), quiet: false,
      },
    });
  }
  return out;
}

const keysOf = (v: unknown) => Object.keys(o(v)).slice(0, 12).join(', ') || (Array.isArray(v) ? 'lista' : typeof v);

async function getJson(f: typeof fetch, token: string, path: string): Promise<{ status: number; body: unknown }> {
  const res = await f(`${AFTERPAY_API}${path}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
  let body: unknown = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
}

const httpError = (st: number) => st === 401 ? 'A AfterPay recusou o token: gere um novo e cole de novo.'
  : st === 403 ? 'A AfterPay negou o acesso (confirme o e-mail da conta AfterPay ou as permissões do token).'
  : st === 429 ? 'A AfterPay pediu para esperar (limite de chamadas); tentamos de novo em alguns minutos.'
  : `A AfterPay respondeu com erro ${st}.`;

/**
 * Conferência pela API: na primeira vez traz o histórico em silêncio; depois, a cada ~10 minutos, pega o que mudou
 * (cobre avisos perdidos do webhook). Poucas páginas por rodada; o cursor é salvo e a próxima rodada continua.
 */
export async function syncAfterpay(run: ServiceRun, f: typeof fetch = fetch, maxPages = 5): Promise<{ orgs: number; applied: number; failed: number }> {
  const targets = await run((tx) => afterpaySyncTargets(tx));
  let applied = 0; let failed = 0;
  for (const t of targets) {
    const cred = await run((tx) => afterpayCredentials(tx, t.orgId));
    if (!cred?.apiToken) continue;
    let cursor = t.cursor; let page = t.page; let done = false; let account: string | null = null; let error: string | null = null;
    try {
      if (t.history) {
        const me = await getJson(f, cred.apiToken, '/api/v1/me');
        if (me.status !== 200) throw new Error(httpError(me.status));
        const m = o(o(me.body).data ?? me.body);
        account = s(m.name) ?? s(m.company_name) ?? s(m.code);
      }
      for (let i = 0; i < maxPages; i++) {
        const since = (cursor ?? new Date('2000-01-01T00:00:00Z')).toISOString();
        const q = new URLSearchParams({ updated_since: since, per_page: String(PER_PAGE), page: String(page) });
        const res = await getJson(f, cred.apiToken, `/api/v1/orders?${q}`);
        if (res.status !== 200) throw new Error(httpError(res.status));
        const orders = parseOrderPage(res.body);
        if (!orders) throw new Error(`Formato da listagem da AfterPay não reconhecido (campos: ${keysOf(res.body)}).`);
        let last: Date | null = null; let refused = 0;
        for (const it of orders) {
          try {
            const r = await run((tx) => afterpayApply(tx, t.orgId, { ...it.input, quiet: t.history }));
            if (r.startsWith('código')) refused++; else applied++;
          } catch (e) { failed++; console.error('[afterpay sync]', (e as Error).message); }
          if (it.updatedAt && (!last || it.updatedAt > last)) last = it.updatedAt;
        }
        // pedido recusado não passa em silêncio: o aviso aparece na tela e o histórico não é dado como concluído
        if (refused) throw new Error(`${refused} pedido(s) da AfterPay com código não reconhecido; avise o suporte do Nutra.`);
        if (orders.length < PER_PAGE) { done = true; if (last && (!cursor || last > cursor)) cursor = last; page = 1; break; }
        // página cheia: avança o cursor; se todos têm o mesmo horário, vai para a próxima página
        if (last && (!cursor || last > cursor)) { cursor = last; page = 1; } else page += 1;
      }
    } catch (e) { error = (e as Error).message.slice(0, 300); }
    await run((tx) => afterpaySyncSave(tx, t.orgId, { cursor, page, done: done && !error, account, error }));
  }
  return { orgs: targets.length, applied, failed };
}
