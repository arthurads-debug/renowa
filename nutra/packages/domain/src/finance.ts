import type { Tx } from '@nutra/database';
import {
  expenseInput, payableFilter, payableInput, payablePayInput, paymentFilter, periodInput, receivableFilter, reconcileInput, uuid,
} from '@nutra/validation';
import { requirePermission } from './access';
import { guard } from './errors';
import { checkPeriod, type Period } from './dashboards';

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const TZ = `(select timezone from public.organizations where id = $1)`;

/**
 * Data ("AAAA-MM-DD") ou data e hora locais da organização → timestamptz, no banco.
 * Só a data: hoje vira "agora"; dia passado vira meio-dia; dia futuro segue adiante e o banco recusa.
 */
const localPaidAt = (x: number) => `case when $${x}::text is null then null
  when length($${x}) = 10 and $${x}::date > (now() at time zone ${TZ})::date then ($${x} || 'T12:00')::timestamp at time zone ${TZ}
  when length($${x}) = 10 then least(now(), ($${x} || 'T12:00')::timestamp at time zone ${TZ})
  else $${x}::timestamp at time zone ${TZ} end`;

// =====================================================================
// Painel
// =====================================================================
export interface FinanceSummary {
  toReceiveCents: number; toReceiveDeliveredCents: number; overdueCents: number; overdueCount: number;
  /** Não pagos que estão voltando (ou voltaram) ao remetente: fora de "a receber". */
  returningCents: number; returningCount: number;
  receivedTodayCents: number; receivedMonthCents: number; paidMonthCents: number;
  payablesOpenCents: number; payablesOverdueCents: number; payablesOverdueCount: number; payablesNext7Cents: number;
  frustratedMonthCents: number; frustrationRate: number | null; unreconciledCount: number; unreconciledCents: number;
  byMethod: Record<string, number>; series: { day: string; in: number; out: number }[]; today: string; monthStart: string; periodEnd: string;
}

/** Painel do financeiro. Sem período: mês atual (série dos últimos 30 dias); com período, os números "do mês" valem para ele. */
export async function financeSummary(tx: Tx, org: string, period?: Period): Promise<FinanceSummary> {
  await requirePermission(tx, org, 'finance.read');
  const p = period ? checkPeriod(period) : null;
  const s = (await guard(p
    ? tx.query<{ s: Record<string, unknown> }>('select public.finance_summary($1, $2::date, $3::date) as s', [org, p.from, p.to])
    : tx.query<{ s: Record<string, unknown> }>('select public.finance_summary($1) as s', [org]))).rows[0]!.s;
  return {
    toReceiveCents: n(s.to_receive_cents), toReceiveDeliveredCents: n(s.to_receive_delivered_cents), returningCents: n(s.returning_cents), returningCount: n(s.returning_count), overdueCents: n(s.overdue_cents), overdueCount: n(s.overdue_count),
    receivedTodayCents: n(s.received_today_cents), receivedMonthCents: n(s.received_month_cents), paidMonthCents: n(s.paid_month_cents),
    payablesOpenCents: n(s.payables_open_cents), payablesOverdueCents: n(s.payables_overdue_cents), payablesOverdueCount: n(s.payables_overdue_count),
    payablesNext7Cents: n(s.payables_next7_cents), frustratedMonthCents: n(s.frustrated_month_cents),
    frustrationRate: s.frustration_rate === null ? null : Number(s.frustration_rate),
    unreconciledCount: n(s.unreconciled_count), unreconciledCents: n(s.unreconciled_cents),
    byMethod: Object.fromEntries(Object.entries((s.by_method ?? {}) as Record<string, unknown>).map(([k, v]) => [k, n(v)])),
    series: ((s.series ?? []) as { day: string; in: unknown; out: unknown }[]).map((p) => ({ day: p.day, in: n(p.in), out: n(p.out) })),
    today: String(s.today), monthStart: String(s.month_start), periodEnd: String(s.period_end ?? s.today),
  };
}

// =====================================================================
// Contas a receber (pedidos confirmados com saldo)
// =====================================================================
export interface ReceivableRow {
  id: string; number: number; customerName: string | null; customerPhone: string | null; externalCode: string | null; externalSource: string | null; logistics: string; financial: string;
  totalCents: number; receivedCents: number; balanceCents: number; confirmedAt: Date | null; deliveredAt: Date | null; daysSinceDelivery: number | null; paymentMethod: string | null;
}

