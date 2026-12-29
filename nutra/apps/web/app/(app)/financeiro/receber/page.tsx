import Link from 'next/link';
import { listReceivables } from '@nutra/domain';
import { PAYMENT_METHOD, PAYMENT_METHODS, businessDate, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { StatusBadge } from '@/components/ui/status-badge';
import { Pager } from '@/components/ui/pager';
import { markFrustratedAction, receiveFinanceAction } from '../actions';
import { FinanceNav } from '../nav';

export const metadata = { title: 'Receber de clientes' };
const LIMIT = 50;
const BUCKETS = { all: 'Todos', delivered: 'Entregues', overdue: 'Entregues há +7 dias', in_route: 'Ainda não entregues', partial: 'Pagos em parte', returning: 'Voltando ao remetente' } as const;
type SP = { bucket?: string; q?: string; p?: string };

/**
 * Receber de clientes: cada pedido com saldo em aberto, com as duas ações do dia a dia lado a lado —
 * confirmar o pagamento (ex.: Pix que a plataforma não identificou) ou marcar o pedido como frustrado.
 */
export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePermission('finance.read');
  const sp = await searchParams;
  const bucket = (Object.keys(BUCKETS) as (keyof typeof BUCKETS)[]).find((k) => k === sp.bucket) ?? 'all';
  const page = Math.max(1, Number(sp.p) || 1);
  const canManage = ctx.permissions.has('finance.manage');
  const { rows, total, totalBalanceCents } = await asCurrentUser((tx) =>
    listReceivables(tx, ctx.org.organizationId, { bucket, q: sp.q || undefined, limit: LIMIT, offset: (page - 1) * LIMIT }));
  const today = businessDate();
  const money = (c: number) => (c / 100).toFixed(2).replace('.', ',');
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Financeiro" title="Receber de clientes"
        description="Pedidos confirmados com saldo em aberto. Cliente pagou por Pix e a plataforma não identificou? Ache o pedido e confirme o pagamento. Não vai pagar? Marque como frustrado." />
      <FinanceNav current="/financeiro/receber" permissions={ctx.permissions} />

      <form className="card flex flex-wrap items-end gap-3">
        <input type="hidden" name="bucket" value={bucket} />
        <label className="label min-w-[16rem] flex-1">Achar o pedido
          <input name="q" defaultValue={sp.q} placeholder="Nº do pedido, nome, telefone ou código da AfterPay/123log" className="input mt-1" />
        </label>
        <button className="btn">Buscar</button>
        {sp.q && <Link href={`?bucket=${bucket}`} className="text-sm font-semibold text-forest-400 hover:text-forest-900">Limpar</Link>}
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">{(Object.keys(BUCKETS) as (keyof typeof BUCKETS)[]).map((k) => (
          <Link key={k} href={`?${new URLSearchParams({ bucket: k, ...(sp.q ? { q: sp.q } : {}) })}`}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${bucket === k ? 'border-forest-900 bg-forest-900 text-white' : 'border-forest-100 bg-white text-forest-600 hover:border-leaf-400'}`}>{BUCKETS[k]}</Link>))}
        </div>
        {rows.length > 0 && <p className="text-sm text-forest-500">{total} pedido(s) · <b className="text-forest-900">{formatBRL(totalBalanceCents)}</b> {bucket === 'returning' ? 'fora do "a receber"' : 'em aberto'}</p>}
      </div>
      {bucket === 'returning' && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          A transportadora está devolvendo estes pedidos, então eles não contam em "A receber". Se o cliente não vai pagar, marque como frustrado;
          se pagar mesmo assim, confirme o pagamento normalmente.
        </p>
      )}

      {rows.length === 0 ? (
        <EmptyState title={sp.q ? 'Nenhum pedido em aberto com essa busca' : 'Nada a receber aqui'}
          text={sp.q ? 'Confira o número ou o telefone. Pedido já pago ou frustrado não aparece nesta lista.' : 'Pedidos confirmados com saldo aparecem nesta lista.'} />
      ) : (
        <>
          <ul className="space-y-3">{rows.map((r) => {
            const late = (r.daysSinceDelivery ?? 0) > 7;
            return (
              <li key={r.id} className="card !p-0">
                <div className="flex flex-wrap items-start justify-between gap-3 p-4">
                  <div className="min-w-0 space-y-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <Link href={`/pedidos/${r.id}`} className="text-base font-bold text-forest-900 hover:text-leaf-600">#{r.number}</Link>
                      <span className="text-sm font-medium text-forest-700">{r.customerName ?? <span className="text-forest-300">cliente oculto</span>}</span>
                      {r.financial === 'partially_received' && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">pago em parte</span>}
                    </p>
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-forest-400">
                      <StatusBadge axis="logistics" status={r.logistics} />
                      {r.deliveredAt && <span className={late ? 'font-semibold text-red-600' : ''}>entregue {formatDateTime(r.deliveredAt)} · há {r.daysSinceDelivery} dia(s)</span>}
                      {r.paymentMethod && <span>combinado: {PAYMENT_METHOD[r.paymentMethod]}</span>}
                      {r.customerPhone && <a href={`tel:${r.customerPhone}`} className="hover:text-leaf-600">{r.customerPhone}</a>}
                      {r.externalCode && <span className="font-mono">{r.externalSource === '123log' ? '123log' : 'AfterPay'} {r.externalCode}</span>}
                    </p>
                  </div>
                  <div className="sm:text-right">
                    <p className={`text-xl font-extrabold tabular-nums ${late ? 'text-red-600' : 'text-forest-900'}`}>{formatBRL(r.balanceCents)}</p>
                    <p className="text-[11px] text-forest-400">em aberto{r.receivedCents > 0 && <> · de {formatBRL(r.totalCents)}</>}</p>
                  </div>
                </div>
                {canManage && (
                  <div className="grid gap-px overflow-hidden rounded-b-2xl border-t border-forest-100 bg-forest-100 sm:grid-cols-2">
                    <details className="group bg-white">
                      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-sm font-semibold text-leaf-700 hover:bg-leaf-50/60">
                        <span aria-hidden className="grid h-5 w-5 place-items-center rounded-full bg-leaf-500 text-[11px] text-white">✓</span> Confirmar pagamento
                      </summary>
                      <ActionForm action={receiveFinanceAction} submit="Confirmar pagamento" reset className="grid gap-2 px-4 pb-4 sm:grid-cols-2">
                        <input type="hidden" name="orderId" value={r.id} />
                        <label className="label">Valor (R$)<input name="amountCents" required inputMode="decimal" defaultValue={money(r.balanceCents)} className="input mt-1" /></label>
                        <label className="label">Como o dinheiro entrou<select name="method" defaultValue={r.paymentMethod ?? 'pix'} className="input mt-1">
                          {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD[m]}</option>)}</select></label>
                        <label className="label">Data do pagamento<input type="date" name="paidAt" defaultValue={today} max={today} className="input mt-1" /></label>
                        <label className="label">Observação<input name="note" maxLength={1000} placeholder="Ex.: Pix no Nubank, comprovante no WhatsApp" className="input mt-1" /></label>
                      </ActionForm>
                    </details>
                    <details className="group bg-white">
                      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50/60">
                        <span aria-hidden className="grid h-5 w-5 place-items-center rounded-full bg-red-500 text-[11px] text-white">✕</span> Marcar como frustrado
                      </summary>
                      <ActionForm action={markFrustratedAction} submit="Marcar como frustrado" submitClass="inline-flex items-center justify-center rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-60"
                        confirm={`Marcar o pedido #${r.number} como frustrado? Se o cliente pagar depois, é só confirmar o pagamento em Frustrados.`}
                        className="grid gap-2 px-4 pb-4">
                        <input type="hidden" name="orderId" value={r.id} />
                        <label className="label">Motivo<input name="note" maxLength={1000} placeholder="Ex.: recusou na entrega, não responde há 15 dias" className="input mt-1" /></label>
                      </ActionForm>
                    </details>
                  </div>
                )}
              </li>
            );
          })}</ul>
          <Pager page={page} total={total} limit={LIMIT} params={{ bucket, q: sp.q }} />
        </>
      )}
    </div>
  );
}
