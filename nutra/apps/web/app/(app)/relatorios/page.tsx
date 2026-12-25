import { ownerReport, profitReport, salesReport, stockReport, type OwnerReport, type ProfitReport, type StockReportRow } from '@nutra/domain';
import { Donut, Heatmap, TrendChart } from '@/components/reports/charts';
import { CostsView, DaysView, KitsView, MissingNote, OrdersView, SellersView } from '@/components/reports/profit';
import { ForecastCosts, ForecastNote, ForecastProfit, ForecastProvider, ForecastShare, SaleToProfit } from '@/components/reports/forecast';
import { Icon } from '@/components/ui/icons';
import Link from 'next/link';
import { formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate, periodFrom } from '@/lib/period';
import { EmptyState, PageHeader, Stat } from '@/components/ui/page-header';
import { PeriodForm } from '@/components/ui/period-form';
import { Progress } from '@/components/ui/bars';

export const metadata = { title: 'Relatórios' };
const GROUPS = { completo: 'Resumo', custos: 'Custos e lucro', kit: 'Por kit', pedido: 'Por pedido', day: 'Por dia', seller: 'Por vendedora', product: 'Por produto', estoque: 'Estoque e giro' } as const;
type G = keyof typeof GROUPS;
/** Com acesso ao financeiro, as vendas aparecem com custos e lucro; sem ele, só as quantidades e valores vendidos. */
const FINANCE: G[] = ['completo', 'custos', 'kit', 'pedido', 'day', 'seller', 'estoque'];
const BASIC: G[] = ['completo', 'day', 'seller', 'product', 'estoque'];
const PROFIT_TEXT: Partial<Record<G, string>> = {
  custos: 'Quanto sai de cada venda: produto, frete, tráfego, salário, comissão, ferramentas e impostos.', kit: 'Qual kit vende mais e qual deixa mais dinheiro.',
  pedido: 'O custo e a sobra de cada pedido.', day: 'Vendas, custos e lucro de cada dia.', seller: 'Vendas e custos de cada vendedora.',
};

