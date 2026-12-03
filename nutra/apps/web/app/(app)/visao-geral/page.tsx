import Link from 'next/link';
import { dashboardSummary } from '@nutra/domain';
import { FINANCIAL_STATUS, LOGISTICS_STATUS, formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate } from '@/lib/period';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { Bars, Progress } from '@/components/ui/bars';
import { Spotlight } from '@/components/ui/spotlight';

export const metadata = { title: 'Visão geral' };

export default async function Page() {
  const ctx = await requirePermission('dashboard.read');
  const s = await asCurrentUser((tx) => dashboardSummary(tx, ctx.org.organizationId));
  const ticket = s.month.orders ? Math.round(s.month.cents / s.month.orders) : 0;
  const logTotal = Object.values(s.logistics).reduce((a, b) => a + b, 0);
  const finTotal = Object.values(s.financial).reduce((a, b) => a + b, 0);
  const topSeller = Math.max(1, ...s.sellers.map((x) => x.cents));
  const topProd = Math.max(1, ...s.topProducts.map((x) => x.cents));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Principal" title="Visão geral" description={`Mês desde ${brDate(s.monthStart)} · valores de pedidos confirmados, calculados ao vivo no banco.`}>
        {ctx.permissions.has('realtime.read') && <Link href="/tempo-real" className="btn-secondary">Tempo real →</Link>}
      </PageHeader>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Spotlight className="card"><p className="text-[13px] text-forest-400">Vendido hoje</p><p className="mt-2 text-3xl font-extrabold text-forest-900">{formatBRL(s.today.cents)}</p><p className="mt-1 text-xs text-forest-400">{s.today.orders} pedido(s)</p></Spotlight>
        <Spotlight className="card"><p className="text-[13px] text-forest-400">Vendido no mês</p><p className="mt-2 text-3xl font-extrabold text-forest-900">{formatBRL(s.month.cents)}</p><p className="mt-1 text-xs text-forest-400">{s.month.orders} pedidos · ticket {formatBRL(ticket)}</p></Spotlight>
        <Spotlight className="card"><p className="text-[13px] text-forest-400">Recebido no mês</p><p className="mt-2 text-3xl font-extrabold text-leaf-600">{formatBRL(s.month.receivedCents)}</p><p className="mt-1 text-xs text-forest-400">{s.month.delivered} entregues no mês</p></Spotlight>
        <Spotlight className="card"><p className="text-[13px] text-forest-400">A receber</p><p className="mt-2 text-3xl font-extrabold text-amber-600">{formatBRL(s.toReceiveCents)}</p><p className="mt-1 text-xs text-forest-400">{s.month.canceled} cancelados no mês</p></Spotlight>
      </div>
      <section className="card">
        <div className="mb-3 flex items-baseline justify-between"><h2 className="text-lg font-bold text-forest-900">Vendas confirmadas · últimos 30 dias</h2>
          <span className="text-xs text-forest-400">{formatBRL(s.series.reduce((a, d) => a + d.cents, 0))}</span></div>
        <Bars data={s.series.map((d) => d.cents)} format={(v) => formatBRL(v)} label={(i) => s.series[i] ? brDate(s.series[i]!.day).slice(0, 5) : ''} />
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Logística (pedidos confirmados)</h2>
          {logTotal === 0 ? <p className="text-sm text-forest-400">Sem pedidos confirmados.</p> :
            <ul className="space-y-2">{Object.entries(s.logistics).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
              <li key={k}><div className="flex justify-between text-sm"><span>{LOGISTICS_STATUS[k as keyof typeof LOGISTICS_STATUS] ?? k}</span><span className="tabular-nums">{v}</span></div><Progress value={v} max={logTotal} /></li>))}</ul>}
        </section>
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Financeiro (pedidos confirmados)</h2>
          {finTotal === 0 ? <p className="text-sm text-forest-400">Sem pedidos confirmados.</p> :
            <ul className="space-y-2">{Object.entries(s.financial).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
              <li key={k}><div className="flex justify-between text-sm"><span>{FINANCIAL_STATUS[k as keyof typeof FINANCIAL_STATUS] ?? k}</span><span className="tabular-nums">{v}</span></div><Progress value={v} max={finTotal} /></li>))}</ul>}
        </section>
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Mais vendidos no mês</h2>
          {s.topProducts.length === 0 ? <p className="text-sm text-forest-400">Sem vendas no mês.</p> :
            <ol className="space-y-2">{s.topProducts.map((p) => (
              <li key={p.name}><div className="flex justify-between text-sm"><span>{p.name} <span className="text-forest-400">· {p.qty} un.</span></span><span className="tabular-nums">{formatBRL(p.cents)}</span></div><Progress value={p.cents} max={topProd} /></li>))}</ol>}
        </section>
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Vendedores no mês</h2>
          {s.sellers.length === 0 ? <p className="text-sm text-forest-400">Sem vendas no mês.</p> :
            <ol className="space-y-2">{s.sellers.map((p, i) => (
              <li key={p.name + i}><div className="flex justify-between text-sm"><span>{i + 1}. {p.name} <span className="text-forest-400">· {p.orders} pedidos</span></span><span className="tabular-nums">{formatBRL(p.cents)}</span></div><Progress value={p.cents} max={topSeller} /></li>))}</ol>}
        </section>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Rascunhos de pedido" value={s.drafts} sub="aguardando confirmação" />
        <Stat label="Funil em aberto" value={formatBRL(s.pipelineOpenCents)} sub={`${s.pipelineOpen} negócios`} />
        <Stat label="Tarefas abertas" value={s.tasksOpen} sub={s.tasksOverdue ? `${s.tasksOverdue} atrasada(s)` : 'nenhuma atrasada'} tone={s.tasksOverdue ? 'warn' : 'default'} />
        <Stat label="Clientes" value={s.customers} />
      </div>
    </div>
  );
}
