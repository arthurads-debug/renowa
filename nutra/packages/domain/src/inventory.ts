import type { Tx } from '@nutra/database';
import { stockCountInput, stockEntryInput, stockReportInput, stockSettingsInput } from '@nutra/validation';
import { requirePermission } from './access';
import { guard } from './errors';

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const DAY = 86_400_000;

export type StockStatus = 'untracked' | 'out' | 'critical' | 'low' | 'ok' | 'idle' | 'excess';
export const STOCK_STATUS_LABEL: Record<StockStatus, string> = {
  untracked: 'Sem contagem', out: 'Acabou', critical: 'Crítico', low: 'Repor', ok: 'Em dia', idle: 'Parado', excess: 'Excesso',
};
/** Ordem de urgência para a lista "precisa de atenção". */
export const STOCK_URGENCY: Record<StockStatus, number> = { out: 0, critical: 1, low: 2, idle: 3, excess: 4, ok: 5, untracked: 6 };

export interface StockInsightInput {
  tracked: boolean; quantity: number; minQuantity: number | null; leadDays: number;
  sold7d: number; sold30d: number; reserved: number;
}
export interface StockInsight {
  /** vendas por dia, ponderando a última semana (reage a tendência) */
  avgDaily: number;
  /** variação da última semana em relação à média do mês (+0,25 = vendendo 25% mais) */
  trend: number | null;
  /** dias até acabar no ritmo atual (null = não vende) */
  daysCover: number | null;
  reorderPoint: number;
  /** quanto comprar agora para cobrir o prazo do fornecedor + 30 dias */
  suggestedBuy: number;
  status: StockStatus;
}

/**
 * Inteligência do estoque, pura e testável: ritmo de venda (média do mês com peso na última semana),
 * cobertura em dias, ponto de reposição (prazo do fornecedor + 7 dias de folga, ou o mínimo informado)
 * e sugestão de compra para cobrir o prazo + 30 dias, descontando o que já está em rascunho.
 */
export function stockInsight(i: StockInsightInput): StockInsight {
  const m30 = i.sold30d / 30, m7 = i.sold7d / 7;
  const avgDaily = i.sold30d === 0 && i.sold7d === 0 ? 0 : 0.5 * m30 + 0.5 * m7;
  const trend = m30 > 0 ? m7 / m30 - 1 : null;
  const available = i.quantity - i.reserved;
  const daysCover = avgDaily > 0 ? Math.max(0, available) / avgDaily : null;
  const reorderPoint = i.minQuantity ?? Math.ceil(avgDaily * (i.leadDays + 7));
  const target = Math.ceil(avgDaily * (i.leadDays + 30));
  let status: StockStatus;
  if (!i.tracked) status = 'untracked';
  else if (i.quantity <= 0) status = 'out';
  else if (daysCover !== null && daysCover <= i.leadDays) status = 'critical';
  else if (reorderPoint > 0 && available <= reorderPoint) status = 'low';
  else if (i.sold30d === 0) status = 'idle';
  else if (daysCover !== null && daysCover > 120) status = 'excess';
  else status = 'ok';
  const suggestedBuy = i.tracked && (status === 'out' || status === 'critical' || status === 'low')
    ? Math.max(i.minQuantity !== null ? i.minQuantity * 2 - available : 0, target - available, 0) : 0;
  return { avgDaily, trend, daysCover, reorderPoint, suggestedBuy: Math.ceil(suggestedBuy), status };
}

export interface StockRow extends StockInsight {
  productId: string; sku: string; name: string; active: boolean; priceCents: number; costCents: number; tracked: boolean;
  quantity: number; minQuantity: number | null; leadDays: number; countedAt: Date | null;
  sold7d: number; sold30d: number; sold60d: number; lastSaleAt: Date | null; reserved: number;
  /** data prevista para acabar */
  stockoutAt: Date | null;
  valueCents: number;
}

export async function stockOverview(tx: Tx, org: string, now = new Date()): Promise<StockRow[]> {
  const { rows } = await guard(tx.query('select * from public.stock_overview($1)', [org]));
  return rows.map((r) => {
    const base = {
      productId: r.product_id as string, sku: r.sku as string, name: r.name as string, active: r.active as boolean,
      priceCents: n(r.price_cents), costCents: n(r.cost_cents), tracked: r.tracked as boolean, quantity: n(r.quantity),
      minQuantity: r.min_quantity === null ? null : n(r.min_quantity), leadDays: n(r.lead_days), countedAt: r.counted_at as Date | null,
      sold7d: n(r.sold_7d), sold30d: n(r.sold_30d), sold60d: n(r.sold_60d), lastSaleAt: r.last_sale_at as Date | null, reserved: n(r.reserved),
    };
    const ins = stockInsight(base);
    return {
      ...base, ...ins,
      stockoutAt: ins.daysCover === null || !base.tracked ? null : new Date(now.getTime() + ins.daysCover * DAY),
      valueCents: Math.max(0, base.quantity) * base.costCents,
    };
  });
}

