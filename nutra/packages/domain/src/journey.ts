import type { Tx } from '@nutra/database';
import { uuid } from '@nutra/validation';
import { guard } from './errors';

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const s = (v: unknown) => (typeof v === 'string' && v.length ? v : null);

/** De onde o contato veio: anúncio (criativo) importado da Meta, conjunto, campanha; ou campanha do Nutra. */
export interface JourneyOrigin {
  adId: string | null; adName: string | null; adset: string | null; platformCampaign: string | null;
  campaign: string | null; headline: string | null; attribution: string | null;
}
function origin(o: Record<string, unknown> | null | undefined): JourneyOrigin | null {
  if (!o) return null;
  return {
    adId: s(o.ad_id), adName: s(o.ad_name), adset: s(o.adset), platformCampaign: s(o.platform_campaign),
    campaign: s(o.campaign), headline: s(o.headline), attribution: s(o.attribution),
  };
}
/** Nome para mostrar: nome do anúncio importado; senão o título do anúncio; senão o ID; senão a campanha. */
export function originLabel(o: JourneyOrigin | null): string | null {
  if (!o) return null;
  if (o.adName) return o.adName;
  if (o.headline) return `“${o.headline}”`;
  if (o.adId) return `Anúncio ${o.adId}`;
  return o.campaign ?? o.platformCampaign;
}

export type LiveKind = 'contact' | 'funnel' | 'answer' | 'handoff' | 'attendant' | 'sale' | 'meta';
export interface LiveEvent {
  at: string; kind: LiveKind; conversationId: string | null; orderId: string | null;
  who: string | null; text: string | null; cents: number | null; origin: JourneyOrigin | null;
}
export interface JourneyLive {
  generatedAt: string; inFunnel: number; waitingAttendant: number; waitingOldest: string | null;
  contactsToday: number; contactsTodayAd: number;
  salesToday: number; salesTodayCents: number; salesTodayAd: number; salesTodayAdCents: number;
  creatives: { origin: JourneyOrigin | null; contacts: number; orders: number; cents: number }[];
  feed: LiveEvent[];
}

/** Painel Tempo real: jornada anúncio → funil → atendente → venda (últimas 24 h) e criativos do dia. */
export async function journeyLive(tx: Tx, org: string): Promise<JourneyLive> {
  const { rows } = await guard(tx.query('select public.journey_live($1) as j', [org]));
  const j = rows[0].j;
  return {
    generatedAt: j.generated_at, inFunnel: n(j.in_funnel), waitingAttendant: n(j.waiting_attendant), waitingOldest: j.waiting_oldest ?? null,
    contactsToday: n(j.contacts_today), contactsTodayAd: n(j.contacts_today_ad),
    salesToday: n(j.sales_today), salesTodayCents: n(j.sales_today_cents), salesTodayAd: n(j.sales_today_ad), salesTodayAdCents: n(j.sales_today_ad_cents),
    creatives: (j.creatives as Record<string, unknown>[]).map((c) => ({ origin: origin(c.origin as Record<string, unknown>), contacts: n(c.contacts), orders: n(c.orders), cents: n(c.cents) })),
    feed: (j.feed as Record<string, unknown>[]).map((e) => ({
      at: String(e.at), kind: e.kind as LiveKind, conversationId: s(e.conversation_id), orderId: s(e.order_id),
      who: s(e.who), text: s(e.text), cents: e.cents === null || e.cents === undefined ? null : n(e.cents), origin: origin(e.origin as Record<string, unknown>),
    })),
  };
}

export type JourneyKind = 'contact' | 'funnel' | 'answer' | 'no_answer' | 'handoff' | 'end' | 'stop' | 'funnel_stopped' | 'funnel_failed' | 'attendant'
  | 'order_created' | 'sale' | 'meta_sent' | 'meta_pending' | 'meta_waiting' | 'meta_failed' | 'meta_skipped' | 'delivered' | 'received' | 'canceled';
export interface JourneyEvent { at: string; kind: JourneyKind; text: string | null; cents: number | null; orderId: string | null }
export interface CustomerJourney { origin: JourneyOrigin | null; ctwa: boolean; events: JourneyEvent[] }

/** Linha do tempo de um cliente, pela conversa ou pelo pedido. */
export async function customerJourney(tx: Tx, org: string, ref: { conversationId?: string | null; orderId?: string | null }): Promise<CustomerJourney | null> {
  const conv = ref.conversationId ? uuid.parse(ref.conversationId) : null;
  const order = ref.orderId ? uuid.parse(ref.orderId) : null;
  const { rows } = await guard(tx.query('select public.customer_journey($1,$2,$3) as j', [org, conv, order]));
  const j = rows[0]?.j;
  if (!j) return null;
  return {
    origin: origin(j.origin), ctwa: Boolean(j.ctwa),
    events: (j.events as Record<string, unknown>[]).map((e) => ({
      at: String(e.at), kind: e.kind as JourneyKind, text: s(e.text), cents: e.cents === null || e.cents === undefined ? null : n(e.cents), orderId: s(e.order_id),
    })),
  };
}

/** Quantos chegaram em cada passo do funil e quantos tocaram em cada botão. */
export interface FunnelStepStats { days: number; started: number; reached: Record<string, number>; answers: Record<string, Record<string, number>> }
export async function funnelStepStats(tx: Tx, org: string, funnelId: string, days = 30): Promise<FunnelStepStats> {
  const { rows } = await guard(tx.query('select public.funnel_step_stats($1,$2,$3) as j', [org, uuid.parse(funnelId), days]));
  const j = rows[0].j;
  const answers: Record<string, Record<string, number>> = {};
  for (const [k, v] of Object.entries(j.answers as Record<string, unknown>)) {
    const i = k.indexOf('|');
    const node = k.slice(0, i); const label = k.slice(i + 1);
    (answers[node] ??= {})[label] = n(v);
  }
  return {
    days: n(j.days), started: n(j.started),
    reached: Object.fromEntries(Object.entries(j.nodes as Record<string, unknown>).map(([k, v]) => [k, n(v)])),
    answers,
  };
}
