import Link from 'next/link';
import { listActiveMembers, listIncidents } from '@nutra/domain';
import { INCIDENT_KIND, INCIDENT_STATUS, formatDateTime, incidentTone } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { StatusBadge, Tone } from '@/components/ui/status-badge';
import { updateIncidentAction } from '../rastreamento/actions';

export const metadata = { title: 'Ocorrências' };
const TABS = { active: 'Em aberto', resolved: 'Resolvidas', canceled: 'Canceladas', all: 'Todas' } as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await requirePermission('logistics.read');
  const sp = await searchParams;
  const status = (Object.keys(TABS) as (keyof typeof TABS)[]).find((k) => k === sp.status) ?? 'active';
  const canManage = ctx.permissions.has('logistics.manage');
  const org = ctx.org.organizationId;
  const [rows, members] = await asCurrentUser((tx) => Promise.all([listIncidents(tx, org, { status }), canManage ? listActiveMembers(tx, org) : Promise.resolve([])]));
  const now = Date.now();
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Logística" title="Ocorrências" description="Problemas na entrega, com responsável e prazo. Para abrir uma ocorrência, use a tela do pedido.">
        <nav className="flex flex-wrap gap-1 rounded-xl bg-forest-50 p-1">{(Object.keys(TABS) as (keyof typeof TABS)[]).map((k) => (
          <Link key={k} href={`?status=${k}`} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${status === k ? 'bg-white text-forest-900 shadow' : 'text-forest-400'}`}>{TABS[k]}</Link>))}
        </nav>
      </PageHeader>
      {rows.length === 0 ? <EmptyState title="Nenhuma ocorrência aqui" text="Quando uma entrega tiver problema, abra a ocorrência no pedido." /> : (
        <ul className="space-y-3">{rows.map((i) => {
          const active = i.status === 'open' || i.status === 'in_progress';
          const late = active && i.dueAt && new Date(i.dueAt).getTime() < now;
          return (
            <li key={i.id} className="card">
              <div className="flex flex-wrap items-start gap-4">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-forest-900">
                    <Link href={`/pedidos/${i.orderId}`} className="hover:text-leaf-600">Pedido #{i.orderNumber}</Link>
                    <span className="text-forest-300">·</span>{INCIDENT_KIND[i.kind] ?? i.kind}
                    <Tone tone={incidentTone(i.status)}>{INCIDENT_STATUS[i.status] ?? i.status}</Tone>
                    <StatusBadge axis="logistics" status={i.logistics} />
                  </p>
                  <p className="mt-1 text-sm text-forest-600">{i.description}</p>
                  {i.resolution && <p className="mt-1 text-sm text-leaf-700"><b>Solução:</b> {i.resolution}</p>}
                  <p className="mt-1 text-xs text-forest-400">
                    {i.customerName ?? 'Cliente oculto'} · aberta em {formatDateTime(i.openedAt)} · {i.assigneeName ?? 'sem responsável'}
                    {i.dueAt && active && <span className={late ? 'font-semibold text-red-600' : ''}> · {late ? 'atrasada, prazo ' : 'prazo '}{formatDateTime(i.dueAt)}</span>}
                    {i.resolvedAt && <> · encerrada em {formatDateTime(i.resolvedAt)}</>}
                  </p>
                </div>
              </div>
              {canManage && active && (
                <ActionForm action={updateIncidentAction} submit="Salvar" submitClass="btn-secondary" className="mt-4 grid items-end gap-2 border-t border-forest-50 pt-4 sm:grid-cols-6">
                  <input type="hidden" name="incidentId" value={i.id} />
                  <label className="label sm:col-span-1">Situação<select name="status" defaultValue={i.status} className="input mt-1">
                    <option value="open">Aberta</option><option value="in_progress">Em tratamento</option><option value="resolved">Resolvida</option><option value="canceled">Cancelada</option></select></label>
                  <label className="label sm:col-span-2">Responsável<select name="assigneeId" defaultValue={i.assigneeUserId ?? ''} className="input mt-1">
                    <option value="">Manter</option>{members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>
                  <label className="label sm:col-span-3">Como foi resolvida<input name="resolution" placeholder="Obrigatório ao resolver" className="input mt-1" /></label>
                </ActionForm>
              )}
            </li>);
        })}</ul>
      )}
    </div>
  );
}
