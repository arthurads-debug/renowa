/**
 * Funil de vendas: do anúncio ao pagamento. Conta pura, usada no servidor.
 * Regra que vale para todas as etapas: só conta como perda quem já teve resposta
 * (pedido a caminho ou entregue ainda não cobrado não é fracasso).
 */
export const ORDER_STAGES = ['paid', 'collect', 'transit', 'waiting', 'unpaid', 'back'] as const;
/** pago · entregue para cobrar · a caminho · esperando envio · entregue e não pago · voltou ou se perdeu */
export type OrderStage = (typeof ORDER_STAGES)[number];
export interface FunnelDay { day: string; impressions: number; clicks: number; conversations: number; stages: Partial<Record<OrderStage, { n: number; cents: number }>> }
export interface FunnelRange { from: string; to: string }

export type FunnelStepKey = 'seen' | 'clicked' | 'talked' | 'bought' | 'sent' | 'delivered' | 'paid';
/** Passagens que podem virar gargalo. "Enviados" fica de fora: é andamento, não perda. */
export type FunnelRateKey = 'click' | 'talk' | 'order' | 'delivery' | 'payment';
export interface FunnelRate { key: FunnelRateKey; hits: number; base: number; rate: number | null; prevHits: number; prevBase: number; prevRate: number | null; enough: boolean }
export interface FunnelStep { key: FunnelStepKey; count: number }
export interface FunnelBottleneck { key: FunnelRateKey; rate: number; prevRate: number; extraOrders: number; extraCents: number }
export interface FunnelWeek { from: string; to: string; rate: number | null }
export interface SalesFunnel {
  range: FunnelRange; prev: FunnelRange; steps: FunnelStep[]; rates: FunnelRate[];
  orders: number; soldCents: number; prevSoldCents: number; stages: Record<OrderStage, { n: number; cents: number }>;
  /** bottleneck: alguma etapa caiu · steady: nenhuma caiu · few: ainda há poucos dados para comparar */
  verdict: 'bottleneck' | 'steady' | 'few'; bottleneck: FunnelBottleneck | null;
  /** Oito semanas da etapa do gargalo (ou da principal, sem gargalo), e desde quando ela está abaixo do normal. */
  trend: { key: FunnelRateKey; weeks: FunnelWeek[]; since: string | null } | null;
}

/** Mínimo de casos nos dois períodos para comparar uma etapa. */
export const FUNNEL_MIN: Record<FunnelRateKey, number> = { click: 1000, talk: 100, order: 30, delivery: 10, payment: 10 };
const WEEKS = 8;

export const shiftDay = (d: string, n: number) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
export const daysIn = (r: FunnelRange) => Math.round((Date.parse(`${r.to}T12:00:00Z`) - Date.parse(`${r.from}T12:00:00Z`)) / 86400000) + 1;
/** Período anterior de mesmo tamanho, colado ao escolhido. */
export const previousRange = (r: FunnelRange): FunnelRange => { const to = shiftDay(r.from, -1); return { from: shiftDay(to, 1 - daysIn(r)), to }; };
/** Primeiro dia que o funil precisa ler (período anterior ou oito semanas, o que for mais antigo). */
export const funnelStart = (r: FunnelRange) => { const a = previousRange(r).from; const b = shiftDay(r.to, 1 - WEEKS * 7); return a < b ? a : b; };

interface Sum { impressions: number; clicks: number; conversations: number; stages: Record<OrderStage, { n: number; cents: number }> }
function sum(days: FunnelDay[], r: FunnelRange): Sum {
  const s: Sum = { impressions: 0, clicks: 0, conversations: 0, stages: Object.fromEntries(ORDER_STAGES.map((k) => [k, { n: 0, cents: 0 }])) as Sum['stages'] };
  for (const d of days) {
    if (d.day < r.from || d.day > r.to) continue;
    s.impressions += d.impressions; s.clicks += d.clicks; s.conversations += d.conversations;
    for (const k of ORDER_STAGES) { const x = d.stages[k]; if (x) { s.stages[k].n += x.n; s.stages[k].cents += x.cents; } }
  }
  return s;
}
const total = (s: Sum) => ORDER_STAGES.reduce((a, k) => a + s.stages[k].n, 0);
const arrived = (s: Sum) => s.stages.paid.n + s.stages.collect.n + s.stages.unpaid.n;
/** [passaram, de quantos] de cada passagem. */
const PAIR: Record<FunnelRateKey, (s: Sum) => [number, number]> = {
  click: (s) => [s.clicks, s.impressions], talk: (s) => [s.conversations, s.clicks], order: (s) => [total(s), s.conversations],
  delivery: (s) => [arrived(s), arrived(s) + s.stages.back.n], payment: (s) => [s.stages.paid.n, s.stages.paid.n + s.stages.unpaid.n],
};
const div = (a: number, b: number) => (b > 0 ? a / b : null);

