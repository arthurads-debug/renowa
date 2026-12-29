import type { Tx } from '@nutra/database';
import { FUNNEL_MIN, funnelStart, funnelTone, ORDER_STAGES, salesFunnel, type FunnelDay, type FunnelTone, type OrderStage, type SalesFunnel } from '@nutra/shared';
import { requirePermission } from './access';
import { checkPeriod, type Period } from './dashboards';
import { guard } from './errors';
import { adCampaignsPanel } from './marketing';

const n = (v: unknown) => Number(v ?? 0);

/** Funil do período: anúncios (só com `ads`, para quem vê tráfego) + pedidos por situação, com o período anterior e as últimas semanas. */
export async function salesFunnelReport(tx: Tx, org: string, raw: Period, ads: boolean): Promise<SalesFunnel> {
  const p = checkPeriod(raw); const start = funnelStart(p);
  await requirePermission(tx, org, 'reports.read');
  const days = new Map<string, FunnelDay>();
  const at = (day: string) => { let d = days.get(day); if (!d) days.set(day, d = { day, impressions: 0, clicks: 0, conversations: 0, stages: {} }); return d; };
  if (ads) {
    await requirePermission(tx, org, 'marketing.read');
    // as mesmas contas e campanhas que contam no painel de tráfego
    const { rows } = await guard(tx.query(`
      select to_char(d.day, 'YYYY-MM-DD') as day, sum(d.impressions) as impressions, sum(d.link_clicks) as clicks, sum(d.conversations) as conversations
        from public.ad_platform_daily d
        join public.ad_platform_campaigns pc on pc.id = d.platform_campaign_id
        join public.ad_accounts a on a.id = pc.ad_account_id and a.enabled
       where d.organization_id = $1 and d.day between $2::date and $3::date and (a.campaign_scope = 'all' or pc.counted)
       group by d.day`, [org, start, p.to]));
    for (const r of rows) Object.assign(at(String(r.day)), { impressions: n(r.impressions), clicks: n(r.clicks), conversations: n(r.conversations) });
  }
  const { rows } = await guard(tx.query<{ j: { day: string; stage: string; n: unknown; cents: unknown }[] }>('select public.sales_funnel_orders($1, $2::date, $3::date) as j', [org, start, p.to]));
  for (const r of rows[0]!.j) if ((ORDER_STAGES as readonly string[]).includes(r.stage)) at(r.day).stages[r.stage as OrderStage] = { n: n(r.n), cents: n(r.cents) };
  return salesFunnel([...days.values()], { from: p.from, to: p.to });
}

export interface FunnelCampaign {
  id: string; name: string; clicks: number; conversations: number; orders: number; spendCents: number; costPerOrderCents: number | null;
  talkRate: number | null; orderRate: number | null; talkTone: FunnelTone; orderTone: FunnelTone; costTone: FunnelTone;
}
/** Onde cada campanha perde gente, comparada com a média das campanhas do período. */
export async function salesFunnelCampaigns(tx: Tx, org: string, raw: Period, limit = 6): Promise<{ rows: FunnelCampaign[]; more: number }> {
  const p = checkPeriod(raw);
  const all = (await adCampaignsPanel(tx, org, { from: p.from, to: p.to })).filter((c) => c.spendCents > 0);
  const s = all.reduce((a, c) => ({ clicks: a.clicks + c.linkClicks, talks: a.talks + c.conversations, orders: a.orders + c.orders, spend: a.spend + c.spendCents }), { clicks: 0, talks: 0, orders: 0, spend: 0 });
  const avg = (a: number, b: number) => (b > 0 ? a / b : null);
  const rate = (a: number, b: number) => (b > 0 && a <= b ? a / b : null);
  const rows = all.slice(0, limit).map((c): FunnelCampaign => ({
    id: c.id, name: c.name, clicks: c.linkClicks, conversations: c.conversations, orders: c.orders, spendCents: c.spendCents,
    costPerOrderCents: c.orders > 0 ? Math.round(c.spendCents / c.orders) : null,
    talkRate: rate(c.conversations, c.linkClicks), orderRate: s.orders > 0 ? rate(c.orders, c.conversations) : null,
    talkTone: funnelTone(c.conversations, c.linkClicks, avg(s.talks, s.clicks), FUNNEL_MIN.talk), orderTone: funnelTone(c.orders, c.conversations, avg(s.orders, s.talks), FUNNEL_MIN.order),
    // pedidos por real investido: mais é melhor, então a mesma régua serve
    costTone: c.orders > 0 && all.length > 1 ? funnelTone(c.orders, c.spendCents, avg(s.orders, s.spend), 1) : 'none',
  }));
  return { rows, more: all.length - rows.length };
}
