import type { Tx } from '@nutra/database';
import { conversationSummary } from './conversations';
import { checkPeriod, dashboardSummary, type Period } from './dashboards';
import { financeSummary, listPayables, listReceivables } from './finance';
import { stockOverview } from './inventory';
import { logisticsSummary } from './logistics';
import { marketingReport } from './marketing';
import { goalProgress } from './team';

/**
 * Resumo executivo da página inicial: a saúde da operação em uma tela.
 * Junta as mesmas consultas das abas (vendas, tráfego, financeiro, logística, atendimento, estoque, metas),
 * na transação da pessoa logada. Cada bloco só vem se o cargo pode ver aquela área; os demais ficam nulos.
 * "Pedido agendado" = pedido confirmado (venda fechada).
 */
export interface ExecutiveSummary {
  /** monthStart/periodEnd: período dos blocos "no período" (padrão: mês atual até hoje) */
  today: string; monthStart: string; periodEnd: string;
  sales: null | {
    today: { orders: number; cents: number }; yesterday: { orders: number; cents: number };
    month: { orders: number; cents: number; canceled: number; ticketCents: number };
    drafts: number; tasksOpen: number; tasksOverdue: number;
    series: { day: string; orders: number; cents: number }[];
    /** dia a dia do período escolhido */ periodSeries: { day: string; orders: number; cents: number }[];
  };
  traffic: null | {
    todayCents: number; monthCents: number;
    /** investimento ÷ pedidos agendados (todas as origens) */
    costPerOrderTodayCents: number | null; costPerOrderMonthCents: number | null;
    /** vendido agendado ÷ investido no mês */
    roasMonth: number | null;
  };
  finance: null | {
    receivedTodayCents: number; receivedMonthCents: number;
    /** entregue e ainda não pago: o que dá para cobrar já */
    toCollectCents: number; toCollectCount: number;
    inRouteCents: number; overdueCents: number; overdueCount: number;
    payablesTodayCents: number; payablesTodayCount: number; payablesOverdueCents: number; payablesOverdueCount: number;
    frustrationRate: number | null;
    unreconciledCount: number; unreconciledCents: number;
  };
  logistics: null | { inRoute: number; stalled: number; stalledDays: number; incidentsOpen: number; returnsActive: number; deliveryRate30d: number | null; awaitingShipment: number };
  service: null | { queue: number; waitingReply: number; open: number };
  stock: null | { out: number; critical: number; low: number };
  goals: { name: string; metric: string; target: number; actual: number; periodEnd: string }[];
}

const iso = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));