export type StockMovementKind = 'count' | 'purchase' | 'adjustment' | 'loss' | 'sale' | 'cancel' | 'return';
export const STOCK_KIND_LABEL: Record<StockMovementKind, string> = {
  count: 'Contagem', purchase: 'Entrada de compra', adjustment: 'Ajuste', loss: 'Perda ou avaria', sale: 'Venda', cancel: 'Pedido cancelado', return: 'Devolução',
};
export interface StockMovement {
  id: number; productId: string; productName: string; kind: StockMovementKind; quantity: number; balanceAfter: number;
  orderId: string | null; orderNumber: number | null; unitCostCents: number | null; note: string | null; actor: string | null; at: Date;
}

export async function stockMovements(tx: Tx, org: string, opts: { productId?: string; limit?: number } = {}): Promise<StockMovement[]> {
  await requirePermission(tx, org, 'products.read');
  const { rows } = await tx.query(`select m.id, m.product_id, p.name as product_name, m.kind, m.quantity, m.balance_after, m.order_id, o.number as order_number,
         m.unit_cost_cents, m.note, coalesce(pr.full_name, pr.email) as actor, m.created_at
      from public.stock_movements m join public.products p on p.id = m.product_id
      left join public.orders o on o.id = m.order_id left join public.profiles pr on pr.id = m.actor_user_id
     where m.organization_id = $1 and ($2::uuid is null or m.product_id = $2)
     order by m.created_at desc, m.id desc limit $3`, [org, opts.productId ?? null, Math.min(500, opts.limit ?? 40)]);
  return rows.map((r) => ({
    id: n(r.id), productId: r.product_id, productName: r.product_name, kind: r.kind, quantity: n(r.quantity), balanceAfter: n(r.balance_after),
    orderId: r.order_id, orderNumber: r.order_number === null ? null : n(r.order_number), unitCostCents: r.unit_cost_cents === null ? null : n(r.unit_cost_cents),
    note: r.note, actor: r.actor, at: r.created_at,
  }));
}

export async function stockCount(tx: Tx, org: string, raw: unknown): Promise<void> {
  const c = stockCountInput.parse(raw);
  await requirePermission(tx, org, 'products.manage');
  await guard(tx.query('select public.stock_count($1,$2,$3,$4)', [org, c.productId, c.quantity, c.note ?? null]));
}

export async function stockEntry(tx: Tx, org: string, raw: unknown): Promise<void> {
  const e = stockEntryInput.parse(raw);
  await requirePermission(tx, org, 'products.manage');
  await guard(tx.query('select public.stock_entry($1,$2,$3,$4,$5,$6)', [org, e.productId, e.kind, e.quantity, e.unitCostCents ?? null, e.note ?? null]));
}

export async function stockSettings(tx: Tx, org: string, raw: unknown): Promise<void> {
  const s = stockSettingsInput.parse(raw);
  await requirePermission(tx, org, 'products.manage');
  await guard(tx.query('select public.stock_settings($1,$2,$3,$4)', [org, s.productId, s.minQuantity ?? null, s.leadDays]));
}

export interface StockReportRow {
  productId: string; sku: string; name: string; tracked: boolean; sold: number; revenueCents: number; canceled: number; returned: number;
  purchased: number; losses: number; adjustments: number; balance: number; stockValueCents: number;
}
export async function stockReport(tx: Tx, org: string, raw: unknown): Promise<StockReportRow[]> {
  const p = stockReportInput.parse(raw);
  const { rows } = await guard(tx.query('select * from public.stock_report($1,$2,$3)', [org, p.from, p.to]));
  return rows.map((r) => ({
    productId: r.product_id, sku: r.sku, name: r.name, tracked: r.tracked, sold: n(r.sold), revenueCents: n(r.revenue_cents), canceled: n(r.canceled),
    returned: n(r.returned), purchased: n(r.purchased), losses: n(r.losses), adjustments: n(r.adjustments), balance: n(r.balance), stockValueCents: n(r.stock_value_cents),
  }));
}