/** Queda maior do que o acaso explicaria (duas proporções, 95% de um lado) e de pelo menos 10% do que era. */
function fell(r: FunnelRate): boolean {
  if (!r.enough || r.rate === null || r.prevRate === null || r.rate > r.prevRate * 0.9) return false;
  const p = (r.hits + r.prevHits) / (r.base + r.prevBase);
  const se = Math.sqrt(p * (1 - p) * (1 / r.base + 1 / r.prevBase));
  return se > 0 && (r.prevRate - r.rate) / se >= 1.645;
}

export function salesFunnel(days: FunnelDay[], range: FunnelRange): SalesFunnel {
  const prev = previousRange(range); const c = sum(days, range), p = sum(days, prev);
  const orders = total(c); const cents = (s: Sum) => ORDER_STAGES.reduce((a, k) => a + s.stages[k].cents, 0); const soldCents = cents(c);
  const steps: FunnelStep[] = [];
  if (c.impressions > 0) steps.push({ key: 'seen', count: c.impressions });
  if (c.clicks > 0) steps.push({ key: 'clicked', count: c.clicks });
  if (c.conversations > 0) steps.push({ key: 'talked', count: c.conversations });
  steps.push({ key: 'bought', count: orders }, { key: 'sent', count: orders - c.stages.waiting.n }, { key: 'delivered', count: arrived(c) }, { key: 'paid', count: c.stages.paid.n });

  const rates = (Object.keys(PAIR) as FunnelRateKey[]).map((key): FunnelRate => {
    const [hits, base] = PAIR[key](c); const [prevHits, prevBase] = PAIR[key](p);
    return { key, hits, base, rate: div(hits, base), prevHits, prevBase, prevRate: div(prevHits, prevBase), enough: base >= FUNNEL_MIN[key] && prevBase >= FUNNEL_MIN[key]
      // pedidos vêm de todas as origens: com mais pedidos do que conversas a taxa não diz nada
      && hits <= base && prevHits <= prevBase };
  });
  const by = Object.fromEntries(rates.map((r) => [r.key, r])) as Record<FunnelRateKey, FunnelRate>;
  const ticket = orders > 0 ? soldCents / orders : 0;
  // o que cada pessoa a mais nesta etapa rende em pedidos, mantendo as etapas seguintes como estão
  const after: Record<FunnelRateKey, number> = { click: (by.talk.rate ?? 0) * (by.order.rate ?? 0), talk: by.order.rate ?? 0, order: 1, delivery: 1, payment: 1 };
  const candidates = rates.filter(fell).map((r): FunnelBottleneck => {
    const extra = r.base * (r.prevRate! - r.rate!) * after[r.key];
    return { key: r.key, rate: r.rate!, prevRate: r.prevRate!, extraOrders: Math.round(extra), extraCents: Math.round(extra * ticket) };
  }).filter((b) => b.extraOrders >= 1).sort((a, b) => b.extraCents - a.extraCents);
  const bottleneck = candidates[0] ?? null;
  const verdict = bottleneck ? 'bottleneck' : (by.order.base > 0 && by.order.hits <= by.order.base ? by.order : by.delivery).enough ? 'steady' : 'few';

  const key: FunnelRateKey | null = bottleneck?.key ?? (by.order.base > 0 ? 'order' : by.delivery.base > 0 ? 'delivery' : null);
  let trend: SalesFunnel['trend'] = null;
  if (key) {
    const weeks = Array.from({ length: WEEKS }, (_, i): FunnelWeek => {
      const to = shiftDay(range.to, -7 * (WEEKS - 1 - i)); const w = { from: shiftDay(to, -6), to };
      const [hits, base] = PAIR[key](sum(days, w));
      return { ...w, rate: base >= Math.max(3, FUNNEL_MIN[key] / 10) && hits <= base ? hits / base : null };
    });
    let since: string | null = null;
    // semanas seguidas, até hoje, abaixo do que era normal
    if (bottleneck) for (let i = weeks.length - 1; i >= 0 && weeks[i]!.rate !== null && weeks[i]!.rate! < bottleneck.prevRate * 0.95; i--) since = weeks[i]!.from;
    if (weeks.filter((w) => w.rate !== null).length >= 2) trend = { key, weeks, since };
  }
  return { range, prev, steps, rates, orders, soldCents, prevSoldCents: cents(p), stages: c.stages, verdict, bottleneck, trend };
}

export type FunnelTone = 'good' | 'mid' | 'low' | 'none';
/** Cor de uma campanha: compara com a média da própria operação. Com poucos casos, sem cor. */
export function funnelTone(hits: number, base: number, average: number | null, min: number): FunnelTone {
  if (base < min || average === null || average <= 0) return 'none';
  const r = hits / base / average;
  return r >= 1.1 ? 'good' : r >= 0.85 ? 'mid' : 'low';
}
