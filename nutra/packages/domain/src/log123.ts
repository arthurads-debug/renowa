import type { Tx } from '@nutra/database';
import { uuid } from '@nutra/validation';
import { requirePermission } from './access';
import { DomainError, guard } from './errors';

/**
 * 123log (fulfillment): API v1 lida em 18/12/2026 (ver INTEGRATIONS.md). A chave fica no Vault; a tela só sabe se existe.
 */
export interface Log123Status {
  hasToken: boolean; afterPay: boolean; autoSend: boolean; lastOkAt: Date | null; lastError: string | null; catalogAt: Date | null;
  open: number; queued: number; errors: number;
  /** Pedidos lançados direto na 123log que já estão no Nutra, última leitura e o que não deu para trazer. */
  imported: number; ordersAt: Date | null; historyDone: boolean; importIssue: string | null;
  /** Produtos do Nutra cujo saldo vem da 123log. */
  stockProducts: string[];
}
const date = (v: unknown) => (typeof v === 'string' ? new Date(v) : null);

export async function log123Status(tx: Tx, org: string): Promise<Log123Status> {
  const { rows } = await guard(tx.query<{ s: Record<string, unknown> }>('select public.log123_status($1) as s', [org]));
  const s = rows[0]!.s;
  return {
    hasToken: s.has_token === true, afterPay: s.after_pay === true, autoSend: s.auto_send === true, lastOkAt: date(s.last_ok_at),
    lastError: typeof s.last_error === 'string' ? s.last_error : null, catalogAt: date(s.catalog_at),
    open: Number(s.open ?? 0), queued: Number(s.queued ?? 0), errors: Number(s.errors ?? 0),
    imported: Number(s.imported ?? 0), ordersAt: date(s.orders_at), historyDone: s.history_done === true, importIssue: typeof s.import_issue === 'string' ? s.import_issue : null,
    stockProducts: Array.isArray(s.stock_products) ? s.stock_products as string[] : [],
  };
}

export async function log123Save(tx: Tx, org: string, token: string): Promise<void> {
  await requirePermission(tx, org, 'integrations.manage');
  await guard(tx.query('select public.log123_save($1,$2)', [org, token]));
}
export async function log123Options(tx: Tx, org: string, o: { afterPay: boolean; autoSend: boolean }): Promise<void> {
  await requirePermission(tx, org, 'integrations.manage');
  await guard(tx.query('select public.log123_options($1,$2,$3)', [org, o.afterPay, o.autoSend]));
}
export async function log123Disconnect(tx: Tx, org: string): Promise<void> {
  await requirePermission(tx, org, 'integrations.manage');
  await guard(tx.query('select public.log123_disconnect($1)', [org]));
}

export interface Log123Catalog {
  offers: { code: string; name: string; contents: string | null }[];
  stock: { code: string; name: string; quantity: number }[];
  items: { kind: 'product' | 'kit'; id: string; name: string; sku: string; offerCode: string | null;
    /** Kit sem oferta própria cujos produtos estão todos ligados: vai pelos produtos. */ byProducts: boolean }[];
}
/** Produtos e kits ativos do Nutra (fora os criados pela AfterPay) com a oferta ligada, as ofertas e o estoque de lá. */
export async function log123Catalog(tx: Tx, org: string): Promise<Log123Catalog> {
  await requirePermission(tx, org, 'integrations.read');
  const offers = (await tx.query('select code, name, contents from public.log123_offers where organization_id = $1 order by name', [org])).rows;
  const stock = (await tx.query('select code, name, quantity from public.log123_stock where organization_id = $1 order by name', [org])).rows;
  const items = (await tx.query(`
    select 'product' as kind, p.id, p.name, p.sku, m.offer_code, false as by_products from public.products p
      left join public.log123_items m on m.organization_id = p.organization_id and m.product_id = p.id where p.organization_id = $1 and p.active
    union all
    select 'kit', k.id, k.name, k.sku, m.offer_code,
        exists (select 1 from public.kit_items x where x.kit_id = k.id) and not exists (select 1 from public.kit_items x where x.kit_id = k.id
          and not exists (select 1 from public.log123_items y where y.organization_id = $1 and y.product_id = x.product_id)) from public.kits k
      left join public.log123_items m on m.organization_id = k.organization_id and m.kit_id = k.id where k.organization_id = $1 and k.active
    order by 3`, [org])).rows;
  return {
    offers: offers.map((r) => ({ code: r.code, name: r.name, contents: r.contents })),
    stock: stock.map((r) => ({ code: r.code, name: r.name, quantity: Number(r.quantity) })),
    items: items.map((r) => ({ kind: r.kind, id: r.id, name: r.name, sku: r.sku, offerCode: r.offer_code, byProducts: r.by_products })),
  };
}

