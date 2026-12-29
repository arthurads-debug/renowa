import Link from 'next/link';
import type { ExecutiveSummary, ProfitReport } from '@nutra/domain';
import { EXPECTED_FRUSTRATION, forecast, formatBRL } from '@nutra/shared';
import { CountUp } from '@/components/ui/count-up';
import { Icon } from '@/components/ui/icons';
import { NewSale } from './new-sale';

const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.max(0, (a / b) * 100)) : 0);

/** Vendas somadas dia a dia, em linha. Só aparece com mais de um dia no período. */
export function SalesLine({ days }: { days: { day: string; cents: number }[] }) {
  let sum = 0;
  const v = days.map((d) => (sum += d.cents));
  if (v.length < 2 || sum <= 0) return null;
  const x = (i: number) => 4 + (i / (v.length - 1)) * 293; const y = (n: number) => 58 - (n / sum) * 46;
  const p = v.map((n, i) => `${x(i).toFixed(1)},${y(n).toFixed(1)}`).join(' ');
  const path = `M${p.replaceAll(' ', 'L')}`;
  const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  return (
    <>
      <svg viewBox="0 0 301 64" className="mt-2 block w-full" role="img" aria-label={`Vendas somadas de ${dm(days[0]!.day)} a ${dm(days.at(-1)!.day)}`}>
        <defs><linearGradient id="sales-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#CFF5A8" stopOpacity=".42" /><stop offset="1" stopColor="#CFF5A8" stopOpacity="0" /></linearGradient></defs>
        <polygon points={`4,62 ${p} 297,62`} fill="url(#sales-area)" className="glow-fade" />
        <path d={path} fill="none" stroke="#CFF5A8" strokeOpacity=".22" strokeWidth="6" strokeLinejoin="round" strokeLinecap="round" className="glow-fade" />
        <path d={path} pathLength={1} fill="none" stroke="#EEFBDD" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" className="glow-line" />
        <circle r="2.6" fill="#fff" className="glow-run" style={{ offsetPath: `path('${path}')` }} />
        <circle cx="296.5" cy={y(sum)} r="3.4" fill="#fff" className="glow-fade" />
      </svg>
      <p className="m-sub flex justify-between !text-xs"><span>{dm(days[0]!.day)}</span><span>soma até {dm(days.at(-1)!.day)}</span></p>
    </>
  );
}

export interface Todo { icon: string; title: string; text: string; value?: string; href: string; bad?: boolean; /** cor do ícone no computador */ tone?: 'lime' | 'amber' | 'sky' | 'coral' | 'leaf' }
export function TodoList({ items, title = 'Precisa de você', empty = 'Tudo em dia. Nada precisa de você agora.' }: { items: Todo[]; title?: string; empty?: string }) {
  return (
    <section className="card !pb-1.5">
      <h2 className="text-sm font-bold text-forest-900">{title}</h2>
      {items.length === 0 ? <p className="flex items-center gap-2 py-3 text-sm text-leaf-600"><Icon name="check" />{empty}</p> : (
        <ul className="mt-1 divide-y divide-forest-100">{items.map((t) => (
          <li key={t.title + t.text}><Link href={t.href} className="flex min-h-[60px] items-center gap-3 py-2">
            <span className={`m-ic ${t.bad ? '!bg-red-50 !text-red-600' : ''}`}><Icon name={t.icon} className="h-5 w-5" /></span>
            <span className="min-w-0 flex-1"><b className="block text-sm leading-snug text-forest-900">{t.title}</b><span className="block text-xs text-forest-500">{t.text}</span></span>
            {t.value ? <b className="whitespace-nowrap text-sm tabular-nums text-forest-900">{t.value}</b> : <span className="text-forest-400"><Icon name="next" /></span>}
          </Link></li>))}
        </ul>
      )}
    </section>
  );
}

