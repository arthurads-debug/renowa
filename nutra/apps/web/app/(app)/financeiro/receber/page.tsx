import Link from 'next/link';
import { listReceivables } from '@nutra/domain';
import { PAYMENT_METHOD, PAYMENT_METHODS, businessDate, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { StatusBadge } from '@/components/ui/status-badge';
import { Pager } from '@/components/ui/pager';
import { receiveFinanceAction } from '../actions';
import { FinanceNav } from '../nav';

export const metadata = { title: 'Contas a receber' };
const LIMIT = 50;
const BUCKETS = { all: 'Todos', delivered: 'Entregues', overdue: 'Entregues há +7 dias', in_route: 'Ainda não entregues', partial: 'Pagos em parte' } as const;
type SP = { bucket?: string; q?: string; p?: string };

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePermission('finance.read');
  const sp = await searchParams;
  const bucket = (Object.keys(BUCKETS) as (keyof typeof BUCKETS)[]).find((k) => k === sp.bucket) ?? 'all';
  const page = Math.max(1, Number(sp.p) || 1);
  const canReceive = ctx.permissions.has('finance.manage');
  const { rows, total, totalBalanceCents } = await asCurrentUser((tx) =>
    listReceivables(tx, ctx.org.organizationId, { bucket, q: sp.q || undefined, limit: LIMIT, offset: (page - 1) * LIMIT }));
  const today = businessDate();
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Financeiro" title="Contas a receber" description="Pedidos confirmados com saldo em aberto. Pagamento após a entrega: cobre primeiro quem já recebeu há mais tempo." />
      <FinanceNav current="/financeiro/receber" permissions={ctx.permissions} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap gap-2">{(Object.keys(BUCKETS) as (keyof typeof BUCKETS)[]).map((k) => (
          <Link key={k} href={`?${new URLSearchParams({ bucket: k, ...(sp.q ? { q: sp.q } : {}) })}`}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${bucket === k ? 'border-forest-900 bg-forest-900 text-white' : 'border-forest-100 bg-white text-forest-600 hover:border-leaf-400'}`}>{BUCKETS[k]}</Link>))}
        </div>
        <form className="flex gap-2">
          <input type="hidden" name="bucket" value={bucket} />
          <input name="q" defaultValue={sp.q} placeholder="Nº do pedido ou cliente" className="input w-56" aria-label="Buscar" />
          <button className="btn-secondary">Buscar</button>
        </form>
      </div>
      {rows.length === 0 ? <EmptyState title="Nada a receber aqui" text="Pedidos confirmados com saldo aparecem nesta lista." /> : (
        <>
          <p className="text-sm text-forest-500">{total} pedido(s) · <b className="text-forest-900">{formatBRL(totalBalanceCents)}</b> em aberto</p>
          <div className="card overflow-x-auto p-0">
            <table className="table">
              <thead><tr><th>Pedido</th><th>Cliente</th><th>Entrega</th><th className="text-right">Total</th><th className="text-right">Em aberto</th>{canReceive && <th>Registrar recebimento</th>}</tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/pedidos/${r.id}`} className="font-semibold text-forest-900 hover:text-leaf-600">#{r.number}</Link>
                    {r.financial === 'partially_received' && <p className="text-[11px] text-amber-700">pago em parte</p>}</td>
                  <td className="text-sm">{r.customerName ?? <span className="text-forest-300">oculto</span>}</td>
                  <td className="whitespace-nowrap text-xs">
                    <StatusBadge axis="logistics" status={r.logistics} />
                    {r.deliveredAt && <p className={`mt-1 ${(r.daysSinceDelivery ?? 0) > 7 ? 'font-semibold text-red-600' : 'text-forest-400'}`}>
                      {formatDateTime(r.deliveredAt)} · há {r.daysSinceDelivery} dia(s)</p>}
                  </td>
                  <td className="text-right tabular-nums">{formatBRL(r.totalCents)}</td>
                  <td className="text-right font-semibold tabular-nums">{formatBRL(r.balanceCents)}</td>
                  {canReceive && (
                    <td>
                      <ActionForm action={receiveFinanceAction} submit="Receber" submitClass="btn-secondary" inline className="flex flex-wrap items-center gap-1.5">
                        <input type="hidden" name="orderId" value={r.id} />
                        <input name="amountCents" required inputMode="decimal" defaultValue={(r.balanceCents / 100).toFixed(2).replace('.', ',')} className="input w-24" aria-label={`Valor recebido do pedido ${r.number}`} />
                        <select name="method" defaultValue="pix" className="input w-32" aria-label="Forma de pagamento">
                          {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD[m]}</option>)}</select>
                        <input type="date" name="paidAt" defaultValue={today} max={today} className="input w-36" aria-label="Data do pagamento" />
                      </ActionForm>
                    </td>
                  )}
                </tr>))}
              </tbody>
            </table>
          </div>
          <Pager page={page} total={total} limit={LIMIT} params={{ bucket, q: sp.q }} />
        </>
      )}
    </div>
  );
}