export async function listReceivables(tx: Tx, org: string, raw: unknown = {}): Promise<{ rows: ReceivableRow[]; total: number; totalBalanceCents: number }> {
  const f = receivableFilter.parse(raw);
  await requirePermission(tx, org, 'finance.read');
  const q = f.q ? `%${f.q.toLowerCase()}%` : null;
  const { rows } = await guard(tx.query(`
    select o.id, o.number, c.name as customer_name, c.phone as customer_phone, o.external_code, o.external_source, o.logistics_status, o.financial_status, o.total_cents, o.received_cents,
           o.total_cents - o.received_cents as balance, o.payment_method, o.confirmed_at, o.delivered_at,
           case when o.delivered_at is null then null else floor(extract(epoch from now() - o.delivered_at) / 86400)::int end as days,
           count(*) over() as total, sum(o.total_cents - o.received_cents) over() as total_balance
      from public.orders o left join public.customers c on c.id = o.customer_id
     where o.organization_id = $1 and o.commercial_status = 'confirmed' and o.financial_status in ('to_receive', 'partially_received')
       -- voltando ao remetente fica fora de "a receber" e tem a lista própria
       and (($2 = 'returning') = (o.logistics_status in ('returning', 'returned')))
       and ($2 in ('all', 'returning')
            or ($2 = 'delivered' and o.logistics_status = 'delivered')
            or ($2 = 'in_route' and o.logistics_status <> 'delivered')
            or ($2 = 'overdue' and o.logistics_status = 'delivered' and o.delivered_at < now() - interval '7 days')
            or ($2 = 'partial' and o.financial_status = 'partially_received'))
       and ($3::text is null or o.number::text = $6 or lower(coalesce(c.name, '')) like $3
            or (length($6) >= 8 and regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g') like '%' || $6 || '%')
            or upper(coalesce(o.external_code, '')) = $7)
     order by (o.logistics_status = 'delivered') desc, o.delivered_at asc nulls last, o.confirmed_at asc
     limit $4 offset $5`, [org, f.bucket, q, f.limit, f.offset, f.q?.replace(/\D/g, '') || null, f.q?.trim().toUpperCase() || null]));
  return {
    rows: rows.map((r) => ({
      id: r.id, number: n(r.number), customerName: r.customer_name, customerPhone: r.customer_phone ?? null, externalCode: r.external_code ?? null, externalSource: r.external_source ?? null, logistics: r.logistics_status, financial: r.financial_status,
      totalCents: n(r.total_cents), receivedCents: n(r.received_cents), balanceCents: n(r.balance),
      confirmedAt: r.confirmed_at, deliveredAt: r.delivered_at, daysSinceDelivery: r.days === null ? null : n(r.days), paymentMethod: r.payment_method ?? null,
    })),
    total: n(rows[0]?.total), totalBalanceCents: n(rows[0]?.total_balance),
  };
}

// =====================================================================
// Recebimentos e conciliação
// =====================================================================
export interface PaymentRow {
  id: string; orderId: string; orderNumber: number; customerName: string | null; amountCents: number; method: string; paidAt: Date;
  note: string | null; createdByName: string | null; reconciledAt: Date | null; reconciledByName: string | null; reconciliationNote: string | null;
}

export async function listPayments(tx: Tx, org: string, raw: unknown = {}): Promise<{ rows: PaymentRow[]; total: number; totalCents: number }> {
  const f = paymentFilter.parse(raw);
  await requirePermission(tx, org, 'finance.read');
  const { rows } = await guard(tx.query(`
    select p.id, p.order_id, o.number, c.name as customer_name, p.amount_cents, p.method, p.paid_at, p.note,
           coalesce(cb.full_name, cb.email) as created_by_name, p.reconciled_at, coalesce(rb.full_name, rb.email) as reconciled_by_name,
           p.reconciliation_note, count(*) over() as total, sum(p.amount_cents) over() as total_cents
      from public.order_payments p
      join public.orders o on o.id = p.order_id
      left join public.customers c on c.id = o.customer_id
      left join public.profiles cb on cb.id = p.created_by
      left join public.profiles rb on rb.id = p.reconciled_by
     where p.organization_id = $1
       and ($2::date is null or (p.paid_at at time zone ${TZ})::date >= $2::date)
       and ($3::date is null or (p.paid_at at time zone ${TZ})::date <= $3::date)
       and ($4::text is null or p.method = $4)
       and ($5 = 'all' or ($5 = 'yes') = (p.reconciled_at is not null))
     order by p.paid_at desc, p.id
     limit $6 offset $7`, [org, f.from ?? null, f.to ?? null, f.method ?? null, f.reconciled, f.limit, f.offset]));
  return {
    rows: rows.map((r) => ({
      id: r.id, orderId: r.order_id, orderNumber: n(r.number), customerName: r.customer_name, amountCents: n(r.amount_cents), method: r.method,
      paidAt: r.paid_at, note: r.note, createdByName: r.created_by_name, reconciledAt: r.reconciled_at, reconciledByName: r.reconciled_by_name,
      reconciliationNote: r.reconciliation_note,
    })),
    total: n(rows[0]?.total), totalCents: n(rows[0]?.total_cents),
  };
}

