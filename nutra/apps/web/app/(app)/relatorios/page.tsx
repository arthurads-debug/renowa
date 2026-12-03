import { salesReport } from '@nutra/domain';
import { formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate, periodFrom } from '@/lib/period';
import { EmptyState, PageHeader, Stat } from '@/components/ui/page-header';
import { PeriodForm } from '@/components/ui/period-form';
import { Progress } from '@/components/ui/bars';

export const metadata = { title: 'Relatórios' };
const GROUPS = { day: 'Por dia', seller: 'Por vendedor', product: 'Por produto/kit' } as const;
type G = keyof typeof GROUPS;

export default async function Page({ searchParams }: { searchParams: Promise<{ de?: string; ate?: string; por?: string }> }) {
  const ctx = await requirePermission('reports.read');
  const sp = await searchParams;
  const period = periodFrom(sp);
  const group: G = sp.por && sp.por in GROUPS ? (sp.por as G) : 'day';
  const { rows } = await asCurrentUser((tx) => salesReport(tx, ctx.org.organizationId, { ...period, group }));
  const tot = rows.reduce((a, r) => ({ orders: a.orders + r.orders, qty: a.qty + r.quantity, cents: a.cents + r.totalCents, rec: a.rec + (r.receivedCents ?? 0) }), { orders: 0, qty: 0, cents: 0, rec: 0 });
  const max = Math.max(1, ...rows.map((r) => r.totalCents));
  const csv = `/nutra/relatorios/csv?${new URLSearchParams({ de: period.from, ate: period.to, por: group })}`;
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
