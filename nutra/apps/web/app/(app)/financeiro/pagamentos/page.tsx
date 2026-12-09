import Link from 'next/link';
import { listPayments } from '@nutra/domain';
import { PAYMENT_METHOD, PAYMENT_METHODS, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { periodFrom } from '@/lib/period';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { Tone } from '@/components/ui/status-badge';
import { Pager } from '@/components/ui/pager';
import { FinanceNav } from '../nav';

export const metadata = { title: 'Recebimentos' };
const LIMIT = 50;
type SP = { de?: string; ate?: string; forma?: string; conciliado?: string; p?: string };

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePermission('finance.read');
  const sp = await searchParams;
  const { from, to } = periodFrom(sp);
  const method = PAYMENT_METHODS.find((m) => m === sp.forma);
  const reconciled = sp.conciliado === 'yes' || sp.conciliado === 'no' ? sp.conciliado : 'all';
  const page = Math.max(1, Number(sp.p) || 1);
  const { rows, total, totalCents } = await asCurrentUser((tx) =>
    listPayments(tx, ctx.org.organizationId, { from, to, method, reconciled, limit: LIMIT, offset: (page - 1) * LIMIT }));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Financeiro" title="Recebimentos" description="Cada pagamento registrado de cliente, com forma, data e quem lançou. Para registrar, use Receber de clientes ou a tela do pedido." />
      <FinanceNav current="/financeiro/pagamentos" permissions={ctx.permissions} />
      <form className="card flex flex-wrap items-end gap-3">
        <label className="label">De<input type="date" name="de" defaultValue={from} className="input mt-1" /></label>
        <label className="label">Até<input type="date" name="ate" defaultValue={to} className="input mt-1" /></label>
        <label className="label">Forma<select name="forma" defaultValue={method ?? ''} className="input mt-1">
          <option value="">Todas</option>{PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD[m]}</option>)}</select></label>
        <label className="label">Conciliação<select name="conciliado" defaultValue={reconciled} className="input mt-1">
          <option value="all">Todos</option><option value="yes">Conciliados</option><option value="no">A conciliar</option></select></label>
        <button className="btn-secondary">Aplicar</button>
      </form>
      {rows.length === 0 ? <EmptyState title="Nenhum recebimento no período" text="Ajuste o período ou os filtros." /> : (
        <>
          <p className="text-sm text-forest-500">{total} recebimento(s) · <b className="text-forest-900">{formatBRL(totalCents)}</b></p>
          <div className="card overflow-x-auto p-0">
            <table className="table">
              <thead><tr><th>Data</th><th>Pedido</th><th>Cliente</th><th>Forma</th><th className="text-right">Valor</th><th>Lançado por</th><th>Conciliação</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap text-xs">{formatDateTime(r.paidAt)}</td>
                  <td><Link href={`/pedidos/${r.orderId}`} className="font-semibold text-forest-900 hover:text-leaf-600">#{r.orderNumber}</Link></td>
                  <td className="text-sm">{r.customerName ?? <span className="text-forest-300">oculto</span>}{r.note && <p className="text-[11px] text-forest-400">{r.note}</p>}</td>
                  <td className="text-sm">{PAYMENT_METHOD[r.method] ?? r.method}</td>
                  <td className="text-right font-semibold tabular-nums">{formatBRL(r.amountCents)}</td>
                  <td className="text-xs text-forest-500">{r.createdByName ?? '—'}</td>
                  <td>{r.reconciledAt ? <Tone tone="ok">Conciliado</Tone> : <Tone tone="warn">A conciliar</Tone>}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
          <Pager page={page} total={total} limit={LIMIT} params={{ de: from, ate: to, forma: method, conciliado: reconciled }} />
        </>
      )}
    </div>
  );
}
