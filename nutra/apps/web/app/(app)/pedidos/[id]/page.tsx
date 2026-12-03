import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DomainError, getOrder } from '@nutra/domain';
import { AXIS_LABEL, STATUS_LABELS, formatBRL, formatDateTime, nextStatuses, type OrderAxis } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader } from '@/components/ui/page-header';
import { StatusBadge } from '@/components/ui/status-badge';
import { ActionForm } from '@/components/ui/action-form';
import { receiveAction, transitionAction } from '../actions';

export const metadata = { title: 'Pedido' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('orders.read');
  const { id } = await params;
  const data = await asCurrentUser((tx) => getOrder(tx, ctx.org.organizationId, id))
    .catch((e) => { if (e instanceof DomainError || (e as { name?: string }).name === 'ZodError') notFound(); throw e; });
  const { order: o, items, history } = data;
  const confirmed = o.commercial === 'confirmed';
  const axes: { axis: OrderAxis; status: string; live: boolean }[] = [
    { axis: 'commercial', status: o.commercial, live: true },
    { axis: 'logistics', status: o.logistics, live: confirmed },
    { axis: 'financial', status: o.financial, live: confirmed },
  ];
  const canReceive = confirmed && ctx.permissions.has('finance.manage') && ['to_receive', 'partially_received'].includes(o.financial);
  const open = o.totalCents - o.receivedCents;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Pedido" title={`#${o.number}`} description={`${o.customerName ?? "Cliente"} · criado em ${formatDateTime(o.createdAt)}${o.sellerName ? ` · vendedor ${o.sellerName}` : ''}`}>
        <Link href="/pedidos" className="btn-secondary">← Pedidos</Link>
        {ctx.permissions.has('customers.read') && <Link href={`/clientes/${o.customerId}`} className="btn-secondary">Ver cliente</Link>}
      </PageHeader>
      <div className="grid gap-4 md:grid-cols-3">
        {axes.map(({ axis, status, live }) => {
          const next = live ? nextStatuses(axis, status).filter((n) => ctx.permissions.has(n.permission)) : [];
          return (
            <section key={axis} className="card">
              <p className="text-xs font-semibold uppercase tracking-wider text-forest-400">{AXIS_LABEL[axis]}</p>
              <div className="mt-2">{live ? <StatusBadge axis={axis} status={status} /> : <span className="text-sm text-forest-400">Disponível após confirmar</span>}</div>
              {next.length > 0 && (
                <ActionForm action={transitionAction} submit="Atualizar" submitClass="btn-secondary" className="mt-4 space-y-2">
                  <input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="axis" value={axis} />
                  <select name="to" className="input" aria-label={`Novo status ${AXIS_LABEL[axis]}`}>
                    {next.map((n) => <option key={n.to} value={n.to}>{STATUS_LABELS[axis][n.to] ?? n.to}</option>)}
                  </select>
                  <input name="note" placeholder="Observação (opcional)" className="input" />
                </ActionForm>
              )}
            </section>
          );
        })}
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="card overflow-x-auto lg:col-span-2">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Itens</h2>
          <table className="table">
            <thead><tr><th>Item</th><th className="text-right">Qtd.</th><th className="text-right">Unitário</th><th className="text-right">Total</th></tr></thead>
            <tbody>{items.map((i) => (
              <tr key={i.id}><td>{i.isKit && <span className="badge mr-2 bg-lime-200 text-forest-800">kit</span>}{i.description}</td>
                <td className="text-right tabular-nums">{i.quantity}</td><td className="text-right tabular-nums">{formatBRL(i.unitPriceCents)}</td><td className="text-right tabular-nums">{formatBRL(i.totalCents)}</td></tr>))}
            </tbody>
          </table>
          <dl className="ml-auto mt-4 max-w-xs space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-forest-400">Subtotal</dt><dd className="tabular-nums">{formatBRL(o.subtotalCents)}</dd></div>
            <div className="flex justify-between"><dt className="text-forest-400">Desconto</dt><dd className="tabular-nums">− {formatBRL(o.discountCents)}</dd></div>
            <div className="flex justify-between"><dt className="text-forest-400">Frete</dt><dd className="tabular-nums">+ {formatBRL(o.shippingCents)}</dd></div>
            <div className="flex justify-between text-base font-bold text-forest-900"><dt>Total</dt><dd className="tabular-nums">{formatBRL(o.totalCents)}</dd></div>
            <div className="flex justify-between"><dt className="text-forest-400">Recebido</dt><dd className="tabular-nums text-leaf-600">{formatBRL(o.receivedCents)}</dd></div>
          </dl>
          {o.notes && <p className="mt-4 rounded-xl bg-forest-50 p-3 text-sm text-forest-600">{o.notes}</p>}
        </section>
        <div className="space-y-6">
          <section className="card">
            <h2 className="mb-2 text-lg font-bold text-forest-900">Entrega</h2>
            {o.shippingAddress ? (
              <p className="text-sm text-forest-600">{o.shippingAddress.street}, {o.shippingAddress.number}{o.shippingAddress.complement ? ` – ${o.shippingAddress.complement}` : ''}<br />
                {o.shippingAddress.district} · {o.shippingAddress.city}/{o.shippingAddress.state}<br />CEP {o.shippingAddress.zip}</p>
            ) : <p className="text-sm text-forest-400">{o.hasAddress ? 'Endereço oculto para o seu cargo.' : 'Sem endereço definido.'}</p>}
            {o.deliveredAt && <p className="mt-2 text-xs text-forest-400">Entregue em {formatDateTime(o.deliveredAt)}</p>}
          </section>
          {canReceive && (
            <section className="card">
              <h2 className="mb-2 text-lg font-bold text-forest-900">Registrar recebimento</h2>
              <p className="mb-3 text-xs text-forest-400">Em aberto: {formatBRL(open)}</p>
              <ActionForm action={receiveAction} submit="Registrar" className="space-y-2">
                <input type="hidden" name="orderId" value={o.id} />
                <input name="amountCents" required inputMode="decimal" defaultValue={(open / 100).toFixed(2).replace('.', ',')} className="input" aria-label="Valor recebido (R$)" />
                <input name="note" placeholder="Observação (opcional)" className="input" />
              </ActionForm>
            </section>
          )}
        </div>
      </div>
      <section className="card">
        <h2 className="mb-3 text-lg font-bold text-forest-900">Histórico</h2>
        {history.length === 0 ? <p className="text-sm text-forest-400">Sem movimentações.</p> : (
          <ol className="relative space-y-4 border-l border-forest-100 pl-5">{history.map((h) => (
            <li key={h.id} className="relative">
              <span className="absolute -left-[26px] top-1 h-2.5 w-2.5 rounded-full bg-leaf-500 ring-4 ring-white" />
              <p className="text-sm text-forest-900"><b>{AXIS_LABEL[h.axis as OrderAxis] ?? h.axis}:</b> {h.from ? `${STATUS_LABELS[h.axis as OrderAxis]?.[h.from] ?? h.from} → ` : ''}{STATUS_LABELS[h.axis as OrderAxis]?.[h.to] ?? h.to}
                {h.amountCents !== null && <> · {formatBRL(h.amountCents)}</>}</p>
              <p className="text-xs text-forest-400">{formatDateTime(h.at)}{h.actor ? ` · ${h.actor}` : ''}{h.note ? ` · ${h.note}` : ''}</p>
            </li>))}
          </ol>
        )}
      </section>
    </div>
  );
}
