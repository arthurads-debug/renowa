import Link from 'next/link';
import { listInvoices, ordersWithoutInvoice } from '@nutra/domain';
import { businessDate, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Tone } from '@/components/ui/status-badge';
import { cancelInvoiceAction, registerInvoiceAction } from './actions';

export const metadata = { title: 'Notas fiscais' };
export const dynamic = 'force-dynamic';

const fmtDay = (d: string) => d.split('-').reverse().join('/');

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string; pedido?: string }> }) {
  const ctx = await requirePermission('invoices.manage');
  const sp = await searchParams;
  const org = ctx.org.organizationId;
  const q = (sp.q ?? '').slice(0, 80);
  const [invoices, pending] = await asCurrentUser((tx) => Promise.all([listInvoices(tx, org, q), ordersWithoutInvoice(tx, org, 200)]));
  const issued = invoices.filter((i) => i.status === 'issued');
  const today = businessDate(new Date());
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Financeiro" title="Notas fiscais"
        description="Registro das notas emitidas, ligadas a cada pedido: número, série, chave de acesso e PDF. Mostra também os pedidos confirmados que ainda estão sem nota." />

      <div className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
        <b>Como funciona hoje:</b> emita a nota no emissor que a empresa já usa (contador, ERP ou portal da SEFAZ) e registre aqui. Para o Nutra emitir sozinho a partir do pedido,
        contrate um emissor com API (por exemplo Focus NFe, NFE.io ou eNotas) com o certificado digital A1 da empresa — veja <Link href="/admin/integracoes#guia-invoices" className="font-semibold underline">Administração › Integrações</Link>.
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card"><p className="text-sm text-forest-500">Notas ativas</p><p className="text-2xl font-bold text-forest-900">{issued.length}</p></div>
        <div className="card"><p className="text-sm text-forest-500">Valor em notas ativas</p><p className="text-2xl font-bold text-forest-900">{formatBRL(issued.reduce((s, i) => s + i.amountCents, 0))}</p></div>
        <div className="card"><p className="text-sm text-forest-500">Pedidos confirmados sem nota</p><p className={`text-2xl font-bold ${pending.length ? 'text-amber-700' : 'text-forest-900'}`}>{pending.length >= 200 ? '200+' : pending.length}</p></div>
      </div>

      <section id="registrar" className="card scroll-mt-24 space-y-4">
        <h2 className="text-lg font-bold text-forest-900">Registrar nota</h2>
        {pending.length === 0 ? <p className="text-sm text-forest-500">Todos os pedidos confirmados já têm nota.</p> : (
          <ActionForm action={registerInvoiceAction} submit="Registrar nota" reset className="grid gap-4 md:grid-cols-3">
            <label className="label md:col-span-3">Pedido
              <select name="orderId" required defaultValue={sp.pedido ?? ''} className="input mt-1">
                <option value="" disabled>Escolha o pedido</option>
                {pending.map((o) => <option key={o.id} value={o.id}>#{o.number} · {o.customerName} · {formatBRL(o.totalCents)}</option>)}
              </select></label>
            <label className="label">Número da nota<input name="number" required inputMode="numeric" className="input mt-1" placeholder="Ex.: 1234" /></label>
            <label className="label">Série<input name="series" inputMode="numeric" className="input mt-1" placeholder="1" /></label>
            <label className="label">Data de emissão<input name="issuedOn" type="date" required max={today} defaultValue={today} className="input mt-1" /></label>
            <label className="label md:col-span-2">Chave de acesso (44 números, opcional)<input name="accessKey" inputMode="numeric" maxLength={60} className="input mt-1 font-mono" /></label>
            <label className="label">Valor da nota (em branco = total do pedido)<input name="amountCents" inputMode="decimal" className="input mt-1" placeholder="Ex.: 297,00" /></label>
            <label className="label md:col-span-3">Link do PDF/DANFE (opcional, https://)<input name="pdfUrl" type="url" maxLength={500} className="input mt-1" placeholder="https://…" /></label>
          </ActionForm>
        )}
      </section>

      <section className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-forest-900">Notas registradas</h2>
          <form method="get" className="flex gap-2"><input name="q" defaultValue={q} placeholder="Cliente, nº da nota, pedido ou chave" className="input" aria-label="Buscar" /><button className="btn-secondary">Buscar</button></form>
        </div>
        {invoices.length === 0 ? <p className="text-sm text-forest-500">{q ? 'Nada encontrado.' : 'Nenhuma nota registrada ainda.'}</p> : (
          <div className="overflow-x-auto"><table className="table">
            <thead><tr><th>Nota</th><th>Pedido</th><th>Emissão</th><th className="text-right">Valor</th><th>Situação</th><th></th></tr></thead>
            <tbody>{invoices.map((i) => (
              <tr key={i.id} className={i.status === 'canceled' ? 'opacity-60' : ''}>
                <td><p className="font-semibold">{i.number} <span className="text-xs text-forest-400">série {i.series}</span></p>
                  {i.accessKey && <p className="font-mono text-[11px] text-forest-400">{i.accessKey.replace(/(\d{4})/g, '$1 ').trim()}</p>}</td>
                <td className="text-sm"><Link href={`/pedidos/${i.orderId}`} className="text-brand-700 hover:underline">#{i.orderNumber}</Link><span className="block text-xs text-forest-400">{i.customerName}</span></td>
                <td className="text-sm">{fmtDay(i.issuedOn)}</td>
                <td className="text-right tabular-nums">{formatBRL(i.amountCents)}</td>
                <td>{i.status === 'issued' ? <Tone tone="ok">Emitida</Tone> : <Tone tone="bad">Cancelada</Tone>}
                  {i.cancelReason && <span className="block max-w-[16rem] text-xs text-forest-400">{i.cancelReason}</span>}</td>
                <td className="text-right">
                  <div className="flex flex-wrap justify-end gap-2">
                    {i.pdfUrl && <a href={i.pdfUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs">PDF ↗</a>}
                    {i.status === 'issued' && (
                      <details className="text-left"><summary className="btn-secondary cursor-pointer list-none text-xs">Cancelar</summary>
                        <ActionForm action={cancelInvoiceAction} submit="Confirmar cancelamento" submitClass="btn-secondary mt-2 text-xs text-red-600" className="mt-2 w-64 space-y-2">
                          <input type="hidden" name="invoiceId" value={i.id} />
                          <textarea name="reason" required minLength={15} maxLength={255} rows={2} className="input text-xs" placeholder="Motivo (o mesmo informado à SEFAZ)" />
                        </ActionForm></details>
                    )}
                  </div>
                </td>
              </tr>))}
            </tbody>
          </table></div>
        )}
        <p className="text-xs text-forest-400">Registrar o cancelamento aqui não cancela a nota na SEFAZ: cancele no emissor e depois marque aqui. Atualizado em {formatDateTime(new Date())}.</p>
      </section>
    </div>
  );
}
