import Link from 'next/link';
import { listPayables } from '@nutra/domain';
import { PAYABLE_CATEGORIES, PAYABLE_CATEGORY, PAYABLE_STATUS, PAYMENT_METHOD, PAYMENT_METHODS, businessDate, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate } from '@/lib/period';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Tone } from '@/components/ui/status-badge';
import { Pager } from '@/components/ui/pager';
import { cancelPayableAction, createPayableAction, payPayableAction } from '../actions';
import { FinanceNav } from '../nav';

export const metadata = { title: 'Contas a pagar' };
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
  const { rows, total, totalCents } = await asCurrentUser((tx) =>
    listPayables(tx, ctx.org.organizationId, { status, category, limit: LIMIT, offset: (page - 1) * LIMIT }));
  const today = businessDate();
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Financeiro" title="Contas a pagar" description="Despesas da operação, com vencimento e mês de competência (o mês em que a despesa conta na DRE).">
        <nav className="flex gap-1 rounded-xl bg-forest-50 p-1">{(Object.keys(TABS) as (keyof typeof TABS)[]).map((k) => (
          <Link key={k} href={`?${new URLSearchParams({ status: k, ...(category ? { categoria: category } : {}) })}`}
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${status === k ? 'bg-white text-forest-900 shadow' : 'text-forest-400'}`}>{TABS[k]}</Link>))}
        </nav>
      </PageHeader>
      <FinanceNav current="/financeiro/pagar" permissions={ctx.permissions} />

      {canManage && (
        <details className="card group">
          <summary className="cursor-pointer list-none font-semibold text-forest-900">+ Lançar conta</summary>
          <ActionForm action={createPayableAction} submit="Lançar" reset className="mt-4 grid items-end gap-3 sm:grid-cols-6">
            <label className="label sm:col-span-3">Descrição<input name="description" required minLength={2} maxLength={200} className="input mt-1" /></label>
            <label className="label sm:col-span-3">Fornecedor<input name="supplier" maxLength={120} placeholder="Opcional" className="input mt-1" /></label>
            <label className="label sm:col-span-2">Categoria<select name="category" required className="input mt-1">
              {PAYABLE_CATEGORIES.map((c) => <option key={c} value={c}>{PAYABLE_CATEGORY[c]}</option>)}</select></label>
            <label className="label sm:col-span-1">Valor (R$)<input name="amountCents" required inputMode="decimal" placeholder="0,00" className="input mt-1" /></label>
            <label className="label sm:col-span-1">Vencimento<input type="date" name="dueDate" required defaultValue={today} className="input mt-1" /></label>
            <label className="label sm:col-span-2">Competência<input type="date" name="competenceDate" className="input mt-1" title="Se vazio, usa o vencimento" /></label>
            <label className="label sm:col-span-6">Observações<input name="notes" maxLength={2000} placeholder="Opcional" className="input mt-1" /></label>
          </ActionForm>
        </details>
      )}

      <form className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="status" value={status} />
        <label className="label">Categoria<select name="categoria" defaultValue={category ?? ''} className="input mt-1">
          <option value="">Todas</option>{PAYABLE_CATEGORIES.map((c) => <option key={c} value={c}>{PAYABLE_CATEGORY[c]}</option>)}</select></label>
        <button className="btn-secondary">Filtrar</button>
      </form>

      {rows.length === 0 ? <EmptyState title="Nenhuma conta aqui" text={canManage ? 'Lance as despesas da operação para acompanhar vencimentos e a DRE.' : 'As contas lançadas pelo financeiro aparecem aqui.'} /> : (
        <>
          <p className="text-sm text-forest-500">{total} conta(s) · <b className="text-forest-900">{formatBRL(totalCents)}</b></p>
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
                  <ActionForm action={cancelPayableAction} submit="Cancelar conta" submitClass="text-xs font-semibold text-forest-400 hover:text-red-600" inline confirm="Cancelar esta conta? Ela deixa de contar na DRE.">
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
