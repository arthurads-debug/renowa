import type { Tx } from '@nutra/database';
import { businessDate } from '@nutra/shared';
import { manualConversionInput, orderCreativeInput,
  adCodeDeleteInput, adCodesInput, adSpendInput, campaignInput, campaignUpdateInput, conversationCampaignInput, linkAdInput, marketingFilter, orderAdCodeInput, orderCampaignInput, uuid,
} from '@nutra/validation';
import { requirePermission } from './access';
import { DomainError, guard } from './errors';

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const nn = (v: unknown) => (v === null || v === undefined ? null : Number(v));

// =====================================================================
// Fase 6 · Marketing (parte interna). Tudo é calculado no banco
// (marketing_report / tracking_summary); aqui só validação e mapeamento.
// =====================================================================

export interface Campaign {
  id: string; name: string; platform: string; code: string; adIds: string[]; utmSource: string | null; utmMedium: string | null;
  utmCampaign: string | null; status: string; notes: string | null; createdAt: Date;
}

const mapCampaign = (r: Record<string, unknown>): Campaign => ({
  id: r.id as string, name: r.name as string, platform: r.platform as string, code: r.code as string, adIds: (r.ad_ids as string[]) ?? [],
  utmSource: r.utm_source as string | null, utmMedium: r.utm_medium as string | null, utmCampaign: r.utm_campaign as string | null,
  status: r.status as string, notes: r.notes as string | null, createdAt: r.created_at as Date,
});

/** Lista de campanhas. Quem atende vê as campanhas (para informar a origem) — a RLS decide. */
export async function listCampaigns(tx: Tx, org: string, opts: { includeArchived?: boolean } = {}): Promise<Campaign[]> {
  const { rows } = await tx.query(`
    select id, name, platform, code, ad_ids, utm_source, utm_medium, utm_campaign, status, notes, created_at
      from public.campaigns where organization_id = $1 and ($2 or status <> 'archived')
     order by case status when 'active' then 0 when 'paused' then 1 else 2 end, name`, [org, Boolean(opts.includeArchived)]);
  return rows.map(mapCampaign);
}

export async function getCampaign(tx: Tx, org: string, id: string): Promise<Campaign | null> {
  uuid.parse(id);
  await requirePermission(tx, org, 'marketing.read');
  const { rows } = await tx.query(`
    select id, name, platform, code, ad_ids, utm_source, utm_medium, utm_campaign, status, notes, created_at
      from public.campaigns where organization_id = $1 and id = $2`, [org, id]);
  return rows[0] ? mapCampaign(rows[0]) : null;
}

export async function createCampaign(tx: Tx, org: string, raw: unknown): Promise<string> {
  const c = campaignInput.parse(raw);
  await requirePermission(tx, org, 'marketing.manage');
  const { rows } = await guard(tx.query<{ id: string }>('select public.create_campaign($1,$2,$3,$4,$5,$6,$7,$8) as id',
    [org, c.name, c.platform, c.adIds, c.utmSource ?? null, c.utmMedium ?? null, c.utmCampaign ?? null, c.notes ?? null]));
  return rows[0]!.id;
}

