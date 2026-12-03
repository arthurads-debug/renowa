import Link from 'next/link';
import { listNotifications } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { markReadAction } from './actions';

export const metadata = { title: 'Notificações' };

export default async function Page() {
  const ctx = await requirePermission('notifications.read');
  const items = await asCurrentUser((tx) => listNotifications(tx, ctx.org.organizationId));
  const unread = items.filter((n) => !n.readAt).length;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Principal" title="Notificações" description="Avisos gerados automaticamente: tarefas atribuídas, pedidos entregues, recebidos ou com ocorrência, negócios ganhos e premiações.">
        {unread > 0 && <ActionForm action={markReadAction} submit={`Marcar ${unread} como lidas`} submitClass="btn-secondary" inline />}
      </PageHeader>
      {items.length === 0 ? <EmptyState title="Nada por aqui" text="Quando algo acontecer com você ou com seus pedidos, aparece nesta lista." /> : (
        <ul className="space-y-2">{items.map((n) => (
          <li key={n.id} className={`card flex items-start gap-4 py-4 ${n.readAt ? 'opacity-60' : ''}`}>
            <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${n.readAt ? 'bg-forest-200' : 'animate-pulse bg-lime-400 shadow-[0_0_10px_#9EDC5E]'}`} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-forest-900">{n.link ? <Link href={n.link} className="hover:text-leaf-600">{n.title}</Link> : n.title}</p>
              {n.body && <p className="text-sm text-forest-600">{n.body}</p>}
              <p className="mt-1 text-xs text-forest-400">{formatDateTime(n.createdAt)}</p>
            </div>
            {!n.readAt && <ActionForm action={markReadAction} submit="Lida" submitClass="text-xs font-semibold text-leaf-600 hover:underline" inline><input type="hidden" name="id" value={n.id} /></ActionForm>}
          </li>))}
        </ul>
      )}
    </div>
  );
}