const n = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;
/** O que precisa de alguém, do mais grave para o menos grave, com o valor e a tela onde se resolve. */
export function todosOf(s: ExecutiveSummary, profit: ProfitReport | null, canSetCosts: boolean): Todo[] {
  const a: Todo[] = []; const f = s.finance, l = s.logistics, st = s.stock, sv = s.service, sa = s.sales;
  if (f?.overdueCount) a.push({ bad: true, icon: 'inbox', title: 'Entregues e não pagos há +7 dias', text: n(f.overdueCount, 'pedido para cobrar', 'pedidos para cobrar'), value: formatBRL(f.overdueCents), href: '/financeiro/receber?bucket=overdue' });
  if (f?.payablesOverdueCount) a.push({ bad: true, icon: 'file', title: 'Despesas vencidas', text: n(f.payablesOverdueCount, 'conta em atraso', 'contas em atraso'), value: formatBRL(f.payablesOverdueCents), href: '/financeiro/pagar?status=overdue' });
  if (st?.out) a.push({ bad: true, icon: 'box', title: 'Sem estoque', text: n(st.out, 'produto acabou', 'produtos acabaram'), href: '/estoque' });
  if (f && f.frustrationRate !== null && f.frustrationRate >= 20) a.push({ bad: true, icon: 'alert', title: `Frustração em ${f.frustrationRate.toLocaleString('pt-BR')}%`, text: 'dos pedidos entregues em 60 dias', href: '/financeiro/frustrados' });
  if (f && f.toCollectCount > f.overdueCount) a.push({ tone: 'lime', icon: 'inbox', title: 'Entregues e não pagos', text: n(f.toCollectCount, 'pedido para cobrar', 'pedidos para cobrar'), value: formatBRL(f.toCollectCents), href: '/financeiro/receber?bucket=delivered' });
  if (f?.payablesTodayCount) a.push({ tone: 'amber', icon: 'file', title: 'Contas vencendo hoje', text: n(f.payablesTodayCount, 'conta', 'contas'), value: formatBRL(f.payablesTodayCents), href: '/financeiro/pagar' });
  if (l?.incidentsOpen) a.push({ tone: 'coral', icon: 'alert', title: 'Ocorrências de entrega', text: `${l.incidentsOpen} em aberto`, href: '/ocorrencias' });
  if (l?.stalled) a.push({ tone: 'coral', icon: 'logistica', title: 'Envios parados', text: `${n(l.stalled, 'envio', 'envios')} há mais de ${l.stalledDays} dias`, href: '/rastreamento?status=stalled' });
  if (st?.critical) a.push({ tone: 'amber', icon: 'layers', title: 'Estoque acabando', text: `${n(st.critical, 'produto', 'produtos')} antes da reposição chegar`, href: '/estoque' });
  if (sv?.queue) a.push({ tone: 'sky', icon: 'comercial', title: 'Conversas na fila', text: `${sv.queue} sem atendente`, href: '/atendimentos' });
  if (sa?.tasksOverdue) a.push({ icon: 'check', title: 'Tarefas atrasadas', text: n(sa.tasksOverdue, 'tarefa', 'tarefas'), href: '/tarefas' });
  if (sa?.drafts) a.push({ icon: 'bag', title: 'Pedidos em rascunho', text: `${sa.drafts} esperando confirmação`, href: '/pedidos?commercial=draft' });
  if (l?.awaitingShipment) a.push({ tone: 'amber', icon: 'box', title: 'Aguardando envio', text: n(l.awaitingShipment, 'pedido', 'pedidos'), href: '/rastreamento?status=awaiting_shipment' });
  if (f?.unreconciledCount) a.push({ icon: 'scale', title: n(f.unreconciledCount, 'recebimento', 'recebimentos'), text: 'conferir no extrato', value: formatBRL(f.unreconciledCents), href: '/financeiro/conciliacao' });
  if (profit && canSetCosts && profit.total.sold > 0 && !profit.settings.some((x) => x.kind === 'tools') && !profit.total.tools) a.push({ icon: 'percent', title: 'Custo das ferramentas', text: 'falta informar o valor', href: '/relatorios?por=custos&p=mes#definir' });
  return a;
}

/** Topo do Início no celular e tablet: vendas do período, a caminho, lucro previsto e o que precisa de alguém. */
export function MobileHome({ s, profit, label, todos }: { s: ExecutiveSummary; profit: ProfitReport | null; label: string; todos: Todo[] }) {
  const sa = s.sales, l = s.logistics; const t = profit?.total;
  const f = t && profit ? forecast({ sold: t.sold, net: t.net, profit: t.profit, open: profit.open }, EXPECTED_FRUSTRATION) : null;
  return (
    <div className="space-y-3 lg:hidden">
      {sa && (
        <Link href="/pedidos" className="m-hero block">
          <p className="m-sub">Vendido · {label.toLowerCase()}</p><p className="m-big"><CountUp key={label} value={sa.month.cents} money /></p><NewSale key={`v${label}`} count={sa.month.orders} />
          <span className="m-pill">{n(sa.month.orders, 'pedido', 'pedidos')}</span>
          <span className="m-sub ml-2">{t ? n(t.units, 'frasco', 'frascos') : sa.month.orders ? `ticket ${formatBRL(sa.month.ticketCents)}` : ''}</span>
          <SalesLine days={sa.periodSeries} />
        </Link>
      )}
      {(l || f) && (
        <div className="grid grid-cols-2 gap-3 [&>:only-child]:col-span-2">
          {l && <Link href="/rastreamento" className="card glow-rings block"><p className="text-[13px] text-forest-500">A caminho agora</p><p className="text-[25px] font-bold leading-tight tabular-nums text-forest-900">{l.inRoute}</p>
            <p className="mt-2 text-xs text-forest-500">{l.awaitingShipment ? `mais ${l.awaitingShipment} aguardando envio` : 'nenhum aguardando envio'}</p></Link>}
          {f && t && <Link href={`/relatorios?${new URLSearchParams({ por: 'custos', de: profit!.from, ate: profit!.to })}`} className="m-lime on-lime block rounded-[22px] p-4"><p className="text-[13px] text-forest-600">{f.profit < 0 ? 'Prejuízo previsto' : 'Lucro previsto'}</p><p className="whitespace-nowrap text-[21px] font-bold leading-[31px] tracking-tight tabular-nums min-[390px]:text-[23px]">{formatBRL(Math.abs(f.profit))}</p>
            {t.sold > 0 ? <>{f.profit > 0 && <div className="m-bar mt-1"><i style={{ width: `${pct(f.profit, t.sold)}%` }} /></div>}<p className="mt-1.5 text-xs text-forest-600">{((f.profit / t.sold) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% da venda</p></> : <p className="mt-2 text-xs text-forest-600">sem vendas no período</p>}</Link>}
        </div>
      )}
      <TodoList items={todos} />
    </div>
  );
}
