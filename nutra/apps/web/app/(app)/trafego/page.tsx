import Link from 'next/link';
import { marketingReport } from '@nutra/domain';
import { CAMPAIGN_PLATFORM, CAMPAIGN_STATUS, formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate, periodFrom } from '@/lib/period';
import { EmptyState, PageHeader, Stat } from '@/components/ui/page-header';
import { PeriodForm } from '@/components/ui/period-form';
import { Tone } from '@/components/ui/status-badge';
import { Bars } from '@/components/ui/bars';
import { MarketingNav, roasText } from './nav';

export const metadata = { title: 'Visão de tráfego' };
const GROUPS = { campaign: 'Por campanha', platform: 'Por plataforma', day: 'Por dia' } as const;
type SP = { de?: string; ate?: string; por?: string };

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePermission('marketing.read');
  const sp = await searchParams;
  const { from, to } = periodFrom(sp);
  const group = (Object.keys(GROUPS) as (keyof typeof GROUPS)[]).find((k) => k === sp.por) ?? 'campaign';
  const [r, daily] = await asCurrentUser(async (tx) => [
    await marketingReport(tx, ctx.org.organizationId, { from, to, group }),
    await marketingReport(tx, ctx.org.organizationId, { from, to, group: 'day' }),
  ] as const);
  const t = r.totals;
  const days = daily.rows;
  const label = (k: string | null, key: string) => key === 'none' ? 'Sem origem identificada'
    : group === 'platform' ? CAMPAIGN_PLATFORM[key] ?? key : group === 'day' ? brDate(key) : k ?? key;
  const empty = t.spendCents === 0 && t.orders === 0 && t.conversations === 0;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Marketing" title="Visão de tráfego"
        description="Investimento lançado pela equipe × conversas e pedidos atribuídos às campanhas. ROAS sobre o que já foi recebido desses pedidos (dinheiro no caixa), não sobre o vendido." />
      <MarketingNav current="/trafego" permissions={ctx.permissions} />
      <PeriodForm from={from} to={to}>
        <label className="label">Agrupar<select name="por" defaultValue={group} className="input mt-1">
          {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((k) => <option key={k} value={k}>{GROUPS[k]}</option>)}</select></label>
      </PeriodForm>

      {empty ? (
        <EmptyState title="Nada no período" text="Crie as campanhas, use os links com código no tracking e lance o investimento diário para ver o resultado aqui.">
          <Link href="/trafego/campanhas" className="btn mt-4 inline-flex">Ver campanhas</Link>
        </EmptyState>
      ) : (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Investimento" value={formatBRL(t.spendCents)} sub={`${brDate(from)} a ${brDate(to)}`} />
            <Stat label="Pedidos atribuídos" value={t.attributedOrders} sub={`de ${t.orders} confirmados · ${formatBRL(t.attributedRevenueCents)} vendidos`} />
            <Stat label="CPA" value={t.cpaCents === null ? '—' : formatBRL(t.cpaCents)} sub="investimento ÷ pedidos atribuídos" />
            <Stat label="ROAS (recebido)" value={roasText(t.roas)} sub={`${formatBRL(t.attributedReceivedCents)} recebidos · vendido ${roasText(t.roasBooked)}`}
              tone={t.roas !== null && t.roas < 1 ? 'warn' : 'default'} />
          </section>

          {days.length > 1 && (
            <section className="grid gap-4 lg:grid-cols-2">
              <div className="card"><h2 className="font-bold text-forest-900">Investimento por dia</h2>
                <div className="mt-3"><Bars data={days.map((d) => d.spendCents)} format={(v) => formatBRL(v)} label={(i) => brDate(days[i]!.key).slice(0, 5)} /></div></div>
              <div className="card"><h2 className="font-bold text-forest-900">Pedidos confirmados por dia</h2>
                <div className="mt-3"><Bars data={days.map((d) => d.orders)} label={(i) => brDate(days[i]!.key).slice(0, 5)} /></div></div>
            </section>
          )}

          <section className="card overflow-x-auto p-0">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-forest-50/60 text-left text-xs uppercase tracking-wide text-forest-400">
                <tr><th className="px-4 py-3">{GROUPS[group].replace('Por ', '')}</th><th className="px-3 py-3 text-right">Investido</th><th className="px-3 py-3 text-right">Cliques</th>
                  <th className="px-3 py-3 text-right">Conversas</th><th className="px-3 py-3 text-right">Pedidos</th><th className="px-3 py-3 text-right">CPA</th>
                  <th className="px-3 py-3 text-right">Vendido</th><th className="px-3 py-3 text-right">Recebido</th><th className="px-3 py-3 text-right">Frustrado</th><th className="px-4 py-3 text-right">ROAS</th></tr>
              </thead>
              <tbody className="divide-y divide-forest-50">{r.rows.map((x) => (
                <tr key={x.key} className={x.key === 'none' ? 'text-forest-400' : ''}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-forest-900">{label(x.label, x.key)}</p>
                    {group === 'campaign' && x.platform && <p className="mt-0.5 flex items-center gap-1.5 text-xs text-forest-400">{CAMPAIGN_PLATFORM[x.platform] ?? x.platform}
                      {x.status && x.status !== 'active' && <Tone tone="muted">{CAMPAIGN_STATUS[x.status] ?? x.status}</Tone>}</p>}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{formatBRL(x.spendCents)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{x.clicks || '—'}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{x.conversations}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{x.orders}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{x.cpaCents === null ? '—' : formatBRL(x.cpaCents)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{formatBRL(x.revenueCents)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{formatBRL(x.receivedCents)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{x.frustratedCents ? formatBRL(x.frustratedCents) : '—'}</td>
                  <td className={`px-4 py-3 text-right font-bold tabular-nums ${x.roas !== null && x.roas < 1 ? 'text-amber-700' : 'text-forest-900'}`}>{roasText(x.roas)}</td>
                </tr>))}
              </tbody>
            </table>
          </section>
          <p className="text-xs text-forest-400">Conversas contam pela data de entrada; pedidos pela confirmação; investimento pelo dia lançado. A origem é o primeiro toque: anúncio Click-to-WhatsApp, código #XXXXX na mensagem ou informada pela equipe.</p>
        </>
      )}
    </div>
  );
}
