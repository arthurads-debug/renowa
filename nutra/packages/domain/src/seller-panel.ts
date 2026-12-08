import type { Tx } from '@nutra/database';
import { revenueTierInput, sellerTargetsInput, uuid } from '@nutra/validation';
import { requirePermission } from './access';
import { DomainError, guard } from './errors';

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

export type TargetPeriod = 'day' | 'week' | 'month';
export type TargetMetric = 'orders_confirmed_count' | 'orders_confirmed_cents' | 'orders_delivered_count' | 'orders_received_cents';

export interface SellerTarget { period: TargetPeriod; metric: TargetMetric; target: number; actual: number; from: string; to: string }
export interface UrgentLead { id: string; name: string; mine: boolean; since: string; preview: string | null; unread: number }
export interface SellerTier {
  id: string; name: string; threshold: number; reward: string | null; scope: 'month' | 'all';
  metric: 'orders_confirmed_cents' | 'orders_received_cents'; actual: number; reachedAt: string | null;
}
export interface SellerPanel {
  today: string; weekStart: string; monthStart: string;
  sales: { todayOrders: number; todayCents: number; yesterdayCents: number; monthOrders: number; monthCents: number; monthReceivedCents: number };
  targets: SellerTarget[];
  urgent: { count: number; items: UrgentLead[] } | null;
  service: { mineUnread: number; mineOpen: number; queue: number } | null;
  follow: { unpaid: number; unpaidCents: number; drafts: number; incidents: number; awaitingShipment: number };
  tiers: SellerTier[];
  rank: { position: number; sellers: number };
}

type Num = number | string | null;
interface RawPanel {
  today: string; week_start: string; month_start: string;
  sales: { today_orders: Num; today_cents: Num; yesterday_cents: Num; month_orders: Num; month_cents: Num; month_received_cents: Num };
  targets: { period: TargetPeriod; metric: TargetMetric; target: Num; actual: Num; from: string; to: string }[] | null;
  urgent: { count: Num; items: { id: string; name: string; mine: boolean; since: string; last_preview: string | null; unread_count: Num }[] | null } | null;
  service: { mine_unread: Num; mine_open: Num; queue: Num } | null;
  follow: { unpaid: Num; unpaid_cents: Num; drafts: Num; incidents: Num; awaiting_shipment: Num };
  tiers: { id: string; name: string; threshold: Num; reward: string | null; scope: 'month' | 'all'; metric: SellerTier['metric']; actual: Num; reached_at: string | null }[] | null;
  rank: { position: Num; sellers: Num } | null;
}

/** Painel da própria pessoa logada: vendas, metas, leads urgentes, pendências e faixas de faturamento. */
export async function sellerPanel(tx: Tx, org: string): Promise<SellerPanel> {
  await requirePermission(tx, org, 'dashboard.read');
  const { rows } = await guard(tx.query<{ j: RawPanel }>('select public.seller_panel($1) as j', [org]));
  const j = rows[0]!.j;
  return {
    today: j.today, weekStart: j.week_start, monthStart: j.month_start,
    sales: { todayOrders: n(j.sales.today_orders), todayCents: n(j.sales.today_cents), yesterdayCents: n(j.sales.yesterday_cents),
      monthOrders: n(j.sales.month_orders), monthCents: n(j.sales.month_cents), monthReceivedCents: n(j.sales.month_received_cents) },
    targets: (j.targets ?? []).map((t) => ({ period: t.period, metric: t.metric, target: n(t.target), actual: n(t.actual), from: t.from, to: t.to })),
    urgent: j.urgent ? { count: n(j.urgent.count), items: (j.urgent.items ?? []).map((u) => ({ id: u.id, name: u.name, mine: u.mine === true, since: u.since,
      preview: u.last_preview ?? null, unread: n(u.unread_count) })) } : null,
    service: j.service ? { mineUnread: n(j.service.mine_unread), mineOpen: n(j.service.mine_open), queue: n(j.service.queue) } : null,
    follow: { unpaid: n(j.follow.unpaid), unpaidCents: n(j.follow.unpaid_cents), drafts: n(j.follow.drafts), incidents: n(j.follow.incidents),
      awaitingShipment: n(j.follow.awaiting_shipment) },
    tiers: (j.tiers ?? []).map((t) => ({ id: t.id, name: t.name, threshold: n(t.threshold), reward: t.reward ?? null, scope: t.scope, metric: t.metric,
      actual: n(t.actual), reachedAt: t.reached_at ?? null })),
    rank: { position: n(j.rank?.position) || 1, sellers: n(j.rank?.sellers) || 1 },
  };
}

// ---------------------------------------------------------------------
// Metas por vendedor (definidas pelo proprietário/gestor)
// ---------------------------------------------------------------------
export interface SellerTargetRow { userId: string; userName: string; period: TargetPeriod; metric: TargetMetric; target: number; actual: number }

export async function sellerTargetsOverview(tx: Tx, org: string): Promise<SellerTargetRow[]> {
  await requirePermission(tx, org, 'goals.manage');
  const { rows } = await guard(tx.query('select * from public.seller_targets_overview($1)', [org]));
  return rows.map((r) => ({ userId: r.user_id, userName: r.user_name, period: r.period, metric: r.metric, target: n(r.target), actual: n(r.actual) }));
}

