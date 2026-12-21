import Link from 'next/link';
import { listActiveMembers, listTasks } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Tone } from '@/components/ui/status-badge';
import { createTaskAction, taskStatusAction } from './actions';

export const metadata = { title: 'Tarefas' };
const PRIORITY = { low: ['Baixa', 'muted'], normal: ['Normal', 'info'], high: ['Alta', 'bad'] } as const;
const STATUS = { open: 'Abertas', done: 'Concluídas', canceled: 'Canceladas' } as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ escopo?: string; status?: string }> }) {
  const ctx = await requirePermission('tasks.read');
  const sp = await searchParams;
  const scope = sp.escopo === 'todas' ? 'all' : 'mine';
  const status = (Object.keys(STATUS) as (keyof typeof STATUS)[]).find((s) => s === sp.status) ?? 'open';
  const canManage = ctx.permissions.has('tasks.manage');
  const org = ctx.org.organizationId;
  const [tasks, members] = await asCurrentUser((tx) => Promise.all([listTasks(tx, org, { scope, status }), canManage ? listActiveMembers(tx, org) : Promise.resolve([])]));
  const now = Date.now();
  const tab = (href: string, label: string, on: boolean) => <Link href={href} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${on ? 'bg-white text-forest-900 shadow' : 'text-forest-400'}`}>{label}</Link>;
  const q = (o: Record<string, string>) => '?' + new URLSearchParams({ escopo: scope === 'all' ? 'todas' : 'minhas', status, ...o }).toString();
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Comercial" title="Tarefas" description="Quem recebe uma tarefa é avisado nas notificações.">
        <nav className="flex flex-wrap gap-1 rounded-xl bg-forest-50 p-1">{tab(q({ escopo: 'minhas' }), 'Minhas', scope === 'mine')}{tab(q({ escopo: 'todas' }), 'Todas que vejo', scope === 'all')}</nav>
        <nav className="flex flex-wrap gap-1 rounded-xl bg-forest-50 p-1">{(Object.keys(STATUS) as (keyof typeof STATUS)[]).map((s) => <span key={s}>{tab(q({ status: s }), STATUS[s], status === s)}</span>)}</nav>
      </PageHeader>
      {canManage && (
        <details className="card group">
          <summary className="flex cursor-pointer list-none items-center justify-between font-bold text-forest-900">Nova tarefa <span className="text-leaf-500 transition group-open:rotate-45">＋</span></summary>
          <ActionForm action={createTaskAction} submit="Criar tarefa" reset className="mt-4 grid gap-3 sm:grid-cols-6">
            <label className="label sm:col-span-4">Título<input name="title" required minLength={2} className="input mt-1" /></label>
            <label className="label sm:col-span-2">Prioridade<select name="priority" defaultValue="normal" className="input mt-1"><option value="low">Baixa</option><option value="normal">Normal</option><option value="high">Alta</option></select></label>
            <label className="label sm:col-span-3">Responsável<select name="assigneeId" defaultValue="" className="input mt-1"><option value="">Eu mesmo</option>{members.filter((m) => m.userId !== ctx.user.id).map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>
            <label className="label sm:col-span-3">Prazo<input type="datetime-local" name="dueAt" className="input mt-1" /></label>
            <label className="label sm:col-span-6">Descrição<textarea name="description" rows={2} className="input mt-1" /></label>
          </ActionForm>
        </details>
      )}
      {tasks.length === 0 ? <EmptyState title={`Nenhuma tarefa ${STATUS[status].toLowerCase().replace(/s$/, '')}`} /> : (
        <ul className="space-y-2">{tasks.map((t) => {
          const late = t.status === 'open' && t.dueAt && new Date(t.dueAt).getTime() < now;
          const mine = t.assigneeUserId === ctx.user.id || t.createdBy === ctx.user.id;
          return (
            <li key={t.id} className="card flex flex-wrap items-start gap-x-4 gap-y-3 py-4">
              <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
                <p className={`font-semibold ${t.status === 'done' ? 'text-forest-400 line-through' : 'text-forest-900'}`}>{t.title}</p>
                {t.description && <p className="mt-0.5 text-sm text-forest-600">{t.description}</p>}
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-forest-400">
                  <Tone tone={PRIORITY[t.priority][1]}>{PRIORITY[t.priority][0]}</Tone>
                  {t.dueAt && <span className={late ? 'font-semibold text-red-600' : ''}>{late ? 'Atrasada · ' : 'Prazo '}{formatDateTime(t.dueAt)}</span>}
                  <span>· {t.assigneeName ?? 'Sem responsável'}</span>
                  {t.customerId && <Link className="text-leaf-600" href={`/clientes/${t.customerId}`}>· {t.customerName}</Link>}
                  {t.orderId && <Link className="text-leaf-600" href={`/pedidos/${t.orderId}`}>· pedido #{t.orderNumber}</Link>}
                </p>
              </div>
              {(mine || canManage) && (
                <div className="flex gap-2">
                  {t.status !== 'done' && <StatusButton id={t.id} to="done" label="Concluir" cls="btn" />}
                  {t.status === 'open' && <StatusButton id={t.id} to="canceled" label="Cancelar" cls="btn-secondary" />}
                  {t.status !== 'open' && <StatusButton id={t.id} to="open" label="Reabrir" cls="btn-secondary" />}
                </div>
              )}
            </li>);
        })}</ul>
      )}
    </div>
  );
}

function StatusButton({ id, to, label, cls }: { id: string; to: string; label: string; cls: string }) {
  return <ActionForm action={taskStatusAction} submit={label} submitClass={cls} inline><input type="hidden" name="taskId" value={id} /><input type="hidden" name="status" value={to} /></ActionForm>;
}
