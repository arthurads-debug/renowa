import type { Tx } from '@nutra/database';
import { invoiceCancelInput, invoiceInput } from '@nutra/validation';
import { requirePermission } from './access';
import { forbidden, guard } from './errors';

export interface InvoiceRow { id: string; orderId: string; orderNumber: number; customerName: string; number: number; series: number; accessKey: string | null; issuedOn: string; amountCents: number; pdfUrl: string | null; nfeId: string | null; status: 'issued' | 'canceled'; cancelReason: string | null; createdAt: Date }
export interface OrderToInvoice { id: string; number: number; customerName: string; totalCents: number; confirmedAt: Date | null }

async function canRead(tx: Tx, org: string) {
  const { rows } = await tx.query<{ ok: boolean }>(`select private.has_permission($1,'invoices.manage') or private.has_permission($1,'finance.read') as ok`, [org]);
  if (!rows[0]?.ok) throw forbidden();
}

export async function listInvoices(tx: Tx, org: string, q = ''): Promise<InvoiceRow[]> {
  await canRead(tx, org);
  const qd = q.replace(/\D/g, '');
  const { rows } = await tx.query(`
    select i.*, o.number as order_number, c.name as customer_name,
           (select e.id from public.nfe_emissions e where e.invoice_id = i.id and e.danfe_path is not null limit 1) as nfe_id
      from public.invoices i join public.orders o on o.id = i.order_id join public.customers c on c.id = o.customer_id
     where i.organization_id = $1 and ($2 = '' or c.name ilike '%' || $2 || '%' or ($3 <> '' and (i.number::text = $3 or o.number::text = $3 or i.access_key like '%' || $3 || '%')))
     order by i.issued_on desc, i.created_at desc limit 300`, [org, q.trim(), qd]);
  return rows.map((r) => ({ id: r.id, orderId: r.order_id, orderNumber: Number(r.order_number), customerName: r.customer_name, number: Number(r.number), series: Number(r.series),
    accessKey: r.access_key, issuedOn: String(r.issued_on instanceof Date ? r.issued_on.toISOString().slice(0, 10) : r.issued_on), amountCents: Number(r.amount_cents),
    pdfUrl: r.pdf_url, nfeId: r.nfe_id ?? null, status: r.status, cancelReason: r.cancel_reason, createdAt: r.created_at }));
}

/** Pedidos confirmados (não cancelados) sem nota ativa. */
export async function ordersWithoutInvoice(tx: Tx, org: string, limit = 100): Promise<OrderToInvoice[]> {
  await canRead(tx, org);
  const { rows } = await tx.query(`
    select o.id, o.number, c.name, o.total_cents, o.confirmed_at
      from public.orders o join public.customers c on c.id = o.customer_id
     where o.organization_id = $1 and o.commercial_status = 'confirmed'
       and not exists (select 1 from public.invoices i where i.order_id = o.id and i.status = 'issued')
     order by o.created_at desc limit $2`, [org, limit]);
  return rows.map((r) => ({ id: r.id, number: Number(r.number), customerName: r.name, totalCents: Number(r.total_cents), confirmedAt: r.confirmed_at ?? null }));
}

export async function registerInvoice(tx: Tx, org: string, raw: unknown): Promise<string> {
  const i = invoiceInput.parse(raw);
  await requirePermission(tx, org, 'invoices.manage');
  const { rows } = await guard(tx.query<{ id: string }>('select public.invoice_register($1,$2,$3,$4,$5,$6,$7,$8) as id',
    [org, i.orderId, i.number, i.series, i.accessKey ?? null, i.issuedOn, i.amountCents ?? null, i.pdfUrl ?? null]));
  return rows[0]!.id;
}

export async function cancelInvoice(tx: Tx, org: string, raw: unknown): Promise<void> {
  const i = invoiceCancelInput.parse(raw);
  await requirePermission(tx, org, 'invoices.manage');
  await guard(tx.query('select public.invoice_cancel($1,$2,$3)', [org, i.invoiceId, i.reason]));
}