/** Grava as metas diária, semanal e mensal de um vendedor. Campo vazio remove a meta daquele período. */
export async function saveSellerTargets(tx: Tx, org: string, raw: unknown): Promise<void> {
  const t = sellerTargetsInput.parse(raw);
  await requirePermission(tx, org, 'goals.manage');
  for (const period of ['day', 'week', 'month'] as const) {
    const v = t[period];
    if (v === null) {
      await guard(tx.query('delete from public.seller_targets where organization_id = $1 and user_id = $2 and period = $3', [org, t.userId, period]));
    } else {
      await guard(tx.query(`insert into public.seller_targets (organization_id, user_id, period, metric, target) values ($1, $2, $3, $4, $5)
        on conflict (organization_id, user_id, period) do update set metric = excluded.metric, target = excluded.target, updated_by = auth.uid()`,
        [org, t.userId, period, t.metric, v]));
    }
  }
}

// ---------------------------------------------------------------------
// Faixas de faturamento (placas) e conquistas
// ---------------------------------------------------------------------
export interface RevenueTierRow { id: string; name: string; threshold: number; reward: string | null; scope: 'month' | 'all'; metric: string; active: boolean; achieved: number }
export interface TierAchievementRow { id: string; tierName: string; reward: string | null; userName: string; periodKey: string; valueCents: number; reachedAt: Date }

export async function listRevenueTiers(tx: Tx, org: string): Promise<RevenueTierRow[]> {
  await requirePermission(tx, org, 'dashboard.read');
  const { rows } = await tx.query(`select t.*, (select count(*) from public.revenue_tier_achievements a where a.tier_id = t.id) as achieved
    from public.revenue_tiers t where t.organization_id = $1 order by t.active desc, t.scope, t.threshold_cents`, [org]);
  return rows.map((r) => ({ id: r.id, name: r.name, threshold: n(r.threshold_cents), reward: r.reward, scope: r.scope, metric: r.metric, active: r.active, achieved: n(r.achieved) }));
}

export async function listTierAchievements(tx: Tx, org: string, limit = 50): Promise<TierAchievementRow[]> {
  await requirePermission(tx, org, 'dashboard.read');
  const { rows } = await tx.query(`select a.id, t.name as tier_name, t.reward, coalesce(nullif(trim(p.full_name), ''), p.email) as user_name, a.period_key, a.value_cents, a.reached_at
    from public.revenue_tier_achievements a join public.revenue_tiers t on t.id = a.tier_id join public.profiles p on p.id = a.user_id
   where a.organization_id = $1 order by a.reached_at desc limit $2`, [org, limit]);
  return rows.map((r) => ({ id: r.id, tierName: r.tier_name, reward: r.reward, userName: r.user_name, periodKey: r.period_key, valueCents: n(r.value_cents), reachedAt: r.reached_at }));
}

export async function createRevenueTier(tx: Tx, org: string, raw: unknown): Promise<string> {
  const t = revenueTierInput.parse(raw);
  await requirePermission(tx, org, 'goals.manage');
  const { rows } = await guard(tx.query<{ id: string }>(`insert into public.revenue_tiers (organization_id, name, threshold_cents, reward, scope, metric)
    values ($1, $2, $3, $4, $5, $6) returning id`, [org, t.name, t.threshold, t.reward ?? null, t.scope, t.metric]));
  return rows[0]!.id;
}

export async function setRevenueTierActive(tx: Tx, org: string, id: string, active: boolean): Promise<void> {
  uuid.parse(id);
  await requirePermission(tx, org, 'goals.manage');
  const r = await guard(tx.query('update public.revenue_tiers set active = $3 where organization_id = $1 and id = $2', [org, id, active]));
  if (!r.rowCount) throw new DomainError('not_found', 'Faixa não encontrada.');
}

/** Faixas sugeridas, no estilo das placas dos gateways: 10 mil, 50 mil, 100 mil, 250 mil, 500 mil e 1 milhão recebidos. */
export const SUGGESTED_TIERS = [
  { name: 'Placa 10K', threshold: 1_000_000 }, { name: 'Placa 50K', threshold: 5_000_000 }, { name: 'Placa 100K', threshold: 10_000_000 },
  { name: 'Placa 250K', threshold: 25_000_000 }, { name: 'Placa 500K', threshold: 50_000_000 }, { name: 'Placa 1 Milhão', threshold: 100_000_000 },
] as const;

/** Cria as faixas sugeridas que ainda não existem (acumulado, valor recebido). Devolve quantas criou. */
export async function createSuggestedTiers(tx: Tx, org: string): Promise<number> {
  await requirePermission(tx, org, 'goals.manage');
  let c = 0;
  for (const s of SUGGESTED_TIERS) {
    const r = await guard(tx.query(`insert into public.revenue_tiers (organization_id, name, threshold_cents, scope, metric)
      values ($1, $2, $3, 'all', 'orders_received_cents') on conflict (organization_id, scope, metric, threshold_cents) do nothing`, [org, s.name, s.threshold]));
    c += r.rowCount ?? 0;
  }
  return c;
}

/** Rotina (serviço): grava conquistas novas e avisa o vendedor e os gestores. */
export async function revenueTiersCheck(tx: Tx): Promise<number> {
  const { rows } = await guard(tx.query<{ n: number }>('select public.revenue_tiers_check() as n'));
  return n(rows[0]?.n);
}
