import Link from 'next/link';
import { realtimeSnapshot } from '@nutra/domain';
import { LOGISTICS_STATUS, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { Bars, Progress } from '@/components/ui/bars';
import { AutoRefresh } from '@/components/ui/auto-refresh';

export const metadata = { title: 'Tempo real' };

export default async function Page() {
  const ctx = await requirePermission('realtime.read');
  const s = await asCurrentUser((tx) => realtimeSnapshot(tx, ctx.org.organizationId));
  const top = Math.max(1, ...s.ranking.map((r) => r.cents));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Principal" title="Tempo real" description={`Hoje, pedidos confirmados. Gerado às ${formatDateTime(s.generatedAt)}.`}>
        <AutoRefresh />
        {ctx.permissions.has('realtime.tv') && <Link href="/tv" className="btn-secondary" target="_blank">Modo TV ↗</Link>}
      </PageHeader>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Vendido hoje" value={formatBRL(s.cents)} />
        <Stat label="Pedidos hoje" value={s.orders} />
        <Stat label="Na última hora" value={s.lastHour} />
        <Stat label="Entregues hoje" value={s.deliveredToday} />
      </div>
      <section className="card">
        <h2 className="mb-3 text-lg font-bold text-forest-900">Por hora</h2>
        <Bars data={s.hourly.map((h) => h.cents)} format={(v) => formatBRL(v)} label={(i) => `${String(i).padStart(2, '0')}h`} />
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Ranking do dia</h2>
          {s.ranking.length === 0 ? <p className="text-sm text-forest-400">Nenhuma venda confirmada hoje.</p> :
            <ol className="space-y-3">{s.ranking.map((r, i) => (
              <li key={r.name + i}><div className="flex justify-between text-sm"><span className="font-semibold">{['🥇', '🥈', '🥉'][i] ?? `${i + 1}.`} {r.name}</span><span className="tabular-nums">{formatBRL(r.cents)} · {r.orders}</span></div><Progress value={r.cents} max={top} /></li>))}</ol>}
        </section>
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Últimos pedidos</h2>
          {s.recent.length === 0 ? <p className="text-sm text-forest-400">Nenhum pedido confirmado hoje.</p> :
            <ul className="divide-y divide-forest-50">{s.recent.map((r) => (
              <li key={r.number} className="flex items-center justify-between py-2 text-sm">
                <span><b>#{r.number}</b> <span className="text-forest-400">· {new Intl.DateTimeFormat('pt-BR', { timeStyle: 'short', timeZone: 'America/Belem' }).format(new Date(r.confirmedAt))} · {LOGISTICS_STATUS[r.logistics as keyof typeof LOGISTICS_STATUS] ?? r.logistics}</span></span>
                <span className="font-semibold tabular-nums">{formatBRL(r.totalCents)}</span>
              </li>))}</ul>}
        </section>
      </div>
    </div>
  );
}
