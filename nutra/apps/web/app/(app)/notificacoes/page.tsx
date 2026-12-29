import Link from 'next/link';
import { listNotifications, myPushDevices, myWebhooks, myWhatsapp } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { vapidPublicKey } from '@/lib/push';
import { addWebhookAction, markReadAction, removeWebhookAction, saveWhatsappAction, testPushAction, testWebhookAction } from './actions';
import { PushSetup } from './push-setup';
import { JourneySimulator } from './journey-simulator';

const fmtPhone = (d: string | null) => { const m = d ? /^55(\d{2})(\d{4,5})(\d{4})$/.exec(d) : null; return m ? `(${m[1]}) ${m[2]}-${m[3]}` : d ?? ''; };

export const metadata = { title: 'Notificações' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const ctx = await requirePermission('notifications.read');
  const org = ctx.org.organizationId;
  const [items, devices, wa, publicKey, hooks] = await Promise.all([
    asCurrentUser((tx) => Promise.all([listNotifications(tx, org), myPushDevices(tx), myWhatsapp(tx, org), myWebhooks(tx)])), vapidPublicKey(),
  ]).then(([[a, b, c, w], k]) => [a, b, c, k, w] as const);
  const unread = items.filter((n) => !n.readAt).length;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Principal" title="Notificações" description="Avisos automáticos dos pedidos, inclusive os lançados na 123log: venda fechada, enviado, saiu para entrega, aguardando retirada, entregue, ocorrência, voltando, devolvido, cancelado e dinheiro recebido. Também tarefas, estoque e premiações.">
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
            <p className="text-xs text-forest-400">{devices.length === 1 ? '1 aparelho recebendo' : `${devices.length} aparelhos recebendo`}: {devices.map((d) => d.device ?? 'aparelho').join(', ')}</p>)}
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

      <section className="card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-2xl">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-leaf-600">Aplicativos externos</p>
            <h2 className="text-lg font-bold text-forest-900">Webhook: Pushcut ou outro aplicativo</h2>
            <p className="text-sm text-forest-500">Cada aviso também é enviado (POST com JSON) para os endereços que você cadastrar. O endereço fica guardado só no servidor; aqui aparece mascarado.</p>
          </div>
        </div>
        {hooks.length > 0 && (
          <ul className="divide-y divide-forest-100 rounded-xl border border-forest-100">{hooks.map((h) => {
            const failing = h.lastErrorAt && (!h.lastOkAt || h.lastErrorAt > h.lastOkAt);
            return (
              <li key={h.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${failing ? 'bg-red-500' : h.lastOkAt ? 'bg-lime-400 shadow-[0_0_8px_#9EDC5E]' : 'bg-forest-200'}`} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-forest-900">{h.label ?? (h.kind === 'pushcut' ? 'Pushcut' : 'Webhook')}
                    <span className="ml-2 rounded-full bg-forest-50 px-2 py-0.5 text-[10px] font-semibold uppercase text-forest-500">{h.kind === 'pushcut' ? 'Pushcut' : 'JSON'}</span></p>
                  <p className="truncate font-mono text-[11px] text-forest-400" title={h.urlMasked}>{h.urlMasked}</p>
                  <p className="text-xs text-forest-500">{failing ? <span className="text-red-600">Última tentativa falhou: {h.lastError}</span>
                    : h.lastOkAt ? `Último envio confirmado em ${formatDateTime(h.lastOkAt)}` : 'Ainda não testado.'}</p>
                </div>
                <ActionForm action={testWebhookAction} submit="Testar" submitClass="btn-secondary text-xs"><input type="hidden" name="webhookId" value={h.id} /></ActionForm>
                <ActionForm action={removeWebhookAction} submit="Remover" submitClass="max-lg:-my-2 max-lg:py-3 text-xs font-semibold text-forest-400 hover:text-red-600" inline confirm="Remover este webhook?">
                  <input type="hidden" name="webhookId" value={h.id} /></ActionForm>
              </li>);
          })}</ul>)}
        <ActionForm action={addWebhookAction} submit="Adicionar webhook" submitClass="btn-secondary" reset className="grid gap-3 md:grid-cols-[1fr_220px_auto] md:items-end">
          <label className="label">Endereço (URL)
            <input name="url" type="url" required maxLength={1000} placeholder="https://api.pushcut.io/…/notifications/Nutra" className="input mt-1 font-mono text-sm" autoComplete="off" /></label>
          <label className="label">Nome (opcional)
            <input name="label" maxLength={60} placeholder="iPhone do Arthur" className="input mt-1" /></label>
        </ActionForm>
        <details className="rounded-xl bg-forest-50 p-3 text-sm text-forest-600">
          <summary className="cursor-pointer font-semibold text-forest-800">Como pegar o endereço no Pushcut</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 [overflow-wrap:anywhere]">
            <li>No app Pushcut, em <b>Notifications</b>, crie uma notificação (ex.: &quot;Nutra&quot;).</li>
            <li>Abra a notificação e copie o <b>Webhook URL</b> (https://api.pushcut.io/…/notifications/Nutra).</li>
            <li>Cole acima, salve e toque em <b>Testar</b>.</li>
          </ol>
          <p className="mt-2 text-xs">O link contém o segredo da sua conta Pushcut: não compartilhe. O título e o texto de cada aviso (ex.: &quot;Venda fechada · #123&quot;) só aparecem no plano Pro do Pushcut; no grátis chega o texto fixo da notificação criada no app. Tocar no aviso abre a tela no Nutra.</p>
          <p className="mt-2 text-xs">Outros aplicativos recebem: <code className="font-mono">{'{ source, event, kind, title, body, url, created_at }'}</code>.</p>
        </details>
      </section>

      <section className="card grid gap-6 border-leaf-200 bg-gradient-to-br from-lime-50 via-white to-white md:grid-cols-[1fr_1.2fr]">
        <div className="space-y-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-leaf-600">Testar</p>
          <h2 className="text-lg font-bold text-forest-900">Simular um pedido do começo ao fim</h2>
          <p className="text-sm text-forest-500">Você recebe, um a um, os avisos que gestores e vendedoras recebem num pedido de verdade — com o mesmo texto, marcados como &quot;Simulação&quot;. Nenhum pedido, cliente ou valor é lançado: só chegam as notificações, no sino, nos celulares ativados e nos webhooks.</p>
          <div className="border-t border-forest-100 pt-3">
            <p className="text-sm text-forest-600">Teste rápido, um aviso só:</p>
            <ActionForm action={testPushAction} submit="Enviar notificação de teste" submitClass="btn-secondary" />
          </div>
        </div>
        <JourneySimulator />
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
            {!n.readAt && <ActionForm action={markReadAction} submit="Lida" submitClass="-m-2 p-3 text-xs font-semibold text-leaf-600 hover:underline" inline><input type="hidden" name="id" value={n.id} /></ActionForm>}
          </li>))}
        </ul>
      )}
    </div>
  );
}
