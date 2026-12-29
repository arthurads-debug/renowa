import Link from 'next/link';
import { listPayments } from '@nutra/domain';
import { PAYMENT_METHOD, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Pager } from '@/components/ui/pager';
import { reconcileAction } from '../actions';
import { FinanceNav } from '../nav';

export const metadata = { title: 'Conciliação' };
const LIMIT = 50;
type SP = { aba?: string; p?: string };

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePermission('finance.reconcile');
  const sp = await searchParams;
  const done = sp.aba === 'conciliados';
  const page = Math.max(1, Number(sp.p) || 1);
  const { rows, total, totalCents } = await asCurrentUser((tx) =>
    listPayments(tx, ctx.org.organizationId, { reconciled: done ? 'yes' : 'no', limit: LIMIT, offset: (page - 1) * LIMIT }));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Financeiro" title="Conciliação" description="Confira cada recebimento no extrato do banco ou da maquininha e marque como conciliado. A leitura automática de extrato ainda não está integrada." />
      <FinanceNav current="/financeiro/conciliacao" permissions={ctx.permissions} />
      <nav aria-label="Situação" className="flex w-fit flex-wrap gap-1 rounded-xl bg-forest-50 p-1">
        <Link href="?aba=pendentes" className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${!done ? 'bg-white text-forest-900 shadow' : 'text-forest-400'}`}>A conciliar</Link>
        <Link href="?aba=conciliados" className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${done ? 'bg-white text-forest-900 shadow' : 'text-forest-400'}`}>Conciliados</Link>
      </nav>
      {rows.length === 0 ? <EmptyState title={done ? 'Nada conciliado ainda' : 'Tudo conciliado'} text={done ? 'Os recebimentos conferidos aparecem aqui.' : 'Não há recebimentos esperando conferência.'} /> : (
        <>
          <p className="text-sm text-forest-500">{total} recebimento(s) · <b className="text-forest-900">{formatBRL(totalCents)}</b></p>
          <div className="card overflow-x-auto p-0">
            <table className="table">
              <thead><tr><th>Data</th><th>Pedido</th><th>Forma</th><th className="text-right">Valor</th><th>{done ? 'Conferido' : 'Conferir'}</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap text-xs">{formatDateTime(r.paidAt)}</td>
                  <td><Link href={`/pedidos/${r.orderId}`} className="font-semibold text-forest-900 hover:text-leaf-600">#{r.orderNumber}</Link>
                    <p className="text-[11px] text-forest-400">{r.customerName ?? 'cliente oculto'}</p></td>
                  <td className="text-sm">{PAYMENT_METHOD[r.method] ?? r.method}</td>
                  <td className="text-right font-semibold tabular-nums">{formatBRL(r.amountCents)}</td>
                  <td>
                    {done ? (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-forest-500">
                        <span>{r.reconciledAt && formatDateTime(r.reconciledAt)} · {r.reconciledByName ?? '—'}{r.reconciliationNote && <> · {r.reconciliationNote}</>}</span>
                        <ActionForm action={reconcileAction} submit="Desfazer" submitClass="max-lg:-my-2 max-lg:py-3 text-xs font-semibold text-forest-400 hover:text-red-600" inline>
                          <input type="hidden" name="paymentId" value={r.id} /><input type="hidden" name="reconciled" value="0" />
                        </ActionForm>
                      </div>
                    ) : (
                      <ActionForm action={reconcileAction} submit="Conciliar" submitClass="btn-secondary" inline className="flex flex-wrap items-center gap-1.5">
                        <input type="hidden" name="paymentId" value={r.id} /><input type="hidden" name="reconciled" value="1" />
                        <input name="note" placeholder="Referência no extrato (opcional)" className="input w-56" aria-label="Referência no extrato" />
                      </ActionForm>
                    )}
                  </td>
                </tr>))}
              </tbody>
            </table>
          </div>
          <Pager page={page} total={total} limit={LIMIT} params={{ aba: done ? 'conciliados' : undefined }} />
        </>
      )}
    </div>
  );
}
