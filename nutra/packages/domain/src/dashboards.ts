import type { Tx } from '@nutra/database';
import { reportInput } from '@nutra/validation';
import { guard } from './errors';

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

export interface DashboardSummary {
  today: { orders: number; cents: number };
  month: { orders: number; cents: number; delivered: number; receivedCents: number; canceled: number };
  drafts: number; toReceiveCents: number; returningCents: number; returningCount: number;
  logistics: Record<string, number>; financial: Record<string, number>;
  series: { day: string; orders: number; cents: number }[];
  topProducts: { name: string; qty: number; cents: number }[];
  sellers: { name: string; orders: number; cents: number }[];
  pipelineOpenCents: number; pipelineOpen: number; tasksOpen: number; tasksOverdue: number; customers: number;
  timezone: string; todayDate: string; monthStart: string;
  /** fim do período (com período escolhido); sem período, o mês vai até hoje */
  periodEnd: string;
}

/** Período escolhido na tela (datas AAAA-MM-DD, fuso da operação). */
export interface Period { from: string; to: string }
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export function checkPeriod(p: Period): Period {
  if (!DAY.test(p.from) || !DAY.test(p.to)) throw new Error('período inválido');
  return p.from <= p.to ? p : { from: p.to, to: p.from };
}

/** Painel da Visão geral. Sem período: mês atual até hoje (série dos últimos 30 dias). */
export async function dashboardSummary(tx: Tx, org: string, period?: Period): Promise<DashboardSummary> {
  const p = period ? checkPeriod(period) : null;
  const { rows } = await guard(p
    ? tx.query('select public.dashboard_summary($1, $2::date, $3::date) as s', [org, p.from, p.to])
    : tx.query('select public.dashboard_summary($1) as s', [org]));
  const s = rows[0].s;
  const num = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, n(v)]));
  return {
    today: { orders: n(s.today.orders), cents: n(s.today.cents) },
    month: { orders: n(s.month.orders), cents: n(s.month.cents), delivered: n(s.month.delivered), receivedCents: n(s.month.received_cents), canceled: n(s.month.canceled) },
    drafts: n(s.drafts), toReceiveCents: n(s.to_receive_cents), returningCents: n(s.returning_cents), returningCount: n(s.returning_count),
    logistics: num(s.logistics), financial: num(s.financial),
    series: s.series.map((x: { day: string; orders: unknown; cents: unknown }) => ({ day: x.day, orders: n(x.orders), cents: n(x.cents) })),
    topProducts: s.top_products.map((x: { name: string; qty: unknown; cents: unknown }) => ({ name: x.name, qty: n(x.qty), cents: n(x.cents) })),
    sellers: s.sellers.map((x: { name: string; orders: unknown; cents: unknown }) => ({ name: x.name, orders: n(x.orders), cents: n(x.cents) })),
    pipelineOpenCents: n(s.pipeline_open_cents), pipelineOpen: n(s.pipeline_open), tasksOpen: n(s.tasks_open), tasksOverdue: n(s.tasks_overdue), customers: n(s.customers),
    timezone: s.timezone, todayDate: s.today_date, monthStart: s.month_start, periodEnd: s.period_end ?? s.today_date,
  };
}

export interface RealtimeSnapshot {
  generatedAt: string; orders: number; cents: number; lastHour: number; deliveredToday: number;
  hourly: { hour: number; orders: number; cents: number }[];
  recent: { number: number; totalCents: number; confirmedAt: string; logistics: string }[];
  ranking: { name: string; orders: number; cents: number }[];
}

export async function realtimeSnapshot(tx: Tx, org: string): Promise<RealtimeSnapshot> {
  const { rows } = await guard(tx.query('select public.realtime_snapshot($1) as s', [org]));
  const s = rows[0].s;
  return {
    generatedAt: s.generated_at, orders: n(s.orders), cents: n(s.cents), lastHour: n(s.last_hour), deliveredToday: n(s.delivered_today),
    hourly: s.hourly.map((h: { hour: number; orders: unknown; cents: unknown }) => ({ hour: h.hour, orders: n(h.orders), cents: n(h.cents) })),
    recent: s.recent.map((r: { number: unknown; total_cents: unknown; confirmed_at: string; logistics_status: string }) => ({ number: n(r.number), totalCents: n(r.total_cents), confirmedAt: r.confirmed_at, logistics: r.logistics_status })),
    ranking: s.ranking.map((r: { name: string; orders: unknown; cents: unknown }) => ({ name: r.name, orders: n(r.orders), cents: n(r.cents) })),
  };
}

export interface ReportRow { key: string; label: string; orders: number; quantity: number; totalCents: number; receivedCents: number | null }

export async function salesReport(tx: Tx, org: string, raw: unknown): Promise<{ group: 'day' | 'seller' | 'product'; rows: ReportRow[] }> {
  const p = reportInput.parse(raw);
  const { rows } = await guard(tx.query('select * from public.sales_report($1,$2,$3,$4)', [org, p.from, p.to, p.group]));
  return { group: p.group, rows: rows.map((r) => ({ key: r.key, label: r.label, orders: n(r.orders), quantity: n(r.quantity), totalCents: n(r.total_cents), receivedCents: r.received_cents === null ? null : n(r.received_cents) })) };
}

/** Números de cada etapa do funil (agora / hoje / última hora), para o fluxo do painel Tempo real. */
export type FlowStage = 'leads' | 'customers' | 'conversations' | 'tasks' | 'deals' | 'won' | 'drafts' | 'confirmed' | 'to_ship' | 'in_transit' | 'delivered' | 'received';
export interface FlowSnapshot {
  generatedAt: string;
  stages: Record<FlowStage, { value: number; hour: number; cents: number; extra: number }>;
}
const FLOW_STAGES: FlowStage[] = ['leads', 'customers', 'conversations', 'tasks', 'deals', 'won', 'drafts', 'confirmed', 'to_ship', 'in_transit', 'delivered', 'received'];

export async function flowSnapshot(tx: Tx, org: string): Promise<FlowSnapshot> {
  const { rows } = await guard(tx.query('select public.flow_snapshot($1) as s', [org]));
  const s = rows[0].s as Record<string, Record<string, unknown>> & { generated_at: string };
  const stages = Object.fromEntries(FLOW_STAGES.map((k) => {
    const x = s[k] ?? {};
    // extra: não lidas (atendimentos) ou atrasadas (tarefas)
    return [k, { value: n(x.now ?? x.today), hour: n(x.hour), cents: n(x.cents), extra: n(x.unread ?? x.late) }];
  })) as FlowSnapshot['stages'];
  return { generatedAt: s.generated_at, stages };
}

/** Pulso dos painéis ao vivo: muda sempre que pedidos, conversas, clientes, tarefas ou negócios mudam. */
export async function livePulse(tx: Tx, org: string): Promise<string> {
  const { rows } = await guard(tx.query('select public.live_pulse($1) as v', [org]));
  return String(rows[0].v ?? '');
}