export async function executiveSummary(tx: Tx, org: string, perms: ReadonlySet<string>, period?: Period, adAccounts: string[] | null = null): Promise<ExecutiveSummary> {
  const can = (p: string) => perms.has(p);
  const chosen = period ? checkPeriod(period) : null;
  const out: ExecutiveSummary = { today: '', monthStart: '', periodEnd: '', sales: null, traffic: null, finance: null, logistics: null, service: null, stock: null, goals: [] };

  // em sequência: a mesma transação não aceita consultas em paralelo
  if (can('dashboard.read')) {
    const s = await dashboardSummary(tx, org);
    const m = chosen ? await dashboardSummary(tx, org, chosen) : s;
    out.today = s.todayDate; out.monthStart = m.monthStart; out.periodEnd = m.periodEnd;
    const yesterday = s.series.at(-2) ?? { orders: 0, cents: 0 };
    out.sales = {
      today: s.today, yesterday: { orders: yesterday.orders, cents: yesterday.cents },
      month: { orders: m.month.orders, cents: m.month.cents, canceled: m.month.canceled, ticketCents: m.month.orders ? Math.round(m.month.cents / m.month.orders) : 0 },
      drafts: s.drafts, tasksOpen: s.tasksOpen, tasksOverdue: s.tasksOverdue, series: s.series.slice(-14), periodSeries: m.series,
    };
  }
  if (!out.today) {
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());
    out.today = d; out.monthStart = chosen?.from ?? `${d.slice(0, 8)}01`; out.periodEnd = chosen?.to ?? d;
  }

  if (can('marketing.read')) {
    const r = await marketingReport(tx, org, { from: out.monthStart, to: out.periodEnd, group: 'day', accounts: adAccounts });
    const t = chosen && (out.today < out.monthStart || out.today > out.periodEnd)
      ? await marketingReport(tx, org, { from: out.today, to: out.today, group: 'day', accounts: adAccounts }) : r;
    const todayCents = t.rows.filter((x) => x.key === out.today).reduce((a, x) => a + x.spendCents, 0);
    const monthCents = r.rows.reduce((a, x) => a + x.spendCents, 0);
    const per = (cents: number, orders: number | undefined) => (cents > 0 && orders ? Math.round(cents / orders) : null);
    out.traffic = {
      todayCents, monthCents,
      costPerOrderTodayCents: per(todayCents, adAccounts?.length ? t.rows.find((x) => x.key === out.today)?.orders : out.sales?.today.orders),
      costPerOrderMonthCents: adAccounts?.length ? r.totals.cpaCents : per(monthCents, out.sales?.month.orders),
      // contas escolhidas: o retorno compara com as vendas atribuídas a elas, não com todas as vendas da empresa
      roasMonth: adAccounts?.length ? r.totals.roasBooked
        : monthCents > 0 && out.sales ? Math.round((out.sales.month.cents / monthCents) * 100) / 100 : null,
    };
  }

  if (can('finance.read')) {
    const f = await financeSummary(tx, org, chosen ?? undefined);
    const delivered = await listReceivables(tx, org, { bucket: 'delivered', limit: 1 });
    const payables = await listPayables(tx, org, { status: 'open', limit: 200 });
    const dueToday = payables.rows.filter((p) => p.dueDate.slice(0, 10) === f.today.slice(0, 10));
    out.finance = {
      receivedTodayCents: f.receivedTodayCents, receivedMonthCents: f.receivedMonthCents,
      toCollectCents: f.toReceiveDeliveredCents, toCollectCount: delivered.total,
      inRouteCents: f.toReceiveCents - f.toReceiveDeliveredCents, overdueCents: f.overdueCents, overdueCount: f.overdueCount,
      payablesTodayCents: dueToday.reduce((a, p) => a + p.amountCents, 0), payablesTodayCount: dueToday.length,
      payablesOverdueCents: f.payablesOverdueCents, payablesOverdueCount: f.payablesOverdueCount,
      frustrationRate: f.frustrationRate, unreconciledCount: f.unreconciledCount, unreconciledCents: f.unreconciledCents,
    };
  }

  if (can('logistics.read')) {
    const l = await logisticsSummary(tx, org);
    out.logistics = {
      inRoute: l.inRoute, stalled: l.stalled, stalledDays: l.stalledDays, incidentsOpen: l.incidentsOpen, returnsActive: l.returnsActive,
      deliveryRate30d: l.deliveryRate30d, awaitingShipment: l.byStatus.awaiting_shipment ?? 0,
    };
  }

  if (can('conversations.read')) {
    const c = await conversationSummary(tx, org);
    out.service = { queue: c.queue, waitingReply: c.waitingReply, open: c.open };
  }

  if (can('products.read')) {
    const rows = await stockOverview(tx, org);
    out.stock = {
      out: rows.filter((r) => r.active && r.status === 'out').length,
      critical: rows.filter((r) => r.active && r.status === 'critical').length,
      low: rows.filter((r) => r.active && r.status === 'low').length,
    };
  }

  if (can('dashboard.read')) {
    out.goals = (await goalProgress(tx, org))
      .filter((g) => !g.userId && iso(g.periodStart) <= out.today && iso(g.periodEnd) >= out.today)
      .slice(0, 4)
      .map((g) => ({ name: g.name, metric: g.metric, target: g.target, actual: g.actual, periodEnd: iso(g.periodEnd) }));
  }
  return out;
}
