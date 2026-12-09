import { salesReport, stockReport, type StockReportRow } from '@nutra/domain';
import Link from 'next/link';
import { formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate, periodFrom } from '@/lib/period';
import { EmptyState, PageHeader, Stat } from '@/components/ui/page-header';
import { PeriodForm } from '@/components/ui/period-form';
import { Progress } from '@/components/ui/bars';

export const metadata = { title: 'Relatórios' };
const GROUPS = { day: 'Por dia', seller: 'Por vendedor', product: 'Por produto/kit', estoque: 'Estoque e giro' } as const;
type G = keyof typeof GROUPS;

export default async function Page({ searchParams }: { searchParams: Promise<{ p?: string; de?: string; ate?: string; por?: string }> }) {
  const ctx = await requirePermission('reports.read');
  const sp = await searchParams;
  const period = periodFrom(sp);
  const group: G = sp.por && sp.por in GROUPS ? (sp.por as G) : 'day';
  const csv = `/nutra/relatorios/csv?${new URLSearchParams({ de: period.from, ate: period.to, por: group })}`;
  if (group === 'estoque') {
    const rows = await asCurrentUser((tx) => stockReport(tx, ctx.org.organizationId, period));
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Marketing" title="Relatórios" description={`Estoque e giro de ${brDate(period.from)} a ${brDate(period.to)}: vendas abertas por produto (kits contam cada item) e movimentos do estoque.`}>
          {rows.length > 0 && <a href={csv} className="btn-secondary" download>Exportar CSV</a>}
        </PageHeader>
        <PeriodForm {...period}>
          <label className="label">Agrupar<select name="por" defaultValue={group} className="input mt-1">{Object.entries(GROUPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        </PeriodForm>
        <StockReport rows={rows} canStock={ctx.permissions.has('products.read')} />
      </div>
    );
  }
  const { rows } = await asCurrentUser((tx) => salesReport(tx, ctx.org.organizationId, { ...period, group }));
  const tot = rows.reduce((a, r) => ({ orders: a.orders + r.orders, qty: a.qty + r.quantity, cents: a.cents + r.totalCents, rec: a.rec + (r.receivedCents ?? 0) }), { orders: 0, qty: 0, cents: 0, rec: 0 });
  const max = Math.max(1, ...rows.map((r) => r.totalCents));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Marketing" title="Relatórios" description={`Vendas confirmadas de ${brDate(period.from)} a ${brDate(period.to)} (máximo de 2 anos por consulta).`}>
        {rows.length > 0 && <a href={csv} className="btn-secondary" download>Exportar CSV</a>}
      </PageHeader>
      <PeriodForm {...period}>
        <label className="label">Agrupar<select name="por" defaultValue={group} className="input mt-1">{Object.entries(GROUPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      </PeriodForm>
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
