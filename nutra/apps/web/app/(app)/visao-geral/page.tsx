import { dashboardSummary, salesFunnelReport } from '@nutra/domain';
import { buildMenu, formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { SERIES_MODE, addDays, brDate, groupSeries, periodFrom, periodName } from '@/lib/period';
import { Overview } from '@/components/home/overview';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { LiveRefresh } from '@/components/ui/live-refresh';
import { PageHeader } from '@/components/ui/page-header';
import { PeriodForm } from '@/components/ui/period-form';

export const metadata = { title: 'Visão geral' };

export default async function Page({ searchParams }: { searchParams: Promise<{ p?: string; de?: string; ate?: string }> }) {
  const ctx = await requirePermission('dashboard.read'); const org = ctx.org.organizationId;
  const period = periodFrom(await searchParams); const oneDay = period.from === period.to;
  const [s, days, f] = await asCurrentUser(async (tx) => {
    const s = await dashboardSummary(tx, org, period);
    // um dia sozinho não mostra ritmo: o gráfico traz os 14 dias até ele
    return [s, oneDay ? (await dashboardSummary(tx, org, { from: addDays(period.from, -13), to: period.to })).series : s.series,
      ctx.permissions.has('reports.read') ? await salesFunnelReport(tx, org, period, false) : null] as const;
  });
  const chart = groupSeries(days, ['cents', 'orders'] as const);
  const best = chart.rows.reduce<(typeof chart.rows)[number] | null>((a, r) => (r.cents > (a?.cents ?? 0) ? r : a), null);
  const word = { day: 'melhor dia', week: 'melhor semana', month: 'melhor mês' }[chart.mode];
  const caption = oneDay ? 'últimos 14 dias' : best ? `${word}: ${best.label}, ${formatBRL(best.cents)}` : SERIES_MODE[chart.mode];
  // só vira link o que a pessoa pode abrir
  const pages = buildMenu(ctx.permissions).flatMap((x) => x.items).filter((i) => i.status === 'available').map((i) => i.href);
  const open = (href: string) => { const path = href.split('?')[0]!; return pages.some((p) => path === p || path.startsWith(`${p}/`)); };
  return (
    <div className="space-y-4">
      <PageHeader eyebrow={oneDay ? brDate(period.from) : `${brDate(period.from)} a ${brDate(period.to)}`} title="Visão geral">{ctx.permissions.has('realtime.read') ? <LiveRefresh /> : <AutoRefresh seconds={60} />}<div className="head-period"><PeriodForm {...period} /></div></PageHeader>
      <Overview s={s} f={f} label={periodName(period)} oneDay={oneDay} isToday={oneDay && period.to === s.todayDate} bars={chart.rows} barsOn={oneDay ? period.to : best?.key ?? null} caption={caption} open={open} />
    </div>
  );
}