export async function log123Map(tx: Tx, org: string, kind: string, id: string, code: string | null): Promise<void> {
  await requirePermission(tx, org, 'integrations.manage');
  if (kind !== 'product' && kind !== 'kit') throw new DomainError('invalid', 'Produto inválido.');
  uuid.parse(id);
  await guard(tx.query('select public.log123_map($1,$2,$3,$4)', [org, kind === 'product' ? id : null, kind === 'kit' ? id : null, code]));
}

export interface Log123Shipment { number: string; status: string; remoteStatus: string | null; message: string | null; sentAt: Date | null; checkedAt: Date | null; nfe: boolean }
export async function log123Shipment(tx: Tx, org: string, orderId: string): Promise<Log123Shipment | null> {
  uuid.parse(orderId);
  const r = (await tx.query(`select remote_number, status, remote_status, message, sent_at, checked_at, nfe_key is not null as nfe
      from public.log123_shipments where organization_id = $1 and order_id = $2`, [org, orderId])).rows[0];
  return r ? { number: r.remote_number, status: r.status, remoteStatus: r.remote_status, message: r.message, sentAt: r.sent_at, checkedAt: r.checked_at, nfe: r.nfe } : null;
}

export async function log123Send(tx: Tx, org: string, orderId: string): Promise<void> {
  await guard(tx.query('select public.log123_send($1,$2)', [org, uuid.parse(orderId)]));
}
export async function log123Suspend(tx: Tx, org: string, orderId: string, reason: string): Promise<void> {
  await guard(tx.query('select public.log123_suspend($1,$2,$3)', [org, uuid.parse(orderId), reason]));
}

// --- Somente serviço (rotina): o banco recusa outros papéis ---
export interface Log123Target { org: string; token: string; catalogDue: boolean; history: boolean }
export async function log123Targets(tx: Tx): Promise<Log123Target[]> {
  return (await tx.query('select * from public.log123_targets()')).rows.map((r) => ({ org: r.organization_id, token: r.token, catalogDue: r.catalog_due, history: r.history }));
}
export interface Log123Job {
  id: string; kind: 'send' | 'suspend' | 'check'; number: string; attempts: number; nfe: string | null; reason?: string | null;
  after_pay?: boolean; total_cents?: number; address?: Record<string, string | null>;
  customer?: { name: string; phone: string | null; email: string | null; cpf: string | null };
  items?: { code: string | null; name: string; quantity: number; total_cents: number }[];
}
export async function log123Claim(tx: Tx, org: string): Promise<Log123Job | null> {
  return (await tx.query<{ j: Log123Job }>('select j from public.log123_claim($1, 1) j', [org])).rows[0]?.j ?? null;
}
export async function log123Mark(tx: Tx, org: string, error: string | null): Promise<void> {
  await tx.query('select public.log123_mark($1,$2)', [org, error]);
}
export async function log123CatalogSave(tx: Tx, org: string, offers: unknown[], stock: unknown[]): Promise<void> {
  await tx.query('select public.log123_catalog_save($1,$2,$3)', [org, JSON.stringify(offers), JSON.stringify(stock)]);
}
export type Log123Outcome = 'ok' | 'retry' | 'error' | 'absent';
export async function log123Result(tx: Tx, id: string, kind: string, outcome: Log123Outcome, message: string | null, nfe: string | null = null): Promise<void> {
  await tx.query('select public.log123_result($1,$2,$3,$4,$5)', [id, kind, outcome, message, nfe]);
}
export async function log123Apply(tx: Tx, id: string, p: Record<string, unknown>): Promise<void> {
  await tx.query('select public.log123_apply($1,$2)', [id, JSON.stringify(p)]);
}
/** Dos números informados, os que o Nutra ainda não tem. */
export async function log123Unknown(tx: Tx, org: string, numbers: string[]): Promise<string[]> {
  return (await tx.query<{ n: string }>('select n from public.log123_unknown($1,$2) n', [org, numbers])).rows.map((r) => r.n);
}
export async function log123ApplyList(tx: Tx, org: string, list: Record<string, unknown>[]): Promise<void> {
  await tx.query('select public.log123_apply_list($1,$2)', [org, JSON.stringify(list)]);
}
export async function log123Import(tx: Tx, org: string, p: Record<string, unknown>, quiet: boolean): Promise<string> {
  return (await tx.query<{ r: string }>('select public.log123_import($1,$2,$3) r', [org, JSON.stringify(p), quiet])).rows[0]!.r;
}
/** Avisa a gestão e quem vendeu sobre pedido sem código de rastreio no 2º dia útil depois da venda. Devolve quantos avisos saíram. */
export async function trackingWatch(tx: Tx, now?: Date): Promise<number> {
  const { rows } = await (now ? tx.query<{ n: number }>('select public.tracking_watch($1::timestamptz) as n', [now.toISOString()]) : tx.query<{ n: number }>('select public.tracking_watch() as n'));
  return Number(rows[0]?.n ?? 0);
}
export async function log123OrdersDone(tx: Tx, org: string, history: boolean, issue: string | null): Promise<void> {
  await tx.query('select public.log123_orders_done($1,$2,$3)', [org, history, issue]);
}
