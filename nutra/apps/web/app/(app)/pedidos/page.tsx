import Link from 'next/link';
import { listOrders } from '@nutra/domain';
import { COMMERCIAL_STATUS, FINANCIAL_STATUS, LOGISTICS_STATUS, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { StatusBadge } from '@/components/ui/status-badge';
import { LinkRow } from '@/components/ui/link-row';
import { OrderCards } from '@/components/orders/order-cards';
import { FilterForm } from '@/components/ui/filter-form';
import { Pager } from '@/components/ui/pager';

export const metadata = { title: 'Pedidos' };
const LIMIT = 50;
type SP = { q?: string; commercial?: string; logistics?: string; financial?: string; mine?: string; p?: string };

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePermission('orders.read');
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.p) || 1);
  const filter = { q: sp.q || undefined, commercial: sp.commercial || undefined, logistics: sp.logistics || undefined, financial: sp.financial || undefined, mine: sp.mine };
  const { rows, total } = await asCurrentUser((tx) => listOrders(tx, ctx.org.organizationId, { ...filter, limit: LIMIT, offset: (page - 1) * LIMIT }));
  const sel = (name: keyof SP, label: string, opts: Record<string, string>) => (
    <label className="label">{label}
      <select name={name} defaultValue={sp[name] ?? ''} className="input mt-1"><option value="">Todos</option>
        {Object.entries(opts).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
    </label>
  );
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Comercial" title="Pedidos" description="Pay After: o pedido é confirmado, entregue e só então recebido. Cada eixo tem seu próprio status.">
        {ctx.permissions.has('orders.create') && <><Link href="/pedidos/novo" className="btn-secondary">Novo rascunho</Link><Link href="/vendedor/pedido" className="btn max-lg:hidden">Lançar pedido</Link></>}
      </PageHeader>
      <FilterForm q={sp.q} placeholder="Nº, cliente, código ou rastreio" active={[sp.commercial, sp.logistics, sp.financial, sp.mine].filter(Boolean).length} className="card grid items-end gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <label className="label max-lg:hidden lg:col-span-2">Busca<input name="q" defaultValue={sp.q} placeholder="Nº, cliente, código 123log ou rastreio" className="input mt-1" /></label>
        {sel('commercial', 'Comercial', COMMERCIAL_STATUS)}
        {sel('logistics', 'Logística', LOGISTICS_STATUS)}
        {sel('financial', 'Financeiro', FINANCIAL_STATUS)}
        <div className="flex items-center gap-3">
          <label className="label flex items-center gap-2"><input type="checkbox" name="mine" value="1" defaultChecked={sp.mine === '1'} className="h-4 w-4 accent-leaf-500" />Meus</label>
          <button className="btn-secondary">Filtrar</button>
        </div>
      </FilterForm>
      {rows.length === 0 ? <EmptyState title="Nenhum pedido encontrado" text={Object.values(filter).some(Boolean) ? 'Ajuste os filtros.' : 'Os pedidos criados aparecem aqui.'} /> : (
        <>
        <OrderCards rows={rows} />
        <div className="card overflow-x-auto p-0 max-lg:hidden">
          <table className="table">
            <thead><tr><th>Pedido</th><th>Cliente</th><th>Vendedor</th><th>Comercial</th><th>Logística</th><th>Financeiro</th><th className="text-right">Total</th><th>Criado</th></tr></thead>
            <tbody>{rows.map((o) => (
              <LinkRow key={o.id} href={`/pedidos/${o.id}`}>
                <td><Link href={`/pedidos/${o.id}`} className="font-semibold text-forest-900 hover:text-leaf-600">#{o.number}</Link>
                  {o.externalSource === '123log' && <span className="block whitespace-nowrap font-mono text-[11px] text-forest-400">123log {o.externalCode}</span>}</td>
                <td>{o.customerName ?? <span className="text-forest-300">Cliente oculto</span>}{o.kit && <span className="block text-[11px] text-forest-400">{o.kit}</span>}</td>
                <td className="text-xs">{o.sellerName ?? '—'}</td>
                <td><StatusBadge axis="commercial" status={o.commercial} /></td>
                <td>{o.commercial === 'confirmed' ? <><StatusBadge axis="logistics" status={o.logistics} />{o.trackingCode && <span className="mt-0.5 block whitespace-nowrap font-mono text-[11px] text-forest-400">{o.trackingCode}</span>}</> : <span className="text-forest-300">—</span>}</td>
                <td>{o.commercial === 'confirmed' ? <StatusBadge axis="financial" status={o.financial} /> : <span className="text-forest-300">—</span>}</td>
                <td className="text-right tabular-nums">{formatBRL(o.totalCents)}{o.cardFeeCents > 0 && <span className="block whitespace-nowrap text-[11px] text-forest-400">+ {formatBRL(o.cardFeeCents)} de taxa</span>}</td>
                <td className="whitespace-nowrap text-xs text-forest-400">{formatDateTime(o.createdAt)}</td>
              </LinkRow>))}
            </tbody>
          </table>
        </div>
        </>
      )}
      <Pager page={page} total={total} limit={LIMIT} params={{ ...filter, mine: sp.mine }} />
    </div>
  );
}