export default async function Page({ searchParams }: { searchParams: Promise<{ p?: string; de?: string; ate?: string; por?: string }> }) {
  const ctx = await requirePermission('reports.read');
  const sp = await searchParams;
  const period = periodFrom(sp);
  const finance = ctx.permissions.has('finance.read');
  const groups = finance ? FINANCE : BASIC;
  const group: G = groups.includes(sp.por as G) ? (sp.por as G) : 'completo';
  const csv = `/nutra/relatorios/csv?${new URLSearchParams({ de: period.from, ate: period.to, por: group === 'completo' || group === 'custos' ? 'day' : group })}`;
  const tabs = <ReportTabs group={group} groups={groups} sp={sp} />;
  if (group === 'completo') {
    const [r, p] = await asCurrentUser(async (tx) => [await ownerReport(tx, ctx.org.organizationId, period), finance ? await profitReport(tx, ctx.org.organizationId, period) : null] as const);
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Gestão" title="Relatórios" description={`De ${brDate(period.from)} a ${brDate(period.to)}, comparado com ${brDate(r.prevFrom)} a ${brDate(r.prevTo)}. Vendas pela data de confirmação; recebido pela data do pagamento.`}>
          <a href={csv} className="btn-secondary" download>Exportar CSV (por dia)</a>
        </PageHeader>
        <PeriodForm {...period} />
        {tabs}
        <Complete r={r} p={p} />
      </div>
    );
  }
  if (finance && group !== 'estoque') {
    const r = await asCurrentUser((tx) => profitReport(tx, ctx.org.organizationId, period));
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Gestão" title="Relatórios" description={`${PROFIT_TEXT[group]} De ${brDate(period.from)} a ${brDate(period.to)}, pela data de confirmação.`}>
          <a href={csv} className="btn-secondary" download>Exportar CSV</a>
        </PageHeader>
        <PeriodForm {...period} />
        {tabs}
        {group === 'custos' ? <CostsView r={r} canManage={ctx.permissions.has('finance.manage')} /> : group === 'kit' ? <KitsView r={r} /> : group === 'pedido' ? <OrdersView r={r} />
          : group === 'seller' ? <SellersView r={r} /> : <DaysView r={r} />}
      </div>
    );
  }
  if (group === 'estoque') {
    const rows = await asCurrentUser((tx) => stockReport(tx, ctx.org.organizationId, period));
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Gestão" title="Relatórios" description={`Estoque e giro de ${brDate(period.from)} a ${brDate(period.to)}: vendas abertas por produto (kits contam cada item) e movimentos do estoque.`}>
          {rows.length > 0 && <a href={csv} className="btn-secondary" download>Exportar CSV</a>}
        </PageHeader>
        <PeriodForm {...period}>
          <input type="hidden" name="por" value={group} />
        </PeriodForm>
        {tabs}
        <StockReport rows={rows} canStock={ctx.permissions.has('products.read')} />
      </div>
    );
  }
  // sem acesso ao financeiro: vendas sem custos
  const { rows } = await asCurrentUser((tx) => salesReport(tx, ctx.org.organizationId, { ...period, group }));
  const tot = rows.reduce((a, r) => ({ orders: a.orders + r.orders, qty: a.qty + r.quantity, cents: a.cents + r.totalCents, rec: a.rec + (r.receivedCents ?? 0) }), { orders: 0, qty: 0, cents: 0, rec: 0 });
  const max = Math.max(1, ...rows.map((r) => r.totalCents));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Gestão" title="Relatórios" description={`Vendas confirmadas de ${brDate(period.from)} a ${brDate(period.to)} (máximo de 2 anos por consulta).`}>
        {rows.length > 0 && <a href={csv} className="btn-secondary" download>Exportar CSV</a>}
      </PageHeader>
      <PeriodForm {...period}>
        <input type="hidden" name="por" value={group} />
      </PeriodForm>
      {tabs}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Pedidos" value={group === 'product' ? '—' : tot.orders} sub={group === 'product' ? 'um pedido pode ter vários itens' : undefined} />
        <Stat label="Itens vendidos" value={tot.qty} />
        <Stat label="Total" value={formatBRL(tot.cents)} sub={group === 'product' ? 'soma dos itens (sem frete/desconto)' : 'com frete e desconto'} />
        <Stat label="Recebido" value={group === 'product' ? '—' : formatBRL(tot.rec)} />
      </div>
      {rows.length === 0 ? <EmptyState title="Sem vendas no período" /> : (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead><tr><th>{GROUPS[group].replace('Por ', '').replace(/^./, (c) => c.toUpperCase())}</th><th className="w-48" /><th className="text-right">Pedidos</th><th className="text-right">Itens</th><th className="text-right">Total</th>{group !== 'product' && <th className="text-right">Recebido</th>}</tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.key}>
                <td className="font-semibold text-forest-900">{r.label}</td><td><Progress value={r.totalCents} max={max} /></td>
                <td className="text-right tabular-nums">{r.orders}</td><td className="text-right tabular-nums">{r.quantity}</td>
                <td className="text-right tabular-nums">{formatBRL(r.totalCents)}</td>
                {group !== 'product' && <td className="text-right tabular-nums">{formatBRL(r.receivedCents ?? 0)}</td>}
              </tr>))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function StockReport({ rows, canStock }: { rows: StockReportRow[]; canStock: boolean }) {
  const t = rows.reduce((a, r) => ({ sold: a.sold + r.sold, rev: a.rev + r.revenueCents, pur: a.pur + r.purchased, val: a.val + (r.tracked ? r.stockValueCents : 0) }), { sold: 0, rev: 0, pur: 0, val: 0 });
  const max = Math.max(1, ...rows.map((r) => r.sold));
  const sign = (v: number) => (v > 0 ? `+${v}` : v < 0 ? String(v) : '—');
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Unidades vendidas" value={t.sold} sub="kits abertos em produtos" />
        <Stat label="Receita dos produtos" value={formatBRL(t.rev)} sub="kits rateados pelo preço avulso" />
        <Stat label="Unidades compradas" value={t.pur} sub="entradas lançadas no estoque" />
        <Stat label="Valor em estoque hoje" value={formatBRL(t.val)} sub={canStock ? <Link href="/estoque" className="font-semibold text-leaf-700">abrir o estoque →</Link> : 'a preço de custo'} />
      </div>
      {rows.length === 0 ? <EmptyState title="Sem produtos" /> : (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead><tr><th>Produto</th><th className="w-40" /><th className="text-right">Vendidos</th><th className="text-right">Receita</th><th className="text-right">Cancel.</th>
              <th className="text-right">Devolv.</th><th className="text-right">Compras</th><th className="text-right">Perdas</th><th className="text-right">Ajustes</th><th className="text-right">Saldo</th><th className="text-right">Giro</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.productId}>
                <td className="font-semibold text-forest-900">{r.name}<div className="font-mono text-xs font-normal text-forest-400">{r.sku}</div></td>
                <td><Progress value={r.sold} max={max} /></td>
                <td className="text-right font-semibold tabular-nums">{r.sold}</td>
                <td className="whitespace-nowrap text-right tabular-nums">{formatBRL(r.revenueCents)}</td>
                <td className="text-right tabular-nums text-forest-500">{r.canceled || '—'}</td>
                <td className="text-right tabular-nums text-forest-500">{r.returned || '—'}</td>
                <td className="text-right tabular-nums text-forest-500">{r.purchased ? `+${r.purchased}` : '—'}</td>
                <td className="text-right tabular-nums text-forest-500">{r.losses ? `−${r.losses}` : '—'}</td>
                <td className="text-right tabular-nums text-forest-500">{sign(r.adjustments)}</td>
                <td className={`text-right font-semibold tabular-nums ${r.tracked && r.balance <= 0 ? 'text-red-600' : ''}`}>{r.tracked ? r.balance : <span className="text-xs font-normal text-forest-300">sem contagem</span>}</td>
                <td className="text-right tabular-nums text-forest-500" title="vendidos no período ÷ saldo atual">{r.tracked && r.balance > 0 ? `${(r.sold / r.balance).toFixed(1).replace('.', ',')}×` : '—'}</td>
              </tr>))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function ReportTabs({ group, groups, sp }: { group: G; groups: G[]; sp: { p?: string; de?: string; ate?: string } }) {
  const href = (g: G) => {
    const u = new URLSearchParams();
    if (sp.p) u.set('p', sp.p); if (sp.de) u.set('de', sp.de); if (sp.ate) u.set('ate', sp.ate);
    if (g !== 'completo') u.set('por', g);
    const q = u.toString(); return q ? `/relatorios?${q}` : '/relatorios';
  };
  return (
    <nav className="report-tabs flex flex-wrap gap-1 rounded-2xl border border-forest-100 bg-white p-1 text-sm" aria-label="Tipo de relatório">
      {groups.map((g) => (
        <Link key={g} href={href(g)} className={`rounded-xl px-3.5 py-2 transition ${g === group ? 'bg-forest-900 font-semibold text-white' : 'text-forest-500 hover:bg-forest-50 hover:text-forest-900'}`}>{GROUPS[g]}</Link>
      ))}
    </nav>
  );
}

