import Link from 'next/link';
import { listAdAccounts, marketingReport, trafficDashboard } from '@nutra/domain';
import { CAMPAIGN_PLATFORM, CAMPAIGN_STATUS, businessDate, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate, periodFrom } from '@/lib/period';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { PeriodForm } from '@/components/ui/period-form';
import { Tone } from '@/components/ui/status-badge';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { TrafficDashboard } from '@/components/traffic/dashboard';
import { AdsAutoSync } from '@/components/traffic/ads-auto-sync';
import { MarketingNav, roasText } from './nav';
import { AdsViewPicker } from '@/components/traffic/ads-view-picker';
import { adsView } from '@/lib/ads-view';
import { Icon } from '@/components/ui/icons';

export const metadata = { title: 'Dashboard de tráfego' };
const GROUPS = { campaign: 'Por campanha', platform: 'Por plataforma', day: 'Por dia' } as const;
type SP = { p?: string; de?: string; ate?: string; por?: string };

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePermission('marketing.read');
  const sp = await searchParams;
  const { from, to, preset } = periodFrom(sp);
  const group = (Object.keys(GROUPS) as (keyof typeof GROUPS)[]).find((k) => k === sp.por) ?? 'campaign';
  const [view, r, dash, accountList] = await asCurrentUser(async (tx) => {
    const view = await adsView(tx, ctx.org.organizationId);
    const accounts = view.selected;
    return [
      view,
      await marketingReport(tx, ctx.org.organizationId, { from, to, group, accounts }),
      await trafficDashboard(tx, ctx.org.organizationId, { from, to, accounts }),
      await listAdAccounts(tx, ctx.org.organizationId),
    ] as const;
  });
  const t = r.totals;
  const live = accountList.filter((a) => a.enabled && a.available && (!view.selected || view.selected.includes(a.id)));
  const synced = live.map((a) => a.lastSyncedAt).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
  const label = (k: string | null, key: string) => key === 'none' ? 'Sem origem identificada'
    : group === 'platform' ? CAMPAIGN_PLATFORM[key] ?? key : group === 'day' ? brDate(key) : k ?? key;
  const empty = t.spendCents === 0 && t.orders === 0 && t.conversations === 0;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Marketing" title="Dashboard de tráfego"
        description="Investimento das contas de anúncio × conversas, pedidos e dinheiro recebido. Atualiza sozinho a cada minuto.">
        <AutoRefresh seconds={60} />
      </PageHeader>
      <MarketingNav current="/trafego" permissions={ctx.permissions} />
      {ctx.permissions.has('marketing.manage') && <AdsAutoSync />}
      <AdsViewPicker profiles={view.profiles} selected={view.selected} />
      <TrafficDashboard data={dash} today={businessDate()} accounts={live.length}
        lastSync={synced ? formatDateTime(synced) : null}
        connectHref={ctx.permissions.has('marketing.manage') ? '/trafego/conexoes' : null} />
      <details open={!!sp.por} className="group space-y-4 pt-2">
        <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-forest-600 hover:text-forest-900">
          <Icon name="back" className="h-4 w-4 shrink-0 rotate-180 transition group-open:-rotate-90" /> Detalhamento completo (período livre, por campanha, plataforma ou dia, com frustrado)
        </summary>
      <PeriodForm from={from} to={to} preset={preset}>
        <label className="label">Agrupar<select name="por" defaultValue={group} className="input mt-1">
          {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((k) => <option key={k} value={k}>{GROUPS[k]}</option>)}</select></label>
      </PeriodForm>

      {empty ? (
        <EmptyState title="Nada no período" text="Crie as campanhas, use os links com código no tracking e lance o investimento diário para ver o resultado aqui.">
          <Link href="/trafego/campanhas" className="btn mt-4 inline-flex">Ver campanhas</Link>
        </EmptyState>
      ) : (
        <>
          <section className="card overflow-x-auto p-0">
            <table className="table-cards w-full min-w-[860px] text-sm">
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
      </details>
    </div>
  );
}
