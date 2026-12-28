import Link from 'next/link';
import { dashboardSummary } from '@nutra/domain';
import { FINANCIAL_STATUS, LOGISTICS_STATUS, formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { SERIES_MODE, groupSeries, periodFrom, periodName } from '@/lib/period';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { Bars, Progress } from '@/components/ui/bars';
import { Spotlight } from '@/components/ui/spotlight';
import { PeriodForm } from '@/components/ui/period-form';

export const metadata = { title: 'Visão geral' };

export default async function Page({ searchParams }: { searchParams: Promise<{ p?: string; de?: string; ate?: string }> }) {
  const ctx = await requirePermission('dashboard.read');
  const period = periodFrom(await searchParams);
  const s = await asCurrentUser((tx) => dashboardSummary(tx, ctx.org.organizationId, period));
  const per = periodName(period).toLowerCase();
  const chart = groupSeries(s.series, ['cents', 'orders'] as const);
  const ticket = s.month.orders ? Math.round(s.month.cents / s.month.orders) : 0;
  const logTotal = Object.values(s.logistics).reduce((a, b) => a + b, 0);
  const finTotal = Object.values(s.financial).reduce((a, b) => a + b, 0);
  const topSeller = Math.max(1, ...s.sellers.map((x) => x.cents));
  const topProd = Math.max(1, ...s.topProducts.map((x) => x.cents));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Principal" title="Visão geral" description="Valores de pedidos confirmados no período escolhido, calculados ao vivo no banco.">
        {ctx.permissions.has('realtime.read') && <Link href="/tempo-real" className="btn-secondary">Tempo real →</Link>}
      </PageHeader>
      <PeriodForm {...period} />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Spotlight className="card"><p className="text-[13px] text-forest-400">Vendido hoje</p><p className="mt-2 text-2xl font-bold max-lg:whitespace-nowrap max-lg:text-[19px] max-lg:leading-7 text-forest-900">{formatBRL(s.today.cents)}</p><p className="mt-1 text-xs text-forest-400">{s.today.orders} pedido(s)</p></Spotlight>
        <Spotlight className="card"><p className="text-[13px] text-forest-400">Vendido · {per}</p><p className="mt-2 text-2xl font-bold max-lg:whitespace-nowrap max-lg:text-[19px] max-lg:leading-7 text-forest-900">{formatBRL(s.month.cents)}</p><p className="mt-1 text-xs text-forest-400">{s.month.orders} pedidos · ticket {formatBRL(ticket)}</p></Spotlight>
        <Spotlight className="card"><p className="text-[13px] text-forest-400">Recebido · {per}</p><p className="mt-2 text-2xl font-bold max-lg:whitespace-nowrap max-lg:text-[19px] max-lg:leading-7 text-leaf-600">{formatBRL(s.month.receivedCents)}</p><p className="mt-1 text-xs text-forest-400">{s.month.delivered} entregues no período</p></Spotlight>
        <Spotlight className="card"><p className="text-[13px] text-forest-400">A receber</p><p className="mt-2 text-2xl font-bold max-lg:whitespace-nowrap max-lg:text-[19px] max-lg:leading-7 text-amber-600">{formatBRL(s.toReceiveCents)}</p><p className="mt-1 text-xs text-forest-400">{s.returningCount > 0 ? `fora ${formatBRL(s.returningCents)} voltando ao remetente` : `${s.month.canceled} cancelados no período`}</p></Spotlight>
      </div>
      <section className="card">
        <div className="mb-3 flex items-baseline justify-between gap-3"><h2 className="text-lg font-bold text-forest-900">Vendas confirmadas · {per} <span className="text-sm font-normal text-forest-400">({SERIES_MODE[chart.mode]})</span></h2>
          <span className="shrink-0 whitespace-nowrap text-xs text-forest-400">{formatBRL(s.series.reduce((a, d) => a + d.cents, 0))}</span></div>
        <Bars data={chart.rows.map((d) => d.cents)} format={(v) => formatBRL(v)} label={(i) => chart.rows[i]?.label ?? ''} />
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Logística (confirmados no período)</h2>
          {logTotal === 0 ? <p className="text-sm text-forest-400">Sem pedidos confirmados no período.</p> :
            <ul className="space-y-2">{Object.entries(s.logistics).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
              <li key={k}><div className="flex justify-between text-sm"><span>{LOGISTICS_STATUS[k as keyof typeof LOGISTICS_STATUS] ?? k}</span><span className="tabular-nums">{v}</span></div><Progress value={v} max={logTotal} /></li>))}</ul>}
        </section>
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Financeiro (confirmados no período)</h2>
          {finTotal === 0 ? <p className="text-sm text-forest-400">Sem pedidos confirmados.</p> :
            <ul className="space-y-2">{Object.entries(s.financial).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
              <li key={k}><div className="flex justify-between text-sm"><span>{FINANCIAL_STATUS[k as keyof typeof FINANCIAL_STATUS] ?? k}</span><span className="tabular-nums">{v}</span></div><Progress value={v} max={finTotal} /></li>))}</ul>}
        </section>
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Mais vendidos · {per}</h2>
          {s.topProducts.length === 0 ? <p className="text-sm text-forest-400">Sem vendas no período.</p> :
            <ol className="space-y-2">{s.topProducts.map((p) => (
              <li key={p.name}><div className="flex justify-between gap-3 text-sm"><span>{p.name} <span className="text-forest-400">· {p.qty} un.</span></span><span className="shrink-0 whitespace-nowrap tabular-nums">{formatBRL(p.cents)}</span></div><Progress value={p.cents} max={topProd} /></li>))}</ol>}
        </section>
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Vendedores · {per}</h2>
          {s.sellers.length === 0 ? <p className="text-sm text-forest-400">Sem vendas no período.</p> :
            <ol className="space-y-2">{s.sellers.map((p, i) => (
              <li key={p.name + i}><div className="flex justify-between gap-3 text-sm"><span>{i + 1}. {p.name} <span className="text-forest-400">· {p.orders} pedidos</span></span><span className="shrink-0 whitespace-nowrap tabular-nums">{formatBRL(p.cents)}</span></div><Progress value={p.cents} max={topSeller} /></li>))}</ol>}
        </section>
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Rascunhos de pedido" value={s.drafts} sub="aguardando confirmação" />
        <Stat label="Funil em aberto" value={formatBRL(s.pipelineOpenCents)} sub={`${s.pipelineOpen} negócios`} />
        <Stat label="Tarefas abertas" value={s.tasksOpen} sub={s.tasksOverdue ? `${s.tasksOverdue} atrasada(s)` : 'nenhuma atrasada'} tone={s.tasksOverdue ? 'warn' : 'default'} />
        <Stat label="Clientes" value={s.customers} />
      </div>
    </div>
  );
}