export async function reconcilePayment(tx: Tx, org: string, raw: unknown): Promise<void> {
  const r = reconcileInput.parse(raw);
  await requirePermission(tx, org, 'finance.reconcile');
  await guard(tx.query('select public.reconcile_payment($1,$2,$3,$4)', [org, r.paymentId, r.reconciled, r.note ?? null]));
}

// =====================================================================
// Frustrados (entregues e não pagos)
// =====================================================================
export interface FrustratedRow {
  id: string; number: number; customerName: string | null; customerPhone: string | null; totalCents: number; receivedCents: number;
  deliveredAt: Date | null; frustratedAt: Date | null; sellerName: string | null; paymentMethod: string | null;
}

export async function listFrustrated(tx: Tx, org: string, raw: unknown = {}): Promise<{ rows: FrustratedRow[]; total: number; totalCents: number }> {
  const f = receivableFilter.parse(raw);
  await requirePermission(tx, org, 'finance.read');
  const q = f.q ? `%${f.q.toLowerCase()}%` : null;
  const { rows } = await guard(tx.query(`
    select o.id, o.number, c.name as customer_name, c.phone as customer_phone, o.total_cents, o.received_cents, o.payment_method, o.delivered_at,
           (select max(h.occurred_at) from public.order_status_history h where h.order_id = o.id and h.axis = 'financial' and h.to_status = 'frustrated') as frustrated_at,
           coalesce(s.full_name, s.email) as seller_name, count(*) over() as total, sum(o.total_cents - o.received_cents) over() as total_cents_sum
      from public.orders o
      left join public.customers c on c.id = o.customer_id
      left join public.profiles s on s.id = o.seller_user_id
     where o.organization_id = $1 and o.financial_status = 'frustrated'
       and ($2::text is null or o.number::text = $5 or lower(coalesce(c.name, '')) like $2)
     order by frustrated_at desc nulls last
     limit $3 offset $4`, [org, q, f.limit, f.offset, f.q?.replace(/\D/g, '') || null]));
  return {
    rows: rows.map((r) => ({
      id: r.id, number: n(r.number), customerName: r.customer_name, customerPhone: r.customer_phone, totalCents: n(r.total_cents),
      receivedCents: n(r.received_cents), deliveredAt: r.delivered_at, frustratedAt: r.frustrated_at, sellerName: r.seller_name, paymentMethod: r.payment_method ?? null,
    })),
    total: n(rows[0]?.total), totalCents: n(rows[0]?.total_cents_sum),
  };
}

// =====================================================================
// Contas a pagar
// =====================================================================
export interface PayableRow {
  id: string; description: string; category: string; supplier: string | null; amountCents: number; dueDate: string; competenceDate: string;
  status: string; overdue: boolean; paidAt: Date | null; paidCents: number | null; method: string | null; notes: string | null;
}

export async function listPayables(tx: Tx, org: string, raw: unknown = {}): Promise<{ rows: PayableRow[]; total: number; totalCents: number }> {
  const f = payableFilter.parse(raw);
  await requirePermission(tx, org, 'finance.read');
  const { rows } = await guard(tx.query(`
    select p.id, p.description, p.category, p.supplier, p.amount_cents, p.due_date::text as due_date, p.competence_date::text as competence_date,
           p.status, (p.status = 'open' and p.due_date < (now() at time zone ${TZ})::date) as overdue, p.paid_at, p.paid_cents, p.method, p.notes,
           count(*) over() as total, sum(case when p.status = 'paid' then p.paid_cents else p.amount_cents end) over() as total_cents
      from public.payables p
     where p.organization_id = $1
       and ($2 = 'all' or p.status = $2 or ($2 = 'overdue' and p.status = 'open' and p.due_date < (now() at time zone ${TZ})::date))
       and ($3::text is null or p.category = $3)
     order by case when $2 in ('paid', 'canceled') then null else p.due_date end asc nulls last, p.paid_at desc nulls last, p.created_at desc
     limit $4 offset $5`, [org, f.status, f.category ?? null, f.limit, f.offset]));
  return {
    rows: rows.map((r) => ({
      id: r.id, description: r.description, category: r.category, supplier: r.supplier, amountCents: n(r.amount_cents), dueDate: r.due_date,
      competenceDate: r.competence_date, status: r.status, overdue: Boolean(r.overdue), paidAt: r.paid_at,
      paidCents: r.paid_cents === null ? null : n(r.paid_cents), method: r.method, notes: r.notes,
    })),
    total: n(rows[0]?.total), totalCents: n(rows[0]?.total_cents),
  };
}

