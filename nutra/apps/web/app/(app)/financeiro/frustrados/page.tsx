import Link from 'next/link';
import { listFrustrated } from '@nutra/domain';
import { PAYMENT_METHOD, PAYMENT_METHODS, businessDate, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Pager } from '@/components/ui/pager';
import { receiveFinanceAction } from '../actions';
import { FinanceNav } from '../nav';

export const metadata = { title: 'Frustrados' };
const LIMIT = 50;
type SP = { q?: string; p?: string };

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePermission('finance.read');
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.p) || 1);
  const canReceive = ctx.permissions.has('finance.manage');
  const { rows, total, totalCents } = await asCurrentUser((tx) =>
    listFrustrated(tx, ctx.org.organizationId, { q: sp.q || undefined, limit: LIMIT, offset: (page - 1) * LIMIT }));
  const today = businessDate();
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Financeiro" title="Pedidos frustrados" description="Entregues e não pagos. Para marcar um pedido como frustrado, use Receber de clientes. Se o cliente pagar depois, confirme o pagamento aqui: o pedido sai da lista.">
        <form className="flex gap-2">
          <input name="q" defaultValue={sp.q} placeholder="Nº do pedido ou cliente" className="input w-56" aria-label="Buscar" />
          <button className="btn-secondary">Buscar</button>
        </form>
      </PageHeader>
      <FinanceNav current="/financeiro/frustrados" permissions={ctx.permissions} />
      {rows.length === 0 ? <EmptyState title="Nenhum pedido frustrado" text="Pedidos entregues e não pagos, marcados como frustrados, aparecem aqui." /> : (
        <>
          <p className="text-sm text-forest-500">{total} pedido(s) · <b className="text-red-600">{formatBRL(totalCents)}</b> não recebidos</p>
          <div className="card overflow-x-auto p-0">
            <table className="table">
              <thead><tr><th>Pedido</th><th>Cliente</th><th>Vendedor</th><th>Entregue</th><th>Frustrado</th><th className="text-right">Em aberto</th>{canReceive && <th>Cliente pagou depois</th>}</tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/pedidos/${r.id}`} className="font-semibold text-forest-900 hover:text-leaf-600">#{r.number}</Link></td>
                  <td className="text-sm">{r.customerName ?? <span className="text-forest-300">oculto</span>}
                    {r.customerPhone && <p className="text-[11px]"><a href={`tel:${r.customerPhone}`} className="text-forest-400 hover:text-leaf-600">{r.customerPhone}</a></p>}</td>
                  <td className="text-xs">{r.sellerName ?? '—'}</td>
                  <td className="whitespace-nowrap text-xs text-forest-400">{r.deliveredAt ? formatDateTime(r.deliveredAt) : '—'}</td>
                  <td className="whitespace-nowrap text-xs text-forest-400">{r.frustratedAt ? formatDateTime(r.frustratedAt) : '—'}</td>
                  <td className="text-right font-semibold tabular-nums text-red-600">{formatBRL(r.totalCents - r.receivedCents)}</td>
                  {canReceive && (
                    <td>
                      <ActionForm action={receiveFinanceAction} submit="Confirmar pagamento" submitClass="btn-secondary" inline className="flex flex-wrap items-center gap-1.5">
                        <input type="hidden" name="orderId" value={r.id} />
                        <input name="amountCents" required inputMode="decimal" defaultValue={((r.totalCents - r.receivedCents) / 100).toFixed(2).replace('.', ',')} className="input w-24" aria-label={`Valor recebido do pedido ${r.number}`} />
                        <select name="method" defaultValue={r.paymentMethod ?? 'pix'} className="input w-32" aria-label="Forma de pagamento">
                          {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD[m]}</option>)}</select>
                        <input type="date" name="paidAt" defaultValue={today} max={today} className="input w-36" aria-label="Data do pagamento" />
                      </ActionForm>
                    </td>
                  )}
                </tr>))}
              </tbody>
            </table>
          </div>
          <Pager page={page} total={total} limit={LIMIT} params={{ q: sp.q }} />
        </>
      )}
    </div>
  );
}
