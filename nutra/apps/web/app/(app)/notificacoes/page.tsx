import Link from 'next/link';
import { listNotifications, myPushDevices, myWhatsapp } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { vapidPublicKey } from '@/lib/push';
import { markReadAction, saveWhatsappAction, testPushAction } from './actions';
import { PushSetup } from './push-setup';

const fmtPhone = (d: string | null) => { const m = d ? /^55(\d{2})(\d{4,5})(\d{4})$/.exec(d) : null; return m ? `(${m[1]}) ${m[2]}-${m[3]}` : d ?? ''; };

export const metadata = { title: 'Notificações' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const ctx = await requirePermission('notifications.read');
  const org = ctx.org.organizationId;
  const [items, devices, wa, publicKey] = await Promise.all([
    asCurrentUser((tx) => Promise.all([listNotifications(tx, org), myPushDevices(tx), myWhatsapp(tx, org)])), vapidPublicKey(),
  ]).then(([[a, b, c], k]) => [a, b, c, k] as const);
  const unread = items.filter((n) => !n.readAt).length;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Principal" title="Notificações" description="Avisos gerados automaticamente: tarefas atribuídas, pedidos entregues, recebidos ou com ocorrência, negócios ganhos e premiações.">
        {unread > 0 && <ActionForm action={markReadAction} submit={`Marcar ${unread} como lidas`} submitClass="btn-secondary" inline />}
      </PageHeader>

      <section className="card grid gap-6 md:grid-cols-2">
        <div className="space-y-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-leaf-600">Receber no celular</p>
            <h2 className="text-lg font-bold text-forest-900">Avisos na tela do aparelho</h2>
            <p className="text-sm text-forest-500">Venda fechada, dinheiro recebido, pedido entregue e tudo que aparece nesta lista chega também como notificação, mesmo com o Nutra fechado.</p>
          </div>
          <PushSetup publicKey={publicKey} />
          {devices.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs text-forest-400">{devices.length === 1 ? '1 aparelho recebendo' : `${devices.length} aparelhos recebendo`}: {devices.map((d) => d.device ?? 'aparelho').join(', ')}</p>
              <ActionForm action={testPushAction} submit="Enviar aviso de teste" submitClass="btn-secondary text-xs" inline />
            </div>)}
        </div>
        <div className="space-y-3 md:border-l md:border-forest-100 md:pl-6">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-leaf-600">WhatsApp</p>
            <h2 className="text-lg font-bold text-forest-900">Seu número de WhatsApp</h2>
            <p className="text-sm text-forest-500">Usado pelas automações que avisam a atendente, por exemplo: pedido entregue com os dados do cliente e o botão para abrir a conversa e cobrar.</p>
          </div>
          <ActionForm action={saveWhatsappAction} submit="Salvar WhatsApp" submitClass="btn-secondary" className="flex flex-wrap items-end gap-2">
            <label className="label flex-1">DDD + número
              <input name="whatsapp" inputMode="tel" defaultValue={fmtPhone(wa)} placeholder="(11) 98765-4321" className="input mt-1" /></label>
          </ActionForm>
        </div>
      </section>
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
