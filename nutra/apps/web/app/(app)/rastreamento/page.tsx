import Link from 'next/link';
import { listShipments, logisticsSummary, stockOverview } from '@nutra/domain';
import { LOGISTICS_STATUS, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader, Stat } from '@/components/ui/page-header';
import { StatusBadge } from '@/components/ui/status-badge';
import { Pager } from '@/components/ui/pager';
import { Icon } from '@/components/ui/icons';
import { Progress } from '@/components/ui/bars';

export const metadata = { title: 'Rastreamento' };
const LIMIT = 50;
const FLOW = ['awaiting_shipment', 'posted', 'in_transit', 'out_for_delivery', 'awaiting_pickup', 'incident', 'returning', 'delivered', 'returned', 'stolen'] as const;
const BAD = new Set<string>(['incident', 'returning', 'returned', 'stolen']);
type SP = { q?: string; status?: string; p?: string };

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePermission('logistics.read');
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.p) || 1);
  const status = sp.status || 'active';
  const org = ctx.org.organizationId;
  const [s, { rows, total }, stock] = await asCurrentUser((tx) => Promise.all([
    logisticsSummary(tx, org),
    listShipments(tx, org, { q: sp.q || undefined, status, limit: LIMIT, offset: (page - 1) * LIMIT }),
    ctx.permissions.has('products.read') ? stockOverview(tx, org) : [],
  ]));
  const sent = Object.values(s.byStatus).reduce((a, b) => a + b, 0); const delivered = s.byStatus.delivered ?? 0;
  const list = Boolean(sp.status || sp.q || sp.p); // no celular, quem escolheu um filtro vai direto para a lista
  const over = list ? 'hidden' : 'lg:hidden';
  const share = (v: number) => (sent > 0 ? Math.round((v / sent) * 100) : 0);
  const now = Date.now();
  const maxStatus = Math.max(1, ...FLOW.map((k) => s.byStatus[k] ?? 0));
  const stalledMs = s.stalledDays * 86400000;
  const chip = (key: string, label: string, count?: number) => (
    <Link key={key} href={`?${new URLSearchParams({ status: key, ...(sp.q ? { q: sp.q } : {}) })}`}
      className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${status === key ? 'border-forest-900 bg-forest-900 text-white' : 'border-forest-100 bg-white text-forest-600 hover:border-leaf-400'}`}>
      {label}{count !== undefined && <span className="ml-1.5 opacity-60">{count}</span>}
    </Link>
  );
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Logística" title="Rastreamento" description="Pedidos confirmados do envio até a entrega. Eventos lançados pela equipe; a leitura automática da Paylog entra quando houver credenciais." />
      <section className={`m-hero ${over}`}>
        <p className="m-sub">Entregues</p><p className="m-big">{delivered} de {sent}</p>
        <span className="m-pill">{share(delivered)}%</span><span className="m-sub ml-2">dos pedidos confirmados</span>
        <div className="m-bar mt-3.5"><i style={{ width: `${share(delivered)}%` }} /></div>
      </section>
      <section className={`card space-y-3.5 ${over}`} aria-label="Pedidos por situação">
        {FLOW.filter((k) => (s.byStatus[k] ?? 0) > 0).map((k) => (
          <Link key={k} href={`?status=${k}`} className="block">
            <span className="flex items-center gap-3"><span className={`m-ic ${k === 'delivered' ? 'is-lime' : BAD.has(k) ? '!bg-red-50 !text-red-600' : 'is-on'}`}><Icon name={k === 'delivered' ? 'check' : BAD.has(k) ? 'alert' : k === 'out_for_delivery' || k === 'awaiting_pickup' ? 'pin' : k === 'awaiting_shipment' ? 'box' : 'logistica'} className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1"><b className="block text-sm text-forest-900">{LOGISTICS_STATUS[k]}</b><span className="text-xs text-forest-500">{s.byStatus[k]} pedido{s.byStatus[k] === 1 ? '' : 's'}</span></span><b className="text-sm tabular-nums text-forest-900">{share(s.byStatus[k] ?? 0)}%</b></span>
            <span className="m-bar mt-2 block"><i style={{ width: `${share(s.byStatus[k] ?? 0)}%` }} /></span>
          </Link>))}
        {sent === 0 && <p className="text-sm text-forest-500">Pedidos confirmados aparecem aqui.</p>}
      </section>
      {stock.filter((x) => x.active).slice(0, 3).map((x) => (
        <Link key={x.productId} href="/estoque" className={`card flex items-center gap-3 ${over}`}><span className="m-ic"><Icon name="box" className="h-5 w-5" /></span>
          <span className="min-w-0 flex-1"><b className="block truncate text-sm text-forest-900">{x.name}</b><span className="text-xs text-forest-500">{x.daysCover === null ? 'em estoque' : `estoque para ${Math.round(x.daysCover)} dias`}</span></span>
          <span className="text-right"><b className="block text-lg leading-tight tabular-nums text-forest-900">{x.tracked ? x.quantity : '—'}</b><span className="text-xs text-forest-500">unidades</span></span></Link>))}
      <div className={`grid grid-cols-2 gap-4 lg:grid-cols-4 ${list ? 'max-lg:hidden' : ''}`}>
        <Stat label="Em rota" value={s.inRoute} sub={`${s.byStatus.awaiting_shipment ?? 0} aguardando envio`} />
        <Stat label={`Parados há +${s.stalledDays} dias`} value={s.stalled} tone={s.stalled ? 'warn' : 'default'} sub={s.withoutCode ? `${s.withoutCode} enviados sem código de rastreio` : 'sem movimento registrado'} />
        <Stat label="Entregues (30 dias)" value={s.delivered30d} sub={s.avgDeliveryDays !== null ? `prazo médio ${s.avgDeliveryDays.toLocaleString('pt-BR')} dias` : 'sem entregas no período'} />
        <Stat label="Taxa de entrega" value={s.deliveryRate30d !== null ? `${s.deliveryRate30d.toLocaleString('pt-BR')}%` : '—'} sub="pedidos de 10 a 40 dias atrás" />
      </div>
      <section className="card max-lg:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-forest-900">Funil de entrega</h2>
          <p className="text-xs text-forest-400">
            <Link href="/ocorrencias" className="font-semibold text-red-600 hover:underline">{s.incidentsOpen} ocorrência(s) em aberto</Link>
            {s.incidentsOverdue > 0 && <> · {s.incidentsOverdue} atrasada(s)</>} · <Link href="/devolucoes" className="font-semibold text-amber-700 hover:underline">{s.returnsActive} devolução(ões) em andamento</Link>
          </p>
        </div>
        <ul className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">{FLOW.map((k) => (
          <li key={k}>
            <div className="mb-1 flex justify-between text-xs"><Link href={`?status=${k}`} className="font-semibold text-forest-700 hover:text-leaf-600">{LOGISTICS_STATUS[k]}</Link><span className="tabular-nums text-forest-400">{s.byStatus[k] ?? 0}</span></div>
            <Progress value={s.byStatus[k] ?? 0} max={maxStatus} />
          </li>))}
        </ul>
      </section>
      <div className="track-chips flex flex-wrap items-center gap-2">
        {chip('active', 'Em andamento')}
        {chip('stalled', 'Parados', s.stalled)}
        {FLOW.map((k) => chip(k, LOGISTICS_STATUS[k], s.byStatus[k] ?? 0))}
        <form className="ml-auto flex gap-2 max-lg:ml-0 max-lg:w-full"><input type="hidden" name="status" value={status} />
          <input name="q" defaultValue={sp.q} placeholder="Nº, código ou cliente" className="input w-56 max-lg:w-auto max-lg:flex-1" aria-label="Busca" /><button className="btn-secondary">Buscar</button></form>
      </div>
      {rows.length === 0 ? <EmptyState title="Nenhum envio neste filtro" text="Pedidos confirmados aparecem aqui para acompanhar a entrega." /> : (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead><tr><th>Pedido</th><th>Cliente</th><th>Situação</th><th>Transportadora</th><th>Último movimento</th><th className="text-right">Total</th></tr></thead>
            <tbody>{rows.map((r) => {
              const last = r.lastTrackingAt ?? r.postedAt ?? r.confirmedAt;
              const stalled = !['delivered', 'returned', 'stolen'].includes(r.logistics) && last && now - new Date(last).getTime() > stalledMs;
              return (
                <tr key={r.id}>
                  <td><Link href={`/pedidos/${r.id}`} className="font-semibold text-forest-900 hover:text-leaf-600">#{r.number}</Link></td>
                  <td>{r.customerName ?? <span className="text-forest-300">Cliente oculto</span>}{r.city && <span className="block text-xs text-forest-400">{r.city}</span>}</td>
                  <td><StatusBadge axis="logistics" status={r.logistics} />{stalled && <span className="mt-1 block text-[11px] font-semibold text-amber-600">parado</span>}</td>
                  <td className="text-xs">{r.carrier ?? '—'}{r.trackingCode && <span className="block font-mono text-forest-400">{r.trackingCode}</span>}</td>
                  <td className="max-w-[260px] text-xs text-forest-600">{r.lastEvent ?? '—'}{last && <span className="block text-forest-400">{formatDateTime(last)}</span>}</td>
                  <td className="text-right tabular-nums">{formatBRL(r.totalCents)}</td>
                </tr>);
            })}</tbody>
          </table>
        </div>
      )}
      <Pager page={page} total={total} limit={LIMIT} params={{ q: sp.q, status }} />
    </div>
  );
}
