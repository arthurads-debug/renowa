import type { Tx } from '@nutra/database';
import { revenueTierInput, sellerTargetsInput, uuid } from '@nutra/validation';
import { requirePermission } from './access';
import { attendingNow } from './conversations';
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
  // quem terminou o funil da ZiveChatz e ninguém atendeu também é urgente (a RLS limita às conversas da pessoa)
  const me = j.urgent ? (await tx.query<{ id: string }>('select auth.uid() as id')).rows[0]!.id : null;
  const zive = j.urgent ? (await attendingNow(tx, org)).rows.filter((r) => r.stage === 'waiting' && (!r.assigneeId || r.assigneeId === me)) : [];
  return {
    today: j.today, weekStart: j.week_start, monthStart: j.month_start,
    sales: { todayOrders: n(j.sales.today_orders), todayCents: n(j.sales.today_cents), yesterdayCents: n(j.sales.yesterday_cents),
      monthOrders: n(j.sales.month_orders), monthCents: n(j.sales.month_cents), monthReceivedCents: n(j.sales.month_received_cents) },
    targets: (j.targets ?? []).map((t) => ({ period: t.period, metric: t.metric, target: n(t.target), actual: n(t.actual), from: t.from, to: t.to })),
    urgent: j.urgent ? { count: n(j.urgent.count) + zive.length, items: [...(j.urgent.items ?? []).map((u) => ({ id: u.id, name: u.name, mine: u.mine === true, since: u.since,
      preview: u.last_preview ?? null, unread: n(u.unread_count) })), ...zive.map((r) => ({ id: r.id, name: r.name ?? 'Contato', mine: r.assigneeId === me, since: r.since.toISOString(),
      preview: r.replied ? 'Escreveu depois do funil' : 'Ainda não escreveu', unread: 0 }))].slice(0, 8) } : null,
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
/** Placar do meio-dia e das 18h (notificação divertida); cada horário sai uma vez por dia. Só o serviço chama. */
export async function dailyPulseCheck(tx: Tx, now?: Date): Promise<number> {
  const { rows } = await guard(now
    ? tx.query<{ n: number }>('select public.daily_pulse_check($1::timestamptz) as n', [now.toISOString()])
    : tx.query<{ n: number }>('select public.daily_pulse_check() as n'));
  return n(rows[0]?.n);
}

export async function revenueTiersCheck(tx: Tx): Promise<number> {
  const { rows } = await guard(tx.query<{ n: number }>('select public.revenue_tiers_check() as n'));
  return n(rows[0]?.n);
}

// =====================================================================
// Painel completo (estilo Kiwify) de uma vendedora num período
// =====================================================================
export interface SellerDashboard {
  userId: string; userName: string | null; today: string; from: string; to: string; hourly: boolean;
  series: { k: number; sold: number; orders: number; paid: number; spend: number | null }[];
  totals: { soldCents: number; soldCount: number; paidCents: number; paidCount: number; frustrated: number; delivered: number;
    prevSoldCents: number; prevSoldCount: number; prevPaidCents: number };
  ads: { spend: number; impressions: number; clicks: number; conversations: number; prevSpend: number; campaigns: number;
    byCampaign: { name: string; spend: number; conversations: number }[] };
  commission: { rateBp: number; period: number; today: number; week: number; month: number; all: number; forecast: number; forecastOrders: number; lost: number };
  tiers: SellerTier[];
  topProducts: { name: string; qty: number; cents: number }[];
  recent: { id: string; number: number; totalCents: number; commercial: string; logistics: string; financial: string; at: string; customer: string | null }[];
}

const dayStr = { parse(v: string) { if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw new DomainError('invalid', 'Data inválida.'); return v; } };

/** Painel de uma vendedora; sem userId é a própria pessoa logada (ver outra pessoa exige team.read, conferido no banco). */
export async function sellerDashboard(tx: Tx, org: string, raw: { userId?: string | null; from: string; to: string }): Promise<SellerDashboard> {
  await requirePermission(tx, org, 'dashboard.read');
  const userId = raw.userId ? uuid.parse(raw.userId) : null;
  const from = dayStr.parse(raw.from), to = dayStr.parse(raw.to);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { rows } = await guard(tx.query<{ j: any }>('select public.seller_dashboard($1,$2,$3,$4) as j', [org, userId, from, to]));
  const j = rows[0]!.j;
  const t = j.totals ?? {};
  const a = j.ads ?? {};
  const c = j.commission ?? {};
  return {
    userId: j.user_id, userName: j.user_name ?? null, today: j.today, from: j.from, to: j.to, hourly: j.hourly === true,
    series: (j.series ?? []).map((s: Record<string, Num>) => ({ k: n(s.k), sold: n(s.sold), orders: n(s.orders), paid: n(s.paid), spend: s.spend === null ? null : n(s.spend) })),
    totals: { soldCents: n(t.sold_cents), soldCount: n(t.sold_count), paidCents: n(t.paid_cents), paidCount: n(t.paid_count), frustrated: n(t.frustrated),
      delivered: n(t.delivered), prevSoldCents: n(t.prev_sold_cents), prevSoldCount: n(t.prev_sold_count), prevPaidCents: n(t.prev_paid_cents) },
    ads: { spend: n(a.spend), impressions: n(a.impressions), clicks: n(a.clicks), conversations: n(a.conversations), prevSpend: n(a.prev_spend), campaigns: n(a.campaigns),
      byCampaign: (a.by_campaign ?? []).map((x: { name: string; spend: Num; conversations: Num }) => ({ name: x.name, spend: n(x.spend), conversations: n(x.conversations) })) },
    commission: { rateBp: n(c.rate_bp), period: n(c.period), today: n(c.today), week: n(c.week), month: n(c.month), all: n(c.all),
      forecast: n(c.forecast), forecastOrders: n(c.forecast_orders), lost: n(c.lost) },
    tiers: (j.tiers ?? []).map((x: { id: string; name: string; threshold: Num; reward: string | null; scope: 'month' | 'all'; metric: SellerTier['metric']; actual: Num; reached_at: string | null }) => ({
      id: x.id, name: x.name, threshold: n(x.threshold), reward: x.reward ?? null, scope: x.scope, metric: x.metric, actual: n(x.actual), reachedAt: x.reached_at ?? null })),
    topProducts: (j.top_products ?? []).map((x: { name: string; qty: Num; cents: Num }) => ({ name: x.name, qty: n(x.qty), cents: n(x.cents) })),
    recent: (j.recent ?? []).map((x: { id: string; number: Num; total_cents: Num; commercial_status: string; logistics_status: string; financial_status: string; at: string; customer: string | null }) => ({
      id: x.id, number: n(x.number), totalCents: n(x.total_cents), commercial: x.commercial_status, logistics: x.logistics_status, financial: x.financial_status, at: x.at, customer: x.customer })),
  };
}

/** Campanhas do Facebook/Google com a vendedora dona de cada uma e o gasto dos últimos 30 dias. */
export async function listSellerCampaigns(tx: Tx, org: string) {
  await requirePermission(tx, org, 'marketing.read');
  const { rows } = await guard(tx.query(`select pc.id, pc.name, a.name as account, pc.status, pc.seller_user_id, pc.campaign_id,
      (select coalesce(sum(d.spend_cents), 0) from public.ad_platform_daily d where d.platform_campaign_id = pc.id and d.day >= current_date - 30) as spend30
    from public.ad_platform_campaigns pc join public.ad_accounts a on a.id = pc.ad_account_id
   where pc.organization_id = $1 and a.enabled and (a.campaign_scope = 'all' or pc.counted)
   order by spend30 desc, pc.name limit 300`, [org]));
  return rows.map((r) => ({ id: r.id as string, name: r.name as string, account: r.account as string, status: r.status as string | null, campaignId: r.campaign_id as string | null,
    sellerId: r.seller_user_id as string | null, spend30: n(r.spend30) }));
}

/** Marca de qual vendedora é a campanha (o gasto dela entra no painel e no CPA da vendedora). */
export async function setCampaignSeller(tx: Tx, org: string, raw: { campaignId: string; userId?: string | null }): Promise<void> {
  const campaignId = uuid.parse(raw.campaignId);
  const userId = raw.userId ? uuid.parse(raw.userId) : null;
  await requirePermission(tx, org, 'marketing.manage');
  await guard(tx.query('select public.ad_campaign_set_seller($1,$2,$3)', [org, campaignId, userId]));
}

/** Pedido que chegou na casa do cliente e ainda não foi pago. */
export interface CollectRow {
  id: string; number: number; customerName: string | null; phone: string | null; item: string | null; paymentMethod: string | null;
  balanceCents: number; receivedCents: number; deliveredAt: Date | null; conversationId: string | null;
  /** última mensagem enviada e recebida depois da chegada (a conversa diz sozinha quem ainda não foi chamado) */
  lastOutAt: Date | null; lastInAt: Date | null;
}
export interface ToCollect { rows: CollectRow[]; totalCents: number; /** ainda a caminho, o que está mais perto de chegar antes */ next: { id: string; number: number; customerName: string | null; logistics: string }[]; nextTotal: number }
/** Cobranças de uma vendedora na ordem de chegada: quem recebeu primeiro vem primeiro. Ver as de outra pessoa exige permissão de equipe. */
export async function toCollect(tx: Tx, org: string, of: string | null = null /* 'all': toda a equipe */): Promise<ToCollect> {
  await requirePermission(tx, org, 'orders.read');
  const me = (await tx.query<{ id: string }>('select auth.uid() as id')).rows[0]!.id; const who = of === 'all' ? null : of ? uuid.parse(of) : me;
  if (who !== me) await requirePermission(tx, org, 'team.read');
  const { rows } = await guard(tx.query(`
    select o.id, o.number, o.logistics_status, o.payment_method, o.total_cents - o.received_cents as balance, o.received_cents, o.delivered_at, c.name as customer_name, c.phone,
           (select string_agg(i.description, ', ' order by i.id) from public.order_items i where i.order_id = o.id) as item, v.id as conversation_id, m.last_out, m.last_in
      from public.orders o
      left join public.customers c on c.id = o.customer_id
      left join lateral (select x.id from public.conversations x where x.organization_id = o.organization_id and (x.id = o.conversation_id or x.customer_id = o.customer_id) order by x.last_message_at desc limit 1) v
        on o.logistics_status = 'delivered'
      left join lateral (select max(y.occurred_at) filter (where y.direction = 'out') as last_out, max(y.occurred_at) filter (where y.direction = 'in') as last_in
                           from public.conversation_messages y where y.conversation_id = v.id and y.occurred_at >= o.delivered_at) m on v.id is not null
     where o.organization_id = $1 and ($2::uuid is null or o.seller_user_id = $2) and o.commercial_status = 'confirmed' and o.financial_status in ('to_receive', 'partially_received')
       and o.logistics_status in ('delivered', 'out_for_delivery', 'awaiting_pickup', 'in_transit', 'posted')
     order by o.delivered_at asc nulls last, o.number asc`, [org, who]));
  const due = rows.filter((r) => r.logistics_status === 'delivered');
  const near = ['out_for_delivery', 'awaiting_pickup', 'in_transit', 'posted'];
  const road = rows.filter((r) => r.logistics_status !== 'delivered').sort((a, b) => near.indexOf(a.logistics_status) - near.indexOf(b.logistics_status) || Number(a.number) - Number(b.number));
  return {
    rows: due.map((r) => ({ id: r.id, number: Number(r.number), customerName: r.customer_name, phone: r.phone ?? null, item: r.item ?? null, paymentMethod: r.payment_method ?? null, balanceCents: Number(r.balance),
      receivedCents: Number(r.received_cents), deliveredAt: r.delivered_at, conversationId: r.conversation_id ?? null, lastOutAt: r.last_out ?? null, lastInAt: r.last_in ?? null })),
    totalCents: due.reduce((a, r) => a + Number(r.balance), 0),
    next: road.slice(0, 3).map((r) => ({ id: r.id, number: Number(r.number), customerName: r.customer_name, logistics: r.logistics_status })), nextTotal: road.length,
  };
}
