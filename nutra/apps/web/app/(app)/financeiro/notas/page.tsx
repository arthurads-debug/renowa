import Link from 'next/link';
import { focusStatus, getFiscalSettings, listInvoices, listNfeEmissions, ordersWithoutInvoice, type NfeEmissionRow } from '@nutra/domain';
import { businessDate, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { FinanceNav } from '../nav';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Tone } from '@/components/ui/status-badge';
import { cancelInvoiceAction, cancelNfeAction, registerInvoiceAction, requestNfeAction, saveFiscalSettingsAction } from './actions';

export const metadata = { title: 'Notas fiscais' };
export const dynamic = 'force-dynamic';

const fmtDay = (d: string) => d.split('-').reverse().join('/');
const UFS = 'AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' ');
const NFE_TONE: Record<NfeEmissionRow['status'], ['ok' | 'warn' | 'bad' | 'muted', string]> = {
  queued: ['muted', 'Na fila'], processing: ['warn', 'Processando'], authorized: ['ok', 'Autorizada'], error: ['bad', 'Recusada'], canceled: ['muted', 'Cancelada'],
};
const fileUrl = (id: string, xml = false) => `/nutra/api/notas/${id}${xml ? '?xml=1' : ''}`;

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string; pedido?: string }> }) {
  const ctx = await requirePermission('invoices.manage');
  const sp = await searchParams;
  const org = ctx.org.organizationId;
  const q = (sp.q ?? '').slice(0, 80);
  const [invoices, pending, focus, fiscal, emissions] = await asCurrentUser((tx) => Promise.all([
    listInvoices(tx, org, q), ordersWithoutInvoice(tx, org, 200), focusStatus(tx, org), getFiscalSettings(tx, org), listNfeEmissions(tx, org, 60)]));
  const homolog = focus.environment !== 'producao';
  const busy = new Set(emissions.filter((e) => e.environment === focus.environment && e.status !== 'canceled' && e.status !== 'error').map((e) => e.orderId));
  const toEmit = pending.filter((o) => !busy.has(o.id));
  const fs = fiscal ?? { cnpj: '', state: 'PA', operation_nature: 'Venda de mercadoria', ncm: '', cfop_internal: '5102', cfop_interstate: '6102', icms_csosn: '102',
    icms_origin: 0, pis_cst: '49', cofins_cst: '49', unit: 'UN', buyer_presence: 3, payment_code: '99', send_email: true };
  const issued = invoices.filter((i) => i.status === 'issued');
  const today = businessDate(new Date());
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Financeiro" title="Notas fiscais"
        description="Registro das notas emitidas, ligadas a cada pedido: número, série, chave de acesso e PDF. Mostra também os pedidos confirmados que ainda estão sem nota." />
      <FinanceNav current="/financeiro/notas" permissions={ctx.permissions} />

      {!focus.hasToken ? (
        <div className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
          <b>Emissão automática:</b> conecte a Focus NFe em <Link href="/admin/integracoes/invoices" className="font-semibold underline">Integrações</Link> (com o certificado A1 da empresa cadastrado lá) e o Nutra emite a NF-e do pedido com um clique.
          Enquanto isso, registre aqui as notas emitidas em outro sistema.
        </div>
      ) : homolog ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>Focus NFe em homologação:</b> as notas emitidas aqui são de teste e não valem como documento fiscal. Quando a nota de teste sair autorizada, troque para o token de produção em <Link href="/admin/integracoes/invoices" className="font-semibold underline">Integrações</Link>.
        </div>
      ) : null}
      {focus.lastError && <p role="alert" className="card border-red-100 bg-red-50 text-sm text-red-700">{focus.lastError}</p>}

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card stat"><p className="text-sm text-forest-500">Notas ativas</p><p className="text-2xl font-bold text-forest-900">{issued.length}</p></div>
        <div className="card stat"><p className="text-sm text-forest-500">Valor em notas ativas</p><p className="text-2xl font-bold text-forest-900">{formatBRL(issued.reduce((s, i) => s + i.amountCents, 0))}</p></div>
        <div className="card stat"><p className="text-sm text-forest-500">Pedidos confirmados sem nota</p><p className={`text-2xl font-bold ${pending.length ? 'text-amber-700' : 'text-forest-900'}`}>{pending.length >= 200 ? '200+' : pending.length}</p></div>
      </div>

      {focus.hasToken && (
        <section id="emitir" className="card scroll-mt-24 space-y-4">
          <div>
            <h2 className="text-lg font-bold text-forest-900">Emitir NF-e pela Focus {homolog && <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">teste</span>}</h2>
            <p className="text-sm text-forest-500">O pedido precisa estar confirmado, com o CPF do cliente e o endereço completo de entrega. A nota volta em segundos, autorizada ou com o motivo da recusa.</p>
          </div>
          {!fiscal ? <p className="text-sm text-amber-700">Preencha os dados fiscais abaixo antes de emitir.</p>
            : toEmit.length === 0 ? <p className="text-sm text-forest-500">Nenhum pedido confirmado esperando nota.</p> : (
            <ActionForm action={requestNfeAction} submit="Emitir NF-e" className="flex flex-wrap items-end gap-3">
              <label className="label min-w-[min(18rem,100%)] flex-1">Pedido
                <select name="orderId" required defaultValue={sp.pedido ?? ''} className="input mt-1">
                  <option value="" disabled>Escolha o pedido</option>
                  {toEmit.map((o) => <option key={o.id} value={o.id}>#{o.number} · {o.customerName} · {formatBRL(o.totalCents)}</option>)}
                </select></label>
            </ActionForm>
          )}
          {emissions.length > 0 && (
            <div className="overflow-x-auto"><table className="table">
              <thead><tr><th>Pedido</th><th>Nota</th><th>Situação</th><th></th></tr></thead>
              <tbody>{emissions.map((e) => {
                const [tone, label] = NFE_TONE[e.status];
                return (
                  <tr key={e.id} className={e.status === 'canceled' ? 'opacity-60' : ''}>
                    <td className="text-sm"><Link href={`/pedidos/${e.orderId}`} className="text-brand-700 hover:underline">#{e.orderNumber}</Link>
                      <span className="block text-xs text-forest-400">{e.customerName} · {formatDateTime(e.createdAt)}</span></td>
                    <td className="text-sm">{e.number ? <><b>{e.number}</b> <span className="text-xs text-forest-400">série {e.series}</span></> : '—'}
                      {e.environment === 'homologacao' && <span className="block text-xs text-amber-700">teste (homologação)</span>}</td>
                    <td><Tone tone={tone}>{e.canceling ? 'Cancelando…' : label}</Tone>
                      {e.message && e.status !== 'authorized' && <span className="block max-w-[26rem] text-xs text-forest-500">{e.message}</span>}</td>
                    <td className="text-right">
                      <div className="flex flex-wrap justify-end gap-2">
                        {e.hasDanfe && <a href={fileUrl(e.id)} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs">DANFE ↗</a>}
                        {e.hasXml && <a href={fileUrl(e.id, true)} className="btn-secondary text-xs">XML</a>}
                        {e.status === 'error' && <ActionForm action={requestNfeAction} submit="Enviar de novo" submitClass="btn-secondary text-xs" inline><input type="hidden" name="orderId" value={e.orderId} /></ActionForm>}
                        {e.status === 'authorized' && !e.canceling && (
                          <details className="text-left"><summary className="btn-secondary cursor-pointer list-none text-xs">Cancelar na SEFAZ</summary>
                            <ActionForm action={cancelNfeAction} submit="Confirmar cancelamento" submitClass="btn-secondary mt-2 text-xs text-red-600" className="mt-2 w-64 space-y-2"
                              confirm="Cancelar esta nota na SEFAZ? Não dá para desfazer.">
                              <input type="hidden" name="emissionId" value={e.id} />
                              <textarea name="reason" required minLength={15} maxLength={255} rows={2} className="input text-xs" placeholder="Motivo (15 a 255 caracteres). Prazo: em geral até 24 h após a emissão." />
                            </ActionForm></details>
                        )}
                      </div>
                    </td>
                  </tr>);
              })}</tbody>
            </table></div>
          )}
        </section>
      )}

      <details id="dados-fiscais" open={focus.hasToken && !fiscal} className="card scroll-mt-24">
        <summary className="cursor-pointer text-lg font-bold text-forest-900">Dados fiscais da empresa {fiscal ? <span className="ml-1 text-xs font-semibold text-leaf-700">✓ preenchidos</span> : <span className="ml-1 text-xs text-amber-700">faltam</span>}</summary>
        <p className="mt-2 text-sm text-forest-500">Defina com o contador. Valem para todas as notas emitidas pelo Nutra (venda a consumidor final, empresa do Simples Nacional). Endereço, inscrição estadual e regime vêm do cadastro da empresa na Focus.</p>
        <ActionForm action={saveFiscalSettingsAction} submit="Salvar dados fiscais" className="mt-4 grid gap-4 md:grid-cols-4">
          <label className="label md:col-span-2">CNPJ do emitente<input name="cnpj" required inputMode="numeric" defaultValue={fs.cnpj} className="input mt-1 font-mono" placeholder="Somente números" /></label>
          <label className="label">UF do emitente
            <select name="state" defaultValue={fs.state} className="input mt-1">{UFS.map((u) => <option key={u}>{u}</option>)}</select></label>
          <label className="label">Unidade<input name="unit" required defaultValue={fs.unit} maxLength={6} className="input mt-1" /></label>
          <label className="label md:col-span-2">Natureza da operação<input name="operation_nature" required maxLength={60} defaultValue={fs.operation_nature} className="input mt-1" /></label>
          <label className="label">NCM do produto<input name="ncm" required inputMode="numeric" defaultValue={fs.ncm} className="input mt-1 font-mono" placeholder="8 números" /></label>
          <label className="label">Origem da mercadoria
            <select name="icms_origin" defaultValue={String(fs.icms_origin)} className="input mt-1">
              <option value="0">0 · Nacional</option><option value="1">1 · Estrangeira (importação direta)</option><option value="2">2 · Estrangeira (mercado interno)</option>
              {[3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n}</option>)}
            </select></label>
          <label className="label">CFOP no mesmo estado<input name="cfop_internal" required inputMode="numeric" defaultValue={fs.cfop_internal} className="input mt-1 font-mono" /></label>
          <label className="label">CFOP para outro estado<input name="cfop_interstate" required inputMode="numeric" defaultValue={fs.cfop_interstate} className="input mt-1 font-mono" /></label>
          <label className="label">CSOSN (ICMS do Simples)
            <select name="icms_csosn" defaultValue={fs.icms_csosn} className="input mt-1">
              <option value="102">102 · sem permissão de crédito</option><option value="103">103 · isenção por faixa de receita</option>
              <option value="300">300 · imune</option><option value="400">400 · não tributada</option>
            </select></label>
          <label className="label">CST do PIS<input name="pis_cst" required inputMode="numeric" maxLength={2} defaultValue={fs.pis_cst} className="input mt-1 font-mono" /></label>
          <label className="label">CST da COFINS<input name="cofins_cst" required inputMode="numeric" maxLength={2} defaultValue={fs.cofins_cst} className="input mt-1 font-mono" /></label>
          <label className="label">Como o cliente comprou
            <select name="buyer_presence" defaultValue={String(fs.buyer_presence)} className="input mt-1">
              <option value="3">Por telefone / WhatsApp</option><option value="2">Pela internet</option><option value="1">Presencial</option><option value="4">Entrega em domicílio (NFC-e)</option><option value="9">Outros</option>
            </select></label>
          <label className="label">Forma de pagamento na nota
            <select name="payment_code" defaultValue={fs.payment_code} className="input mt-1">
              <option value="99">Outros (combinado com o cliente)</option><option value="15">Boleto</option><option value="17">PIX</option>
              <option value="03">Cartão de crédito</option><option value="04">Cartão de débito</option><option value="01">Dinheiro</option><option value="20">PIX estático</option>
            </select></label>
          <label className="flex items-center gap-2 text-sm text-forest-700 md:col-span-4"><input type="checkbox" name="send_email" defaultChecked={fs.send_email} /> A Focus manda o PDF e o XML para o e-mail do cliente (quando cadastrado)</label>
        </ActionForm>
      </details>

      <section id="registrar" className="card scroll-mt-24 space-y-4">
        <h2 className="text-lg font-bold text-forest-900">Registrar nota emitida fora do Nutra</h2>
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
                    {i.nfeId && <a href={fileUrl(i.nfeId)} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs">DANFE ↗</a>}
                    {i.pdfUrl && <a href={i.pdfUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs">PDF ↗</a>}
                    {i.status === 'issued' && !i.nfeId && (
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
        <p className="text-xs text-forest-400">Notas emitidas pela Focus são canceladas na SEFAZ pelo quadro acima. Para notas registradas à mão, marcar o cancelamento aqui não cancela na SEFAZ: cancele no emissor e depois marque aqui. Atualizado em {formatDateTime(new Date())}.</p>
      </section>
    </div>
  );
}