export async function updateCampaign(tx: Tx, org: string, raw: unknown): Promise<void> {
  const c = campaignUpdateInput.parse(raw);
  await requirePermission(tx, org, 'marketing.manage');
  await guard(tx.query('select public.update_campaign($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [org, c.campaignId, c.name, c.platform, c.adIds, c.utmSource ?? null, c.utmMedium ?? null, c.utmCampaign ?? null, c.status, c.notes ?? null]));
}

/** Liga um anúncio (visto em conversas sem campanha) a uma campanha; as conversas já recebidas passam a contar. */
export async function linkAdToCampaign(tx: Tx, org: string, raw: unknown): Promise<void> {
  const l = linkAdInput.parse(raw);
  const c = await getCampaign(tx, org, l.campaignId);
  if (!c) throw new DomainError('not_found', 'Campanha não encontrada.');
  await requirePermission(tx, org, 'marketing.manage');
  if (c.adIds.includes(l.adId)) return;
  await guard(tx.query('select public.update_campaign($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [org, c.id, c.name, c.platform, [...c.adIds, l.adId], c.utmSource, c.utmMedium, c.utmCampaign, c.status === 'archived' ? 'active' : c.status, c.notes]));
}

export async function recordAdSpend(tx: Tx, org: string, raw: unknown): Promise<void> {
  const s = adSpendInput.parse(raw);
  await requirePermission(tx, org, 'marketing.manage');
  await guard(tx.query('select public.record_ad_spend($1,$2,$3,$4,$5,$6,$7)',
    [org, s.campaignId, s.day, s.spendCents, s.impressions ?? null, s.clicks ?? null, s.note ?? null]));
}

export interface AdSpendRow { id: string; campaignId: string; campaignName: string; day: string; spendCents: number; impressions: number | null; clicks: number | null; source: string; note: string | null }

export async function listAdSpend(tx: Tx, org: string, opts: { campaignId?: string; limit?: number } = {}): Promise<AdSpendRow[]> {
  await requirePermission(tx, org, 'marketing.read');
  if (opts.campaignId) uuid.parse(opts.campaignId);
  const { rows } = await tx.query(`
    select s.id, s.campaign_id, c.name, to_char(s.day, 'YYYY-MM-DD') as day, s.spend_cents, s.impressions, s.clicks, s.source, s.note
      from public.ad_spend s join public.campaigns c on c.id = s.campaign_id
     where s.organization_id = $1 and ($2::uuid is null or s.campaign_id = $2)
     order by s.day desc, c.name limit $3`, [org, opts.campaignId ?? null, Math.min(opts.limit ?? 60, 400)]);
  return rows.map((r) => ({
    id: r.id, campaignId: r.campaign_id, campaignName: r.name, day: r.day, spendCents: n(r.spend_cents),
    impressions: r.impressions === null ? null : n(r.impressions), clicks: r.clicks === null ? null : n(r.clicks), source: r.source, note: r.note,
  }));
}

// ---------------------------------------------------------------------
// Relatório
// ---------------------------------------------------------------------
export interface MarketingRow {
  key: string; label: string | null; platform: string | null; status: string | null;
  spendCents: number; impressions: number; clicks: number; conversations: number; orders: number;
  revenueCents: number; receivedCents: number; frustratedCents: number; delivered: number;
  cpaCents: number | null; roas: number | null; roasBooked: number | null;
}
export interface MarketingReport {
  from: string; to: string; group: 'campaign' | 'platform' | 'day'; rows: MarketingRow[];
  totals: { spendCents: number; conversations: number; orders: number; revenueCents: number; receivedCents: number;
    attributedOrders: number; attributedRevenueCents: number; attributedReceivedCents: number;
    cpaCents: number | null; roas: number | null; roasBooked: number | null };
}

/** Período padrão: últimos 30 dias (no fuso do negócio). */
export function defaultPeriod(days = 30): { from: string; to: string } {
  const to = businessDate();
  const d = new Date(`${to}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - (days - 1));
  return { from: d.toISOString().slice(0, 10), to };
}

function period(raw: unknown) {
  const f = marketingFilter.parse(raw);
  const def = defaultPeriod();
  const from = f.from ?? def.from; const to = f.to ?? def.to;
  if (to < from) throw new DomainError('invalid', 'o fim deve ser depois do início');
  return { from, to, group: f.group, accounts: f.accounts?.length ? f.accounts : null };
}

export async function marketingReport(tx: Tx, org: string, raw: unknown = {}): Promise<MarketingReport> {
  const p = period(raw);
  await requirePermission(tx, org, 'marketing.read');
  const r = (await guard(tx.query<{ r: Record<string, unknown> }>('select public.marketing_report($1,$2,$3,$4,$5::uuid[]) as r', [org, p.from, p.to, p.group, p.accounts]))).rows[0]!.r;
  const t = r.totals as Record<string, unknown>;
  return {
    ...p,
    rows: (r.rows as Record<string, unknown>[]).map((x) => ({
      key: x.key as string, label: x.label as string | null, platform: x.platform as string | null, status: x.status as string | null,
      spendCents: n(x.spend_cents), impressions: n(x.impressions), clicks: n(x.clicks), conversations: n(x.conversations), orders: n(x.orders),
      revenueCents: n(x.revenue_cents), receivedCents: n(x.received_cents), frustratedCents: n(x.frustrated_cents), delivered: n(x.delivered),
      cpaCents: nn(x.cpa_cents), roas: nn(x.roas), roasBooked: nn(x.roas_booked),
    })),
    totals: {
      spendCents: n(t.spend_cents), conversations: n(t.conversations), orders: n(t.orders), revenueCents: n(t.revenue_cents),
      receivedCents: n(t.received_cents), attributedOrders: n(t.attributed_orders), attributedRevenueCents: n(t.attributed_revenue_cents),
      attributedReceivedCents: n(t.attributed_received_cents),
      cpaCents: nn(t.cpa_cents), roas: nn(t.roas), roasBooked: nn(t.roas_booked),
    },
  };
}

export interface TrackingSummary {
  from: string; to: string; conversations: number; conversationsBy: Record<string, number>; orders: number; ordersBy: Record<string, number>;
  ordersFromConversation: number; unmappedAds: { sourceId: string; headline: string | null; conversations: number }[];
}

export async function trackingSummary(tx: Tx, org: string, raw: unknown = {}): Promise<TrackingSummary> {
  const p = period(raw);
  await requirePermission(tx, org, 'tracking.read');
  const s = (await guard(tx.query<{ s: Record<string, unknown> }>('select public.tracking_summary($1,$2,$3) as s', [org, p.from, p.to]))).rows[0]!.s;
  const num = (o: unknown) => Object.fromEntries(Object.entries((o ?? {}) as Record<string, unknown>).map(([k, v]) => [k, n(v)]));
  return {
    from: p.from, to: p.to, conversations: n(s.conversations), conversationsBy: num(s.conversations_by), orders: n(s.orders), ordersBy: num(s.orders_by),
    ordersFromConversation: n(s.orders_from_conversation),
    unmappedAds: ((s.unmapped_ads as Record<string, unknown>[]) ?? []).map((u) => ({
      sourceId: u.source_id as string, headline: u.headline as string | null, conversations: n(u.conversations),
    })),
  };
}

// ---------------------------------------------------------------------
// Origem informada pela equipe
// ---------------------------------------------------------------------
export async function setConversationCampaign(tx: Tx, org: string, raw: unknown): Promise<void> {
  const c = conversationCampaignInput.parse(raw);
  await requirePermission(tx, org, 'conversations.reply');
  await guard(tx.query('select public.conversation_set_campaign($1,$2,$3)', [org, c.conversationId, c.campaignId ?? null]));
}

export async function setOrderCampaign(tx: Tx, org: string, raw: unknown): Promise<void> {
  const c = orderCampaignInput.parse(raw);
  await requirePermission(tx, org, 'orders.manage');
  await guard(tx.query('select public.order_set_campaign($1,$2,$3)', [org, c.orderId, c.campaignId ?? null]));
}

// ---------------------------------------------------------------------
// Webhook (serviço): atribuição automática da mensagem recebida
// ---------------------------------------------------------------------
export interface InboundReferral { sourceId: string | null; sourceType: string | null; ctwaClid: string | null; headline: string | null }

export async function attributeInbound(tx: Tx, org: string, waId: string, body: string | null, ref: InboundReferral | null): Promise<string | null> {
  const { rows } = await tx.query<{ c: string | null }>('select public.conversation_attribute_inbound($1,$2,$3,$4,$5,$6,$7) as c',
    [org, waId, body, ref?.sourceId ?? null, ref?.sourceType ?? null, ref?.ctwaClid ?? null, ref?.headline ?? null]);
  return rows[0]?.c ?? null;
}

/** Link wa.me com o código da campanha no texto pré-preenchido. */
export function campaignWhatsAppLink(phoneDigits: string, code: string, message = 'Olá! Quero saber mais'): string {
  const digits = phoneDigits.replace(/\D/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(`${message} #${code}`)}`;
}

/** Link com UTM para páginas/sites (o código também vai em utm_content para cruzar depois). */
export function campaignUtmLink(baseUrl: string, c: Pick<Campaign, 'code' | 'utmSource' | 'utmMedium' | 'utmCampaign'>): string | null {
  let u: URL;
  try { u = new URL(baseUrl); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  if (c.utmSource) u.searchParams.set('utm_source', c.utmSource);
  if (c.utmMedium) u.searchParams.set('utm_medium', c.utmMedium);
  if (c.utmCampaign) u.searchParams.set('utm_campaign', c.utmCampaign);
  u.searchParams.set('utm_content', c.code);
  return u.toString();
}

// ---------------------------------------------------------------------
// Dashboard de tráfego (estilo UTMify): tudo do banco, aqui só junta
// ---------------------------------------------------------------------
export interface TrafficTotals {
  spendCents: number; impressions: number; clicks: number; conversations: number; orders: number; attributedOrders: number;
  revenueCents: number; attributedRevenueCents: number; receivedCents: number; attributedReceivedCents: number;
  frustratedCents: number; delivered: number; roas: number | null; roasBooked: number | null; cpaCents: number | null;
  /** custo dos produtos (congelado no item) dos pedidos atribuídos a campanhas */
  attributedCostCents: number;
  /** lucro dos anúncios = vendido atribuído − custo dos produtos − investido */
  profitCents: number;
}
export interface TrafficDashboard {
  from: string; to: string; prevFrom: string; prevTo: string;
  totals: TrafficTotals; prev: TrafficTotals;
  days: MarketingRow[]; campaigns: (MarketingRow & { costCents: number; profitCents: number })[]; platforms: MarketingRow[];
  ads: TrafficAd[];
  hours: { h: number; conversations: number; orders: number; revenueCents: number }[];
  weekdays: { d: number; conversations: number; orders: number }[];
}

/** Criativo (anúncio) no período: investimento importado + conversas e vendas que chegaram por ele. */
export interface TrafficAd {
  adId: string; name: string | null; adset: string | null; campaign: string | null;
  spendCents: number; impressions: number; clicks: number; conversations: number; orders: number;
  revenueCents: number; receivedCents: number; costCents: number; profitCents: number; roas: number | null;
}

interface AdsReport { costs: Map<string, number>; ads: TrafficAd[] }

async function adsReport(tx: Tx, org: string, from: string, to: string, accounts: string[] | null): Promise<AdsReport> {
  const r = (await guard(tx.query<{ r: Record<string, unknown> }>('select public.traffic_ads($1,$2,$3,$4::uuid[]) as r', [org, from, to, accounts]))).rows[0]!.r;
  const costs = new Map(((r.costs as Record<string, unknown>[]) ?? []).map((c) => [String(c.key), n(c.cost_cents)]));
  const ads = ((r.ads as Record<string, unknown>[]) ?? []).map((a) => ({
    adId: String(a.ad_id), name: (a.name as string | null) ?? null, adset: (a.adset as string | null) ?? null, campaign: (a.campaign as string | null) ?? null,
    spendCents: n(a.spend_cents), impressions: n(a.impressions), clicks: n(a.clicks), conversations: n(a.conversations), orders: n(a.orders),
    revenueCents: n(a.revenue_cents), receivedCents: n(a.received_cents), costCents: n(a.cost_cents), profitCents: n(a.profit_cents),
    roas: a.roas === null || a.roas === undefined ? null : Number(a.roas),
  }));
  return { costs, ads };
}

const attributedCost = (costs: Map<string, number>) => [...costs].reduce((a, [k, v]) => (k === 'none' ? a : a + v), 0);

function totalsOf(r: MarketingReport, cost: number): TrafficTotals {
  const sum = (f: (x: MarketingRow) => number) => r.rows.reduce((a, x) => a + f(x), 0);
  return {
    attributedCostCents: cost, profitCents: r.totals.attributedRevenueCents - cost - r.totals.spendCents,
    spendCents: r.totals.spendCents, impressions: sum((x) => x.impressions), clicks: sum((x) => x.clicks),
    conversations: r.totals.conversations, orders: r.totals.orders, attributedOrders: r.totals.attributedOrders,
    revenueCents: r.totals.revenueCents, attributedRevenueCents: r.totals.attributedRevenueCents,
    receivedCents: r.totals.receivedCents, attributedReceivedCents: r.totals.attributedReceivedCents,
    frustratedCents: sum((x) => x.frustratedCents), delivered: sum((x) => x.delivered),
    roas: r.totals.roas, roasBooked: r.totals.roasBooked, cpaCents: r.totals.cpaCents,
  };
}

const shift = (d: string, days: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + days); return x.toISOString().slice(0, 10); };

export async function trafficDashboard(tx: Tx, org: string, raw: unknown = {}): Promise<TrafficDashboard> {
  const p = period(raw);
  await requirePermission(tx, org, 'marketing.read');
  const len = Math.round((Date.parse(`${p.to}T12:00:00Z`) - Date.parse(`${p.from}T12:00:00Z`)) / 86400000) + 1;
  const prevTo = shift(p.from, -1); const prevFrom = shift(prevTo, -(len - 1));
  // em sequência: a mesma transação não aceita consultas em paralelo
  const acc = p.accounts;
  const byCampaign = await marketingReport(tx, org, { from: p.from, to: p.to, group: 'campaign', accounts: acc });
  const byDay = await marketingReport(tx, org, { from: p.from, to: p.to, group: 'day', accounts: acc });
  const byPlatform = await marketingReport(tx, org, { from: p.from, to: p.to, group: 'platform', accounts: acc });
  const prev = await marketingReport(tx, org, { from: prevFrom, to: prevTo, group: 'platform', accounts: acc });
  const h = (await guard(tx.query<{ r: Record<string, unknown> }>('select public.traffic_hours($1,$2,$3,$4::uuid[]) as r', [org, p.from, p.to, acc]))).rows[0]!.r;
  const ads = await adsReport(tx, org, p.from, p.to, acc);
  const prevAds = await adsReport(tx, org, prevFrom, prevTo, acc);
  return {
    from: p.from, to: p.to, prevFrom, prevTo,
    totals: totalsOf(byCampaign, attributedCost(ads.costs)), prev: totalsOf(prev, attributedCost(prevAds.costs)),
    days: byDay.rows, platforms: byPlatform.rows, ads: ads.ads,
    campaigns: byCampaign.rows.map((c) => {
      const cost = ads.costs.get(c.key) ?? 0;
      return { ...c, costCents: cost, profitCents: c.key === 'none' ? 0 : c.revenueCents - cost - c.spendCents };
    }),
    hours: ((h.hours as Record<string, unknown>[]) ?? []).map((x) => ({ h: n(x.h), conversations: n(x.conversations), orders: n(x.orders), revenueCents: n(x.revenue_cents) })),
    weekdays: ((h.weekdays as Record<string, unknown>[]) ?? []).map((x) => ({ d: n(x.d), conversations: n(x.conversations), orders: n(x.orders) })),
  };
}

// ---------------------------------------------------------------------
// Compras devolvidas para a Meta (API de Conversões para mensagens)
// ---------------------------------------------------------------------
export interface CapiPrepared { skip?: string; orderId?: string; valueCents?: number; eventTime?: number; ctwaClid?: string; wabaId?: string | null; datasetId?: string | null; attempts?: number }
export type CapiStatus = 'sent' | 'waiting' | 'failed' | 'skipped';
export type CapiOrderEvent = 'OrderShipped' | 'OrderDelivered' | 'OrderCanceled' | 'OrderReturned';
export const CAPI_ORDER_EVENTS: readonly CapiOrderEvent[] = ['OrderShipped', 'OrderDelivered', 'OrderCanceled', 'OrderReturned'];
export interface CapiSummary {
  sent: number; sentValueCents: number; waiting: number; failed: number; lastReason: string | null; lastSentAt: Date | null;
  orderEvents: Record<CapiOrderEvent, number>; orderEventsWaiting: number; orderEventsFailed: number;
}
export interface CapiOrderPrepared { skip?: string; hold?: string; eventName?: CapiOrderEvent; eventTime?: number; ctwaClid?: string; wabaId?: string | null; datasetId?: string | null }

/** Somente serviço: registra a venda na fila de envio e devolve o que o envio precisa. */
export async function capiPrepare(tx: Tx, org: string, orderId: string): Promise<CapiPrepared> {
  const r = (await guard(tx.query<{ r: Record<string, unknown> }>('select public.capi_purchase_prepare($1,$2) as r', [org, orderId]))).rows[0]!.r;
  if (typeof r.skip === 'string') return { skip: r.skip };
  return {
    orderId: String(r.order_id), valueCents: n(r.value_cents), eventTime: n(r.event_time), ctwaClid: String(r.ctwa_clid),
    wabaId: (r.waba_id as string | null) ?? null, datasetId: (r.dataset_id as string | null) ?? null, attempts: n(r.attempts),
  };
}

export async function capiResult(tx: Tx, org: string, orderId: string, status: CapiStatus, reason: string | null): Promise<void> {
  await guard(tx.query('select public.capi_purchase_result($1,$2,$3,$4)', [org, orderId, status, reason]));
}

export async function capiDatasetSave(tx: Tx, org: string, datasetId: string): Promise<void> {
  await guard(tx.query('select public.capi_dataset_save($1,$2)', [org, datasetId]));
}

export async function capiRetryTargets(tx: Tx, limit = 50): Promise<{ org: string; orderId: string }[]> {
  const { rows } = await guard(tx.query<{ organization_id: string; order_id: string }>('select * from public.capi_retry_targets($1)', [limit]));
  return rows.map((r) => ({ org: r.organization_id, orderId: r.order_id }));
}

export async function capiSummary(tx: Tx, org: string): Promise<CapiSummary> {
  const r = (await guard(tx.query<{ r: Record<string, unknown> }>('select public.capi_summary($1) as r', [org]))).rows[0]!.r;
  const oe = (r.order_events ?? {}) as Record<string, unknown>;
  return { sent: n(r.sent), sentValueCents: n(r.sent_value_cents), waiting: n(r.waiting), failed: n(r.failed),
    lastReason: (r.last_reason as string | null) ?? null, lastSentAt: r.last_sent_at ? new Date(String(r.last_sent_at)) : null,
    orderEvents: Object.fromEntries(CAPI_ORDER_EVENTS.map((k) => [k, n(oe[k])])) as Record<CapiOrderEvent, number>,
    orderEventsWaiting: n(r.order_events_waiting), orderEventsFailed: n(r.order_events_failed) };
}

// Etapas do pedido para a Meta (enviado, entregue, cancelado, devolvido) — somente serviço
/** Mudança de situação do pedido → fila da etapa correspondente (idempotente). */
export async function capiOrderEventEnqueue(tx: Tx, org: string, orderId: string, axis: string, to: string): Promise<{ eventName?: CapiOrderEvent; skip?: string }> {
  const r = (await guard(tx.query<{ r: Record<string, unknown> }>('select public.capi_order_event_enqueue($1,$2,$3,$4) as r', [org, orderId, axis, to]))).rows[0]!.r;
  return typeof r.skip === 'string' ? { skip: r.skip } : { eventName: r.event_name as CapiOrderEvent };
}

export async function capiOrderEventTargets(tx: Tx, limit = 50): Promise<{ org: string; orderId: string; eventName: CapiOrderEvent }[]> {
  const { rows } = await guard(tx.query<{ organization_id: string; order_id: string; event_name: CapiOrderEvent }>('select * from public.capi_order_event_targets($1)', [limit]));
  return rows.map((r) => ({ org: r.organization_id, orderId: r.order_id, eventName: r.event_name }));
}

export async function capiOrderEventPrepare(tx: Tx, org: string, orderId: string, eventName: CapiOrderEvent): Promise<CapiOrderPrepared> {
  const r = (await guard(tx.query<{ r: Record<string, unknown> }>('select public.capi_order_event_prepare($1,$2,$3) as r', [org, orderId, eventName]))).rows[0]!.r;
  if (typeof r.skip === 'string') return { skip: r.skip };
  if (typeof r.hold === 'string') return { hold: r.hold };
  return { eventName: r.event_name as CapiOrderEvent, eventTime: n(r.event_time), ctwaClid: String(r.ctwa_clid),
    wabaId: (r.waba_id as string | null) ?? null, datasetId: (r.dataset_id as string | null) ?? null };
}

export async function capiOrderEventResult(tx: Tx, org: string, orderId: string, eventName: CapiOrderEvent, status: CapiStatus, reason: string | null): Promise<void> {
  await guard(tx.query('select public.capi_order_event_result($1,$2,$3,$4,$5)', [org, orderId, eventName, status, reason]));
}

// ---------------------------------------------------------------------
// Rastreio por criativo: cada criativo tem um código que vai no nome do anúncio ("Nome [K7P2Q]") e na
// mensagem pronta do WhatsApp ("... #K7P2Q"). A importação liga o anúncio sozinha; o pedido acha o
// criativo pela mensagem do cliente.
// ---------------------------------------------------------------------
export interface AdCodeRow {
  id: string; code: string; campaignId: string; campaign: string; adset: string; ad: string; adId: string | null;
  spendCents: number; impressions: number; clicks: number; conversations: number; orders: number; revenueCents: number; receivedCents: number;
}

/** Cria (ou completa) a campanha e um código para cada criativo. Devolve o ID da campanha no Nutra. */
export async function createAdCodes(tx: Tx, org: string, raw: unknown): Promise<string> {
  const c = adCodesInput.parse(raw);
  await requirePermission(tx, org, 'marketing.manage');
  const { rows } = await guard(tx.query<{ id: string }>('select public.ad_codes_create($1, $2, $3::jsonb) as id', [org, c.campaignName, JSON.stringify(c.lines)]));
  return rows[0]!.id;
}

export async function deleteAdCode(tx: Tx, org: string, raw: unknown): Promise<void> {
  const c = adCodeDeleteInput.parse(raw);
  await requirePermission(tx, org, 'marketing.manage');
  await guard(tx.query('select public.ad_code_delete($1, $2)', [org, c.adCodeId]));
}

/** Criativos com gasto, conversas, pedidos e faturamento no período. */
export async function adCodesReport(tx: Tx, org: string, period: { from: string; to: string }): Promise<AdCodeRow[]> {
  await requirePermission(tx, org, 'marketing.read');
  const { rows } = await guard(tx.query('select public.ad_codes_report($1, $2::date, $3::date) as r', [org, period.from, period.to]));
  return ((rows[0]?.r ?? []) as Record<string, unknown>[]).map((r) => ({
    id: r.id as string, code: r.code as string, campaignId: r.campaign_id as string, campaign: r.campaign as string,
    adset: r.adset as string, ad: r.ad as string, adId: (r.ad_id as string | null) ?? null,
    spendCents: n(r.spend_cents), impressions: n(r.impressions), clicks: n(r.clicks), conversations: n(r.conversations),
    orders: n(r.orders), revenueCents: n(r.revenue_cents), receivedCents: n(r.received_cents),
  }));
}

/** Origem do pedido pela mensagem do cliente (ou só o código). Texto vazio tira a origem. */
export async function setOrderAdCode(tx: Tx, org: string, raw: unknown): Promise<{ code: string } | null> {
  const c = orderAdCodeInput.parse(raw);
  await requirePermission(tx, org, 'orders.create'); // o banco confere: gerente de pedidos ou dono do pedido
  const { rows } = await guard(tx.query('select public.order_set_ad_code($1, $2, $3) as f', [org, c.orderId, c.origin]));
  const f = rows[0]?.f as { code: string } | null;
  return f ? { code: f.code } : null;
}

export interface AdOrigin { key: string; code: string; ad: string; adset: string; campaign: string }
export interface Creative { key: string; ad: string; adset: string; campaign: string }

/** Criativos para escolher no pedido: anúncios importados que contam nos relatórios e os que têm código próprio. */
export async function listOrderCreatives(tx: Tx, org: string): Promise<Creative[]> {
  await requirePermission(tx, org, 'orders.read');
  return (await guard(tx.query<{ r: Creative[] }>('select public.order_creatives($1) as r', [org]))).rows[0]!.r;
}

/** Criativo da própria vendedora, quando só existe um nas campanhas ligadas a ela. */
export async function myDefaultCreative(tx: Tx, org: string): Promise<string | null> {
  await requirePermission(tx, org, 'orders.create');
  return (await guard(tx.query<{ k: string | null }>('select public.my_default_creative($1) as k', [org]))).rows[0]!.k;
}

/** Criativo que trouxe a venda; vazio tira a escolha. */
export async function setOrderCreative(tx: Tx, org: string, raw: unknown): Promise<void> {
  const c = orderCreativeInput.parse(raw);
  await requirePermission(tx, org, 'orders.create'); // o banco confere: gerente de pedidos ou dono do pedido
  await guard(tx.query('select public.order_set_creative($1,$2,$3)', [org, c.orderId, c.creative ?? null]));
}

// Envio manual da venda ao Facebook
export interface MetaDataset { datasetId: string; name: string | null; lastOkAt: Date | null; lastError: string | null; sent: number; sentValueCents: number }
export interface OrderConversion { configured: boolean; block: string | null; status: CapiStatus | 'pending' | null; reason: string | null; valueCents: number; sentAt: Date | null; manual: boolean }

export async function saveMetaDataset(tx: Tx, org: string, c: { datasetId: string; token: string; name: string | null }): Promise<void> {
  await requirePermission(tx, org, 'marketing.manage');
  await guard(tx.query('select public.meta_dataset_save($1,$2,$3,$4)', [org, c.datasetId, c.token, c.name]));
}
export async function removeMetaDataset(tx: Tx, org: string): Promise<void> {
  await requirePermission(tx, org, 'marketing.manage');
  await guard(tx.query('select public.meta_dataset_remove($1)', [org]));
}
export async function metaDatasetStatus(tx: Tx, org: string): Promise<MetaDataset | null> {
  await requirePermission(tx, org, 'marketing.read');
  const r = (await guard(tx.query<{ r: Record<string, unknown> | null }>('select public.meta_dataset_status($1) as r', [org]))).rows[0]!.r;
  return r ? { datasetId: String(r.dataset_id), name: (r.name as string | null) ?? null, lastOkAt: r.last_ok_at ? new Date(String(r.last_ok_at)) : null,
    lastError: (r.last_error as string | null) ?? null, sent: n(r.sent), sentValueCents: n(r.sent_value_cents) } : null;
}
export async function orderConversion(tx: Tx, org: string, orderId: string): Promise<OrderConversion> {
  uuid.parse(orderId);
  await requirePermission(tx, org, 'orders.manage');
  const r = (await guard(tx.query<{ r: Record<string, unknown> }>('select public.capi_order_status($1,$2) as r', [org, orderId]))).rows[0]!.r;
  return { configured: r.configured === true, block: (r.block as string | null) ?? null, status: (r.status as OrderConversion['status']) ?? null, reason: (r.reason as string | null) ?? null,
    valueCents: n(r.value_cents), sentAt: r.sent_at ? new Date(String(r.sent_at)) : null, manual: r.channel === 'manual' };
}
/** Reserva o envio com o valor escolhido. O envio em si acontece no servidor, fora desta transação. */
export async function startManualConversion(tx: Tx, org: string, raw: unknown): Promise<string> {
  const c = manualConversionInput.parse(raw);
  await requirePermission(tx, org, 'orders.manage');
  await guard(tx.query('select public.capi_manual_start($1,$2,$3)', [org, c.orderId, c.valueCents]));
  return c.orderId;
}
/** Somente serviço. Reserva as vendas confirmadas que ainda não foram ao Facebook (todas as empresas com o envio ligado). */
export async function saleConversionTargets(tx: Tx, limit = 10): Promise<{ org: string; orderId: string }[]> {
  const { rows } = await guard(tx.query<{ organization_id: string; order_id: string }>('select * from public.capi_sale_targets($1)', [limit]));
  return rows.map((r) => ({ org: r.organization_id, orderId: r.order_id }));
}
/** Somente serviço. */
export async function manualConversionPrepare(tx: Tx, org: string, orderId: string): Promise<{ datasetId: string; token: string; phone: string; valueCents: number; eventTime: number } | null> {
  const r = (await guard(tx.query<{ r: Record<string, unknown> | null }>('select public.capi_manual_prepare($1,$2) as r', [org, orderId]))).rows[0]!.r;
  return r ? { datasetId: String(r.dataset_id), token: String(r.token), phone: String(r.phone), valueCents: n(r.value_cents), eventTime: n(r.event_time) } : null;
}
export async function manualConversionResult(tx: Tx, org: string, orderId: string, ok: boolean, reason: string | null): Promise<void> {
  await guard(tx.query('select public.capi_manual_result($1,$2,$3,$4)', [org, orderId, ok, reason]));
}

export async function orderAdOrigin(tx: Tx, org: string, orderId: string): Promise<AdOrigin | null> {
  uuid.parse(orderId);
  await requirePermission(tx, org, 'orders.read');
  const { rows } = await guard(tx.query('select public.order_ad_origin($1, $2) as o', [org, orderId]));
  return (rows[0]?.o as AdOrigin | null) ?? null;
}

/** Nome do anúncio e mensagem pronta para colar no Gerenciador de Anúncios. */
export const adCodeAdName = (ad: string, code: string) => `${ad} [${code}]`;
export const adCodeMessage = (code: string, message = 'Olá! Quero iniciar minha consulta gratuita!') => `${message} #${code}`;

// ---------------------------------------------------------------------
// Painel inicial: campanhas da Meta no período (estilo UTMify)
// ---------------------------------------------------------------------
export interface AdCampaignPanelRow {
  id: string; name: string; status: string | null; provider: string;
  spendCents: number; impressions: number; clicks: number; linkClicks: number; conversations: number;
  orders: number; revenueCents: number; roas: number | null;
}

/**
 * Campanhas importadas das contas de anúncio com gasto no período ou ativas agora. Investimento, impressões,
 * cliques no link e conversas vêm da plataforma; pedidos e faturamento, das vendas atribuídas à campanha.
 */
export async function adCampaignsPanel(tx: Tx, org: string, raw: unknown = {}): Promise<AdCampaignPanelRow[]> {
  const p = period(raw);
  await requirePermission(tx, org, 'marketing.read');
  const { rows } = await guard(tx.query(`
    select pc.id, pc.name, pc.status, pc.campaign_id, a.provider,
           coalesce(sum(d.spend_cents), 0) as spend, coalesce(sum(d.impressions), 0) as impressions, coalesce(sum(d.clicks), 0) as clicks,
           coalesce(sum(d.link_clicks), 0) as link_clicks, coalesce(sum(d.conversations), 0) as conversations
      from public.ad_platform_campaigns pc
      join public.ad_accounts a on a.id = pc.ad_account_id and a.enabled
      left join public.ad_platform_daily d on d.platform_campaign_id = pc.id and d.day between $2::date and $3::date
     where pc.organization_id = $1 and (a.campaign_scope = 'all' or pc.counted) and ($4::uuid[] is null or a.id = any($4::uuid[]))
     group by pc.id, a.provider
    having coalesce(sum(d.spend_cents), 0) > 0 or pc.status = 'ACTIVE'
     order by coalesce(sum(d.spend_cents), 0) desc, pc.name
     limit 200`, [org, p.from, p.to, p.accounts]));
  const sales = new Map((await marketingReport(tx, org, { from: p.from, to: p.to, group: 'campaign', accounts: p.accounts })).rows.map((r) => [r.key, r]));
  const used = new Set<string>();
  return rows.map((r) => {
    const key = r.campaign_id as string | null;
    // a mesma campanha interna ligada a duas da plataforma: as vendas contam só na primeira (a que mais gastou)
    const s = key && !used.has(key) ? sales.get(key) : undefined;
    if (key) used.add(key);
    const spend = n(r.spend); const revenue = s?.revenueCents ?? 0;
    return {
      id: String(r.id), name: String(r.name), status: (r.status as string | null) ?? null, provider: String(r.provider),
      spendCents: spend, impressions: n(r.impressions), clicks: n(r.clicks), linkClicks: n(r.link_clicks), conversations: n(r.conversations),
      orders: s?.orders ?? 0, revenueCents: revenue, roas: spend > 0 && s ? Math.round((revenue / spend) * 100) / 100 : null,
    };
  });
}
