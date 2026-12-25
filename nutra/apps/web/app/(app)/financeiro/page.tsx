import Link from 'next/link';
import { financeSummary } from '@nutra/domain';
import { PAYMENT_METHOD, formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { PeriodForm } from '@/components/ui/period-form';
import { SERIES_MODE, groupSeries, periodFrom, periodName } from '@/lib/period';
import { Progress } from '@/components/ui/bars';
import { FinanceNav } from './nav';

export const metadata = { title: 'Financeiro' };

export default async function Page({ searchParams }: { searchParams: Promise<{ p?: string; de?: string; ate?: string }> }) {
  const ctx = await requirePermission('finance.read');
  const period = periodFrom(await searchParams);
  const s = await asCurrentUser((tx) => financeSummary(tx, ctx.org.organizationId, period));
  const chart = groupSeries(s.series, ['in', 'out'] as const);
  const per = periodName(period).toLowerCase();
  const methods = Object.entries(s.byMethod).sort((a, b) => b[1] - a[1]);
  const methodTotal = methods.reduce((a, [, v]) => a + v, 0);
  const in30 = s.series.reduce((a, p) => a + p.in, 0);
  const out30 = s.series.reduce((a, p) => a + p.out, 0);
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Financeiro" title="Visão geral" description="Dinheiro que entrou, que falta entrar e que precisa sair. Tudo calculado no banco a partir dos pedidos, recebimentos e contas lançadas." />
      <FinanceNav current="/financeiro" permissions={ctx.permissions} />
      {ctx.permissions.has('finance.manage') && (
        <section className="grid gap-3 sm:grid-cols-3" aria-label="Ações rápidas">
          {[
            { href: '/financeiro/receber', icon: '✓', tone: 'bg-leaf-500', title: 'Confirmar pagamento', text: 'Cliente pagou por Pix e a plataforma não identificou' },
            { href: '/financeiro/pagar#lancar', icon: '+', tone: 'bg-forest-900', title: 'Lançar despesa', text: 'Anúncios, frete, mercadoria, salários e outras saídas' },
            { href: '/financeiro/receber?bucket=overdue', icon: '✕', tone: 'bg-red-500', title: 'Marcar frustrado', text: 'Entregue e não pago: cobre ou dê como frustrado' },
          ].map((x) => (
            <Link key={x.title} href={x.href} className="card group flex items-center gap-3 !p-4 transition hover:border-leaf-300 hover:shadow-md">
              <span aria-hidden className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl text-lg font-bold text-white ${x.tone}`}>{x.icon}</span>
              <span className="min-w-0"><b className="block text-forest-900">{x.title}</b><span className="text-xs text-forest-500">{x.text}</span></span>
              <span aria-hidden className="ml-auto text-forest-300 transition group-hover:translate-x-0.5 group-hover:text-leaf-600">→</span>
            </Link>
          ))}
        </section>
      )}
      <PeriodForm {...period} />
      <Link href="/financeiro/receber" className="m-hero block lg:hidden">
        <p className="m-sub">A receber</p><p className="m-big">{formatBRL(s.toReceiveCents)}</p>
        <span className="m-pill">{formatBRL(s.toReceiveDeliveredCents)}</span><span className="m-sub ml-2">já entregues</span>
      </Link>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="A receber" value={formatBRL(s.toReceiveCents)} sub={<>
          {formatBRL(s.toReceiveDeliveredCents)} de pedidos já entregues
          {s.returningCount > 0 && <Link href="/financeiro/receber?bucket=returning" className="mt-0.5 block hover:underline">
            fora: {formatBRL(s.returningCents)} voltando ao remetente ({s.returningCount})</Link>}
        </>} />
        <Stat label={`Recebido · ${per}`} value={formatBRL(s.receivedMonthCents)} sub={`hoje: ${formatBRL(s.receivedTodayCents)}`} />
        <Stat label={`Pago · ${per}`} value={formatBRL(s.paidMonthCents)} sub={`${formatBRL(s.payablesNext7Cents)} vencem em 7 dias`} />
        <Stat label="Despesas vencidas" value={formatBRL(s.payablesOverdueCents)} tone={s.payablesOverdueCount ? 'bad' : 'default'}
          sub={s.payablesOverdueCount ? <Link href="/financeiro/pagar?status=overdue" className="font-semibold text-red-600 hover:underline">{s.payablesOverdueCount} despesa(s) em atraso</Link> : 'nenhuma em atraso'} />
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Entregue e não pago há +7 dias" value={formatBRL(s.overdueCents)} tone={s.overdueCount ? 'warn' : 'default'}
          sub={<Link href="/financeiro/receber?bucket=overdue" className="hover:underline">{s.overdueCount} pedido(s) para cobrar</Link>} />
        <Stat label={`Frustrado · ${per}`} value={formatBRL(s.frustratedMonthCents)} tone={s.frustratedMonthCents ? 'bad' : 'default'}
          sub={<Link href="/financeiro/frustrados" className="hover:underline">ver pedidos frustrados</Link>} />
        <Stat label="Taxa de frustração" value={s.frustrationRate !== null ? `${s.frustrationRate.toLocaleString('pt-BR')}%` : '—'} sub="entregues de 7 a 60 dias atrás" />
        <Stat label="Sem conciliar" value={s.unreconciledCount} tone={s.unreconciledCount ? 'warn' : 'default'} sub={`${formatBRL(s.unreconciledCents)} a conferir no extrato`} />
      </div>

      <section className="card">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-forest-900">Entradas e saídas · {per}</h2>
            <p className="text-xs text-forest-400">Recebimentos de clientes × contas pagas, {SERIES_MODE[chart.mode]}</p>
          </div>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs [&>span]:whitespace-nowrap">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-leaf-500" />Entradas {formatBRL(in30)}</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-amber-400" />Saídas {formatBRL(out30)}</span>
            <span className={`font-semibold ${in30 - out30 >= 0 ? 'text-leaf-700' : 'text-red-600'}`}>Saldo {formatBRL(in30 - out30)}</span>
          </p>
        </div>
        <CashChart series={chart.rows} />
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card">
          <h2 className="text-lg font-bold text-forest-900">Formas de pagamento · {per}</h2>
          {methods.length === 0 ? <p className="mt-3 text-sm text-forest-400">Nenhum recebimento no período.</p> : (
            <ul className="mt-4 space-y-3">{methods.map(([m, v]) => (
              <li key={m}>
                <div className="mb-1 flex justify-between text-xs"><span className="font-semibold text-forest-700">{PAYMENT_METHOD[m] ?? m}</span>
                  <span className="tabular-nums text-forest-400">{formatBRL(v)} · {Math.round((v / Math.max(1, methodTotal)) * 100)}%</span></div>
                <Progress value={v} max={methods[0]![1]} />
              </li>))}
            </ul>
          )}
        </section>
        <section className="card">
          <h2 className="text-lg font-bold text-forest-900">Integrações do financeiro</h2>
          <ul className="mt-3 space-y-2 text-sm text-forest-600">
            <li><b>Recebimentos:</b> pedido que a AfterPay dá como pago entra sozinho em Recebimentos, já conferido; pagamento feito por fora é registrado aqui pela equipe. O rastreio e a entrega também chegam sozinhos pela AfterPay — <Link href="/admin/integracoes/paylog" className="font-semibold text-brand-700 hover:underline">como ligar</Link>.</li>
            <li><b>Notas fiscais:</b> registro das notas em <Link href="/financeiro/notas" className="font-semibold text-brand-700 hover:underline">Notas fiscais</Link>; emissão automática depende de contratar um emissor com API.</li>
            <li><b>Extrato bancário:</b> a conciliação é feita conferindo o extrato do banco ou da maquininha em Conciliação.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}

function CashChart({ series }: { series: { key: string; label: string; in: number; out: number }[] }) {
  const H = 160;
  const max = Math.max(1, ...series.map((p) => Math.max(p.in, p.out)));
  const w = 100 / Math.max(1, series.length);
  return (
    <div className="mt-4">
      <svg viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" className="h-44 w-full overflow-visible" role="img" aria-label="Entradas e saídas por dia">
        {[0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2="100" y1={H * f} y2={H * f} stroke="#D6E4DD" strokeWidth=".3" strokeDasharray="1 1" vectorEffect="non-scaling-stroke" />)}
        {series.map((p, i) => {
          const hi = (p.in / max) * (H - 4);
          const ho = (p.out / max) * (H - 4);
          return (
            <g key={p.key}>
              <rect x={i * w + w * 0.12} width={w * 0.36} y={H - hi} height={Math.max(hi, 0.6)} rx={0.5} fill={p.in ? '#44904F' : '#D6E4DD'}
                className="origin-bottom animate-barUp" style={{ animationDelay: `${i * 15}ms`, transformBox: 'fill-box' }}>
                <title>{`${p.label} · entradas ${formatBRL(p.in)}`}</title>
              </rect>
              <rect x={i * w + w * 0.52} width={w * 0.36} y={H - ho} height={Math.max(ho, 0.6)} rx={0.5} fill={p.out ? '#FBBF24' : '#D6E4DD'}
                className="origin-bottom animate-barUp" style={{ animationDelay: `${i * 15 + 8}ms`, transformBox: 'fill-box' }}>
                <title>{`${p.label} · saídas ${formatBRL(p.out)}`}</title>
              </rect>
            </g>
          );
        })}
      </svg>
      {series.length > 0 && (
        <div className={`mt-2 flex text-[10px] text-forest-300 ${series.length === 1 ? 'justify-center' : 'justify-between'}`}>
          {[...new Set([0, Math.floor((series.length - 1) / 2), series.length - 1])].map((i) => <span key={i}>{series[i]!.label}</span>)}
        </div>
      )}
    </div>
  );
}
