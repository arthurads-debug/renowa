import Link from 'next/link';
import { listReturns } from '@nutra/domain';
import { RETURN_OUTCOME, RETURN_REASON, RETURN_STATUS, formatBRL, formatDateTime, returnTone } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader, Stat } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Tone } from '@/components/ui/status-badge';
import { advanceReturnAction } from '../rastreamento/actions';

export const metadata = { title: 'Devoluções' };
const TABS = { active: 'Em andamento', closed: 'Encerradas', all: 'Todas' } as const;
const NEXT: Record<string, { to: string; label: string }[]> = {
  requested: [{ to: 'in_transit', label: 'Está voltando' }, { to: 'received', label: 'Recebida' }, { to: 'canceled', label: 'Cancelar' }],
  in_transit: [{ to: 'received', label: 'Recebida' }, { to: 'canceled', label: 'Cancelar' }],
  received: [{ to: 'closed', label: 'Concluir' }],
};

export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await requirePermission('logistics.read');
  const sp = await searchParams;
  const status = (Object.keys(TABS) as (keyof typeof TABS)[]).find((k) => k === sp.status) ?? 'active';
  const canManage = ctx.permissions.has('logistics.manage');
  const org = ctx.org.organizationId;
  const [rows, all] = await asCurrentUser((tx) => Promise.all([listReturns(tx, org, { status }), listReturns(tx, org, { status: 'all' })]));
  const active = all.filter((r) => !['closed', 'canceled'].includes(r.status));
  const restocked = all.filter((r) => r.outcome === 'restocked').length;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Logística" title="Devoluções" description="Mercadoria que volta: recusas, não localizados e pedidos do cliente. O produto volta ao estoque quando o pedido é marcado como devolvido; conclua como “Descartado” se veio estragado. O que fica guardado na 123log volta ao saldo quando ela dá entrada.">
        <nav className="flex flex-wrap gap-1 rounded-xl bg-forest-50 p-1">{(Object.keys(TABS) as (keyof typeof TABS)[]).map((k) => (
          <Link key={k} href={`?status=${k}`} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${status === k ? 'bg-white text-forest-900 shadow' : 'text-forest-400'}`}>{TABS[k]}</Link>))}
        </nav>
      </PageHeader>
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Em andamento" value={active.length} tone={active.length ? 'warn' : 'default'} />
        <Stat label="Valor em devolução" value={formatBRL(active.reduce((a, r) => a + r.totalCents, 0))} sub="soma dos pedidos em andamento" />
        <Stat label="Voltaram ao estoque" value={restocked} sub={`de ${all.length} devolução(ões) registradas`} />
      </div>
      {rows.length === 0 ? <EmptyState title="Nenhuma devolução aqui" /> : (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead><tr><th>Pedido</th><th>Motivo</th><th>Situação</th><th>Aberta</th><th className="text-right">Valor</th>{canManage && <th>Ação</th>}</tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td><Link href={`/pedidos/${r.orderId}`} className="font-semibold text-forest-900 hover:text-leaf-600">#{r.orderNumber}</Link>
                  <span className="block text-xs text-forest-400">{r.customerName ?? 'Cliente oculto'}</span></td>
                <td className="text-sm">{RETURN_REASON[r.reason] ?? r.reason}{r.notes && <span className="ml-auto block max-w-[260px] truncate sm:ml-0 text-xs text-forest-400" title={r.notes}>{r.notes}</span>}</td>
                <td><Tone tone={returnTone(r.status)}>{RETURN_STATUS[r.status] ?? r.status}</Tone>
                  {r.outcome && <span className="mt-1 block text-xs text-forest-400">{RETURN_OUTCOME[r.outcome]}</span>}</td>
                <td className="whitespace-nowrap text-xs text-forest-400">{formatDateTime(r.createdAt)}</td>
                <td className="text-right tabular-nums">{formatBRL(r.totalCents)}</td>
                {canManage && <td>{(NEXT[r.status] ?? []).length > 0 && (
                  <ActionForm action={advanceReturnAction} submit="Ok" submitClass="btn-secondary" inline className="flex flex-wrap items-center gap-1.5">
                    <input type="hidden" name="returnId" value={r.id} />
                    <select name="to" className="input w-auto py-1 text-xs" aria-label="Nova situação">{NEXT[r.status]!.map((x) => <option key={x.to} value={x.to}>{x.label}</option>)}</select>
                    {r.status === 'received' && <select name="outcome" className="input w-auto py-1 text-xs" aria-label="Destino">{Object.entries(RETURN_OUTCOME).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
                  </ActionForm>)}</td>}
              </tr>))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