// ---------------------------------------------------------------------
// Visão completa
// ---------------------------------------------------------------------
const div = (a: number, b: number) => (b > 0 ? a / b : null);
const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
const money = (v: number | null) => (v === null ? '—' : formatBRL(Math.round(v)));
const FIN: Record<string, [string, string]> = {
  received: ['Recebido', '#44904F'], partially_received: ['Parcial', '#9EDC5E'], to_receive: ['A receber', '#D6E4DD'],
  frustrated: ['Frustrado', '#E5735F'], refunded: ['Estornado', '#F2B8AE'],
};
const LOG: Record<string, [string, string]> = {
  awaiting_shipment: ['Aguardando envio', '#D6E4DD'], posted: ['Postado', '#A9C8BA'], in_transit: ['Em trânsito', '#6F9A86'],
  out_for_delivery: ['Saiu para entrega', '#3F7A63'], delivered: ['Entregue', '#44904F'], awaiting_pickup: ['Aguardando retirada', '#E8C468'],
  returning: ['Voltando', '#F2B8AE'], returned: ['Devolvido', '#E5735F'], incident: ['Ocorrência', '#C2410C'],
  stolen: ['Roubado ou extraviado', '#991B1B'],
};

function Change({ now, before, invert = false, points = false }: { now: number; before: number; invert?: boolean; points?: boolean }) {
  if (points) {
    const d = (now - before) * 100;
    if (!Number.isFinite(d) || Math.abs(d) < 0.05) return <span className="text-xs text-forest-300">igual</span>;
    const good = invert ? d < 0 : d > 0;
    return <span className={`text-xs font-semibold ${good ? 'text-leaf-600' : 'text-red-600'}`}>{d > 0 ? '▲' : '▼'} {Math.abs(d).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} p.p.</span>;
  }
  if (before <= 0) return now > 0 ? <span className="text-xs font-semibold text-leaf-600">novo</span> : <span className="text-xs text-forest-300">—</span>;
  const d = (now - before) / before;
  const good = invert ? d <= 0 : d >= 0;
  return <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${good ? 'bg-leaf-500/10 text-leaf-600' : 'bg-red-500/10 text-red-600'}`}>{d >= 0 ? '▲' : '▼'} {Math.abs(Math.round(d * 100))}%</span>;
}

function Card({ title, icon, aside, children, className = '' }: { title: string; icon?: Parameters<typeof Icon>[0]['name']; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      <header className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="flex items-center gap-2 font-bold text-forest-900">{icon && <Icon name={icon} className="h-4 w-4 text-leaf-600" />}{title}</h2>
        {aside && <div className="text-xs text-forest-400">{aside}</div>}
      </header>
      {children}
    </section>
  );
}

function BarList({ rows, empty }: { rows: { label: string; value: number; right: React.ReactNode; sub?: React.ReactNode }[]; empty: string }) {
  if (!rows.length) return <p className="text-sm text-forest-400">{empty}</p>;
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-3">{rows.map((r, i) => (
      <li key={`${r.label}${i}`}>
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="flex min-w-0 items-center gap-2"><span className="w-5 shrink-0 text-xs tabular-nums text-forest-300">{i + 1}</span><span className="truncate font-medium text-forest-800">{r.label}</span></span>
          <span className="shrink-0 tabular-nums text-forest-900">{r.right}</span>
        </div>
        <div className="ml-7 mt-1 h-2 overflow-hidden rounded-full bg-forest-50">
          <div className="td-growx h-full rounded-full bg-gradient-to-r from-lime-300 to-leaf-500" style={{ width: `${(r.value / max) * 100}%`, ['--d' as string]: `${i * 60}ms` }} />
        </div>
        {r.sub && <p className="ml-7 mt-0.5 text-[11px] text-forest-400">{r.sub}</p>}
      </li>))}
    </ul>
  );
}

function Complete({ r, p }: { r: OwnerReport; p: ProfitReport | null }) {
  const k = r.kpi;
  const tab = (g: G) => `/relatorios?${new URLSearchParams({ de: r.from, ate: r.to, por: g })}`;
  const ticket = div(k.sold, k.orders); const pTicket = div(k.pSold, k.pOrders);
  const roas = div(k.paid, k.spend);
  const cpa = div(k.spend, k.orders);
  const deliveryRate = div(k.delivered, k.orders); const pDeliveryRate = div(k.pDelivered, k.pOrders);
  const frustRate = div(k.frustrated, k.orders); const pFrustRate = div(k.pFrustrated, k.pOrders);
  const f = r.funnel;
  const steps = [
    { label: 'Confirmados', v: f.confirmed }, { label: 'Enviados', v: f.shipped }, { label: 'Entregues', v: f.delivered }, { label: 'Pagos', v: f.paid },
  ];
  const hero = [
    { label: 'Faturamento', value: formatBRL(k.sold), change: <Change now={k.sold} before={k.pSold} />, sub: `${k.orders} pedidos confirmados` },
    { label: 'Recebido', value: formatBRL(k.paid), change: <Change now={k.paid} before={k.pPaid} />, sub: `${k.paidN} pagamentos no período` },
    ...(p ? [
      { label: 'Custos e perdas', value: <ForecastCosts />, change: null, sub: p.total.sold > 0 ? <ForecastShare of="costs" /> : 'produto, frete, tráfego, equipe…' },
      { label: 'Lucro previsto', value: <ForecastProfit />, change: null, sub: <ForecastNote /> },
    ] : [{ label: 'A receber', value: formatBRL(k.toReceive), change: null, sub: 'pedidos a caminho' }]),
  ];
  const ads = [
    { label: 'Anúncios', value: formatBRL(k.spend), change: <Change now={k.spend} before={k.pSpend} invert />, sub: `ROAS ${roas === null ? '—' : `${roas.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}×`}` },
  ];
  const minis = [
    ...ads,
    { label: 'Ticket médio', value: money(ticket), change: <Change now={ticket ?? 0} before={pTicket ?? 0} /> },
    { label: 'CPA', value: money(cpa), change: null, sub: 'anúncio ÷ pedido' },
    { label: 'Taxa de entrega', value: pct(deliveryRate), change: <Change now={deliveryRate ?? 0} before={pDeliveryRate ?? 0} points /> },
    { label: 'Frustração', value: pct(frustRate), change: <Change now={frustRate ?? 0} before={pFrustRate ?? 0} points invert />, sub: `${k.frustrated} pedidos · ${formatBRL(k.frustratedCents)}` },
    ...(p ? [{ label: 'A receber', value: formatBRL(k.toReceive), change: null, sub: 'pedidos a caminho' }] : []),
    { label: 'Clientes', value: String(k.customers), change: null, sub: `${k.returning} recorrente${k.returning === 1 ? '' : 's'} · ${pct(div(k.returning, k.customers))}` },
  ];
  const page = (
    <div className="space-y-6">
      {/* Destaque */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-forest-900 via-forest-900 to-forest-800 p-6 text-white sm:p-7">
        <span aria-hidden className="absolute -right-20 -top-24 h-72 w-72 rounded-full bg-lime-300/15 blur-3xl" />
        <span aria-hidden className="absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-leaf-500/20 blur-3xl" />
        <div className="relative grid gap-6 sm:grid-cols-2 xl:grid-cols-4">{hero.map((h, i) => (
          <div key={h.label} className={i ? 'xl:border-l xl:border-white/10 xl:pl-6' : ''}>
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-lime-200/75">{h.label}</p>
            <p className="mt-2 text-3xl font-extrabold tabular-nums">{h.value}</p>
            <p className="mt-1 flex items-center gap-2 text-xs text-white/55">{h.change}<span>{h.sub}</span></p>
          </div>))}
        </div>
      </section>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{minis.map((m) => (
        <div key={m.label} className="card !p-4">
          <p className="text-[12px] font-medium text-forest-500">{m.label}</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-forest-900">{m.value}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-forest-400">{m.change && <span className="whitespace-nowrap">{m.change}</span>}{m.sub && <span className="whitespace-nowrap">{m.sub}</span>}</p>
        </div>))}
      </section>

      {p && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <Card title="Da venda ao lucro" icon="wallet" aside={<Link href={tab('custos')} className="font-semibold text-leaf-700 hover:underline">ver os custos →</Link>}>
            <div className="space-y-4"><SaleToProfit losses={p.losses} /><MissingNote r={p} /></div>
          </Card>
          <Card title="Kits vendidos" icon="box" aside={<Link href={tab('kit')} className="font-semibold text-leaf-700 hover:underline">ver por kit →</Link>}>
            <BarList empty="Sem vendas no período." rows={p.kits.slice(0, 8).map((x) => ({ label: x.label, value: x.orders, right: `${x.orders} pedido${x.orders === 1 ? '' : 's'}`,
              sub: `${formatBRL(x.sold)} · ${x.units} frascos · média ${formatBRL(Math.round(x.sold / x.orders))}` }))} />
          </Card>
        </div>
      )}

      <Card title="Evolução" icon="chart" aside={<span className="flex flex-wrap gap-3"><span className="inline-flex items-center gap-1"><span className="h-2 w-4 rounded-full bg-leaf-500" /> vendido</span><span className="inline-flex items-center gap-1"><span className="h-0.5 w-4 border-t-2 border-dashed border-forest-900" /> recebido</span><span className="inline-flex items-center gap-1"><span className="h-2 w-3 rounded bg-forest-300/40" /> anúncios</span></span>}>
        <TrendChart days={r.daily} />
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Funil do pedido" icon="funnel" aside="do confirmado ao pago">
          <ol className="space-y-4">{steps.map((s, i) => {
            const base = Math.max(1, steps[0]!.v);
            return (
              <li key={s.label}>
                <div className="flex items-baseline justify-between text-sm"><span className="text-forest-600">{s.label}</span>
                  <span className="tabular-nums"><strong className="text-forest-900">{s.v}</strong> <span className="text-xs text-forest-400">{i ? pct(s.v / base) : ''}</span></span></div>
                <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-forest-50">
                  <div className="td-growx h-full rounded-full" style={{ width: `${(s.v / base) * 100}%`, background: `linear-gradient(90deg, #CFF5A8, ${['#9EDC5E', '#6FBF5A', '#44904F', '#2F6E3E'][i]})`, ['--d' as string]: `${i * 120}ms` }} />
                </div>
              </li>);
          })}</ol>
          {(f.returned > 0 || f.incident > 0) && <p className="mt-4 rounded-xl bg-red-500/5 px-3 py-2 text-xs text-red-700">{f.returned} voltando ou devolvido{f.returned === 1 ? '' : 's'} · {f.incident} com ocorrência</p>}
        </Card>
        <Card title="Situação dos pagamentos" icon="wallet">
          <Donut center={pct(div(k.paidN, k.orders))} sub="pagos" items={r.financial.map((x) => ({ label: FIN[x.status]?.[0] ?? x.status, value: x.n, color: FIN[x.status]?.[1] ?? '#A9C8BA', note: formatBRL(x.cents) }))} />
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card title="Quando os pedidos acontecem" icon="pulse" aside="dia da semana × hora da confirmação">
          <Heatmap cells={r.heat} />
        </Card>
        <Card title="Entregas" icon="logistica">
          <Donut center={pct(deliveryRate)} sub="entregues" items={r.logistics.map((x) => ({ label: LOG[x.status]?.[0] ?? x.status, value: x.n, color: LOG[x.status]?.[1] ?? '#A9C8BA' }))} />
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Produtos" icon="bag" aside="por faturamento">
          <BarList empty="Sem vendas no período." rows={r.products.map((p) => ({ label: p.name, value: p.cents, right: formatBRL(p.cents),
            sub: `${p.qty} un.${p.cost > 0 ? ` · margem ${pct(div(p.cents - p.cost, p.cents))}` : ' · sem custo cadastrado'}` }))} />
        </Card>
        <Card title="Vendedoras" icon="users" aside="por faturamento">
          <BarList empty="Sem vendas no período." rows={r.sellers.map((s) => ({ label: s.name, value: s.cents, right: formatBRL(s.cents),
            sub: `${s.orders} pedidos · recebido ${formatBRL(s.paid)} · ${s.frustrated} frustrado${s.frustrated === 1 ? '' : 's'}` }))} />
        </Card>
        <Card title="Estados" icon="pin" aside="por pedidos">
          <BarList empty="Sem endereço nos pedidos do período." rows={r.states.map((s) => ({ label: s.uf ?? 'Sem UF', value: s.n, right: `${s.n} pedidos`,
            sub: `${formatBRL(s.cents)} · ${pct(div(s.paid, s.n))} pagos` }))} />
        </Card>
      </div>
    </div>
  );
  return p ? <ForecastProvider t={p.total} open={p.open}>{page}</ForecastProvider> : page;
}