export async function createPayable(tx: Tx, org: string, raw: unknown): Promise<string> {
  const r = payableInput.parse(raw);
  await requirePermission(tx, org, 'finance.manage');
  const { rows } = await guard(tx.query<{ id: string }>('select public.create_payable($1,$2,$3,$4,$5,$6,$7,$8) as id',
    [org, r.description, r.category, r.supplier ?? null, r.amountCents, r.dueDate, r.competenceDate ?? null, r.notes ?? null]));
  return rows[0]!.id;
}

export async function payPayable(tx: Tx, org: string, raw: unknown): Promise<void> {
  const r = payablePayInput.parse(raw);
  await requirePermission(tx, org, 'finance.manage');
  await guard(tx.query(`select public.pay_payable($1,$2,$3,$4,${localPaidAt(5)})`, [org, r.payableId, r.paidCents ?? null, r.method, r.paidAt ?? null]));
}

/** Despesa: lança a conta e, se já foi paga, registra o pagamento na mesma transação. */
export async function createExpense(tx: Tx, org: string, raw: unknown): Promise<string> {
  const r = expenseInput.parse(raw);
  const id = await createPayable(tx, org, r);
  if (r.paidNow) await payPayable(tx, org, { payableId: id, method: r.method, paidAt: r.paidAt });
  return id;
}

export async function cancelPayable(tx: Tx, org: string, id: unknown): Promise<void> {
  const pid = uuid.parse(id);
  await requirePermission(tx, org, 'finance.manage');
  await guard(tx.query('select public.cancel_payable($1,$2)', [org, pid]));
}

// =====================================================================
// DRE gerencial
// =====================================================================
export interface Dre {
  orders: number; grossCents: number; discountsCents: number; shippingCents: number; frustratedCents: number; refundedCents: number; returnedCents: number;
  netRevenueCents: number; cogsCents: number; grossProfitCents: number; commissionsCents: number; commissionPayablesCents: number;
  freightCostCents: number; freightMissing: number; /** Logística da 123log. */ handlingCostCents: number;
  expenses: Record<string, number>; expensesTotalCents: number; resultCents: number; marginPct: number | null; cashInCents: number; cashOutCents: number;
}

/** Os componentes vêm do banco (public.dre); aqui só se somam as linhas já calculadas, em centavos inteiros. */
export async function dre(tx: Tx, org: string, raw: unknown): Promise<Dre> {
  const p = periodInput.parse(raw);
  await requirePermission(tx, org, 'finance.read');
  const s = (await guard(tx.query<{ s: Record<string, unknown> }>('select public.dre($1,$2,$3) as s', [org, p.from, p.to]))).rows[0]!.s;
  const expenses = Object.fromEntries(Object.entries((s.expenses ?? {}) as Record<string, unknown>).map(([k, v]) => [k, n(v)]));
  const gross = n(s.gross_cents) + n(s.shipping_cents);
  const deductions = n(s.discounts_cents) + n(s.frustrated_cents) + n(s.refunded_cents) + n(s.returned_cents);
  const net = gross - deductions;
  const grossProfit = net - n(s.cogs_cents);
  // comissão por competência (calculada como no relatório de comissões); contas da categoria "comissões" são o pagamento dela, não entram de novo
  const commissions = n(s.commissions_cents);
  const expensesTotal = Object.values(expenses).reduce((a, b) => a + b, 0);
  const freightCost = n(s.freight_cost_cents); const handlingCost = n(s.handling_cost_cents);
  const result = grossProfit - freightCost - handlingCost - commissions - expensesTotal;
  return {
    orders: n(s.orders), grossCents: n(s.gross_cents), discountsCents: n(s.discounts_cents), shippingCents: n(s.shipping_cents),
    frustratedCents: n(s.frustrated_cents), refundedCents: n(s.refunded_cents), returnedCents: n(s.returned_cents),
    netRevenueCents: net, cogsCents: n(s.cogs_cents), grossProfitCents: grossProfit,
    freightCostCents: freightCost, freightMissing: n(s.freight_missing), handlingCostCents: handlingCost,
    commissionsCents: commissions, commissionPayablesCents: n(s.commission_payables_cents),
    expenses, expensesTotalCents: expensesTotal, resultCents: result,
    marginPct: net > 0 ? Math.round((result / net) * 1000) / 10 : null,
    cashInCents: n(s.cash_in_cents), cashOutCents: n(s.cash_out_cents),
  };
}
