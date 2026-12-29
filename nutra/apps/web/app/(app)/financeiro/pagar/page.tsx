import Link from 'next/link';
import { financeSummary, listPayables } from '@nutra/domain';
import { PAYABLE_CATEGORIES, PAYABLE_CATEGORY, PAYABLE_STATUS, PAYMENT_METHOD, PAYMENT_METHODS, businessDate, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate } from '@/lib/period';
import { EmptyState, PageHeader, Stat } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Tone } from '@/components/ui/status-badge';
import { Pager } from '@/components/ui/pager';
import { cancelPayableAction, createExpenseAction, payPayableAction } from '../actions';
import { FinanceNav } from '../nav';

export const metadata = { title: 'Despesas' };
const LIMIT = 50;
const TABS = { open: 'Em aberto', overdue: 'Vencidas', paid: 'Pagas', canceled: 'Canceladas', all: 'Todas' } as const;
type SP = { status?: string; categoria?: string; p?: string };

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePermission('finance.read');
  const sp = await searchParams;
  const status = (Object.keys(TABS) as (keyof typeof TABS)[]).find((k) => k === sp.status) ?? 'open';
  const category = PAYABLE_CATEGORIES.find((c) => c === sp.categoria);
  const page = Math.max(1, Number(sp.p) || 1);
  const canManage = ctx.permissions.has('finance.manage');
  const [{ rows, total, totalCents }, sum] = await asCurrentUser(async (tx) => [
    await listPayables(tx, ctx.org.organizationId, { status, category, limit: LIMIT, offset: (page - 1) * LIMIT }),
    await financeSummary(tx, ctx.org.organizationId),
  ] as const);
  const today = businessDate();
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Financeiro" title="Despesas" description="Tudo o que sai do caixa: lance a despesa já paga ou com vencimento. A competência é o mês em que ela conta na DRE." />
      <FinanceNav current="/financeiro/pagar" permissions={ctx.permissions} />
      {canManage && (
        <section className="card" id="lancar">
          <h2 className="font-bold text-forest-900">Lançar despesa</h2>
          <ActionForm action={createExpenseAction} submit="Lançar despesa" reset className="mt-4 grid items-end gap-3 sm:grid-cols-6">
            <label className="label sm:col-span-3">Descrição<input name="description" required minLength={2} maxLength={200} className="input mt-1" /></label>
            <label className="label sm:col-span-3">Fornecedor<input name="supplier" maxLength={120} placeholder="Opcional" className="input mt-1" /></label>
            <label className="label sm:col-span-2">Categoria<select name="category" required className="input mt-1">
              {PAYABLE_CATEGORIES.map((c) => <option key={c} value={c}>{PAYABLE_CATEGORY[c]}</option>)}</select></label>
            <label className="label sm:col-span-1">Valor (R$)<input name="amountCents" required inputMode="decimal" placeholder="0,00" className="input mt-1" /></label>
            <label className="label sm:col-span-1">Data / vencimento<input type="date" name="dueDate" required defaultValue={today} className="input mt-1" /></label>
            <label className="label sm:col-span-2">Competência<input type="date" name="competenceDate" className="input mt-1" title="Se vazio, usa o vencimento" /></label>
            <label className="label sm:col-span-6">Observações<input name="notes" maxLength={2000} placeholder="Opcional" className="input mt-1" /></label>
            <fieldset className="group grid items-end gap-3 rounded-xl bg-forest-50/70 p-3 sm:col-span-6 sm:grid-cols-6">
              <label className="flex items-center gap-2 text-sm font-semibold text-forest-800 sm:col-span-2">
                <input type="checkbox" name="paidNow" defaultChecked className="h-4 w-4 accent-leaf-600" /> Já está paga
              </label>
              <label className="label hidden group-has-[input:checked]:block sm:col-span-2">Forma<select name="method" defaultValue="pix" className="input mt-1">
                {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD[m]}</option>)}</select></label>
              <label className="label hidden group-has-[input:checked]:block sm:col-span-2">Pago em<input type="date" name="paidAt" defaultValue={today} max={today} className="input mt-1" /></label>
              <p className="text-xs text-forest-400 group-has-[input:checked]:hidden sm:col-span-4">Fica em aberto até você registrar o pagamento.</p>
            </fieldset>
          </ActionForm>
        </section>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Em aberto" value={formatBRL(sum.payablesOpenCents)} sub={`${formatBRL(sum.payablesNext7Cents)} vencem em 7 dias`} />
        <Stat label="Vencidas" value={formatBRL(sum.payablesOverdueCents)} tone={sum.payablesOverdueCount ? 'bad' : 'default'}
          sub={sum.payablesOverdueCount ? `${sum.payablesOverdueCount} despesa(s) em atraso` : 'nenhuma em atraso'} />
        <Stat label="Pago este mês" value={formatBRL(sum.paidMonthCents)} />
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
      <nav className="flex flex-wrap gap-1 rounded-xl bg-forest-50 p-1">{(Object.keys(TABS) as (keyof typeof TABS)[]).map((k) => (
        <Link key={k} href={`?${new URLSearchParams({ status: k, ...(category ? { categoria: category } : {}) })}`}
          className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${status === k ? 'bg-white text-forest-900 shadow' : 'text-forest-400'}`}>{TABS[k]}</Link>))}
      </nav>
      <form className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="status" value={status} />
        <label className="label">Categoria<select name="categoria" defaultValue={category ?? ''} className="input mt-1">
          <option value="">Todas</option>{PAYABLE_CATEGORIES.map((c) => <option key={c} value={c}>{PAYABLE_CATEGORY[c]}</option>)}</select></label>
        <button className="btn-secondary">Filtrar</button>
      </form>
      </div>

      {rows.length === 0 ? <EmptyState title="Nenhuma despesa aqui" text={canManage ? 'Lance as despesas da operação para acompanhar o caixa e a DRE.' : 'As despesas lançadas pelo financeiro aparecem aqui.'} /> : (
        <>
          <p className="text-sm text-forest-500">{total} despesa(s) · <b className="text-forest-900">{formatBRL(totalCents)}</b></p>
          <ul className="space-y-3">{rows.map((r) => (
            <li key={r.id} className="card">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-forest-900">{r.description}
                    {r.overdue ? <Tone tone="bad">Vencida</Tone> : <Tone tone={r.status === 'paid' ? 'ok' : r.status === 'canceled' ? 'muted' : 'warn'}>{PAYABLE_STATUS[r.status] ?? r.status}</Tone>}</p>
                  <p className="mt-1 text-xs text-forest-400">
                    {PAYABLE_CATEGORY[r.category] ?? r.category}{r.supplier && <> · {r.supplier}</>} · vence {brDate(r.dueDate)} · competência {brDate(r.competenceDate).slice(3)}
                    {r.paidAt && <> · paga em {formatDateTime(r.paidAt)}{r.method && <> ({PAYMENT_METHOD[r.method] ?? r.method})</>}</>}
                  </p>
                  {r.notes && <p className="mt-1 text-sm text-forest-600">{r.notes}</p>}
                </div>
                <p className={`text-xl font-extrabold tabular-nums ${r.overdue ? 'text-red-600' : 'text-forest-900'}`}>{formatBRL(r.paidCents ?? r.amountCents)}</p>
              </div>
              {canManage && r.status === 'open' && (
                <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-forest-50 pt-4">
                  <ActionForm action={payPayableAction} submit="Registrar pagamento" submitClass="btn-secondary" inline className="flex flex-wrap items-center gap-1.5">
                    <input type="hidden" name="payableId" value={r.id} />
                    <input name="paidCents" inputMode="decimal" defaultValue={(r.amountCents / 100).toFixed(2).replace('.', ',')} className="input w-28" aria-label="Valor pago (R$)" />
                    <select name="method" defaultValue="pix" className="input w-32" aria-label="Forma de pagamento">
                      {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD[m]}</option>)}</select>
                    <input type="date" name="paidAt" defaultValue={today} max={today} className="input w-36" aria-label="Data do pagamento" />
                  </ActionForm>
                  <ActionForm action={cancelPayableAction} submit="Cancelar despesa" submitClass="max-lg:-my-2 max-lg:py-3 text-xs font-semibold text-forest-400 hover:text-red-600" inline confirm="Cancelar esta despesa? Ela deixa de contar na DRE.">
                    <input type="hidden" name="payableId" value={r.id} />
                  </ActionForm>
                </div>
              )}
            </li>))}
          </ul>
          <Pager page={page} total={total} limit={LIMIT} params={{ status, categoria: category }} />
        </>
      )}
    </div>
  );
}
