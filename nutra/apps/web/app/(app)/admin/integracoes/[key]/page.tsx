import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { whatsappConnection } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { publicOrigin } from '@/lib/env';
import { guides } from '@/lib/setup';
import { discoverNumbers } from '@/lib/whatsapp';
import { HUB_HREF, integrationHub, type HubKey } from '@/lib/integration-hub';
import { ActionForm } from '@/components/ui/action-form';
import { SetupGuide } from '@/components/ui/setup-guide';
import { IntegrationMark, StatePill } from '@/components/ui/integration-card';
import { connectWhatsappAction, disconnectWhatsappAction } from '../actions';

export const dynamic = 'force-dynamic';

const KEYS = ['whatsapp', 'paylog', 'ai', 'invoices', 'routine'] as const;
type DetailKey = (typeof KEYS)[number];

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const names: Record<string, string> = { whatsapp: 'WhatsApp', paylog: 'Paylog', ai: 'IA', invoices: 'Notas fiscais', routine: 'Rotinas automáticas' };
  return { title: `${names[key] ?? 'Integração'} · Integrações` };
}

export default async function Page({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ waba?: string }> }) {
  const { key: raw } = await params;
  if (raw === 'meta' || raw === 'google') redirect(HUB_HREF[raw as HubKey]);
  if (!(KEYS as readonly string[]).includes(raw)) notFound();
  const key = raw as DetailKey;
  const ctx = await requirePermission('integrations.read');
  const sp = await searchParams;
  const org = ctx.org.organizationId;
  const canManage = ctx.permissions.has('integrations.manage');
  const { items, platformAdmin } = await integrationHub(ctx);
  const item = items.find((i) => i.key === key)!;
  const g = guides(publicOrigin(await headers()), { showSecrets: canManage, org, platformAdmin })[key];

  let whatsapp: React.ReactNode = null;
  if (key === 'whatsapp') {
    const wa = await asCurrentUser((tx) => whatsappConnection(tx, org));
    const hint = sp.waba && /^[0-9]{5,30}$/.test(sp.waba) ? sp.waba : wa.wabaId;
    const discovery = canManage && g.ready && !ctx.org.isDemo ? await discoverNumbers(hint) : null;
    whatsapp = (
      <section id="numero" className="card scroll-mt-24 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-forest-900">Número da empresa</h2>
            <p className="mt-0.5 text-sm text-forest-500">{wa.phoneNumberId ? <>Ligado a <b className="text-forest-800">{wa.display || wa.phoneNumberId}</b>{wa.lastTestedAt && <> · desde {formatDateTime(wa.lastTestedAt)}</>}</> : 'Nenhum número ligado ainda.'}</p>
            {wa.lastError && <p className="mt-1 text-sm text-red-600">{wa.lastError}</p>}
          </div>
          {canManage && wa.phoneNumberId && <ActionForm action={disconnectWhatsappAction} submit="Desconectar" submitClass="btn-secondary text-red-600" confirm="Desconectar o número? Mensagens novas deixam de entrar no Nutra." />}
        </div>
        {ctx.org.isDemo ? <p className="rounded-xl bg-forest-50 px-3 py-2.5 text-sm text-forest-600">A organização de demonstração não se conecta a números reais.</p>
          : !g.ready ? <p className="rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-800">Siga o passo a passo abaixo. Assim que o token estiver no servidor, os números da empresa aparecem aqui para escolher.</p>
          : !canManage ? <p className="text-sm text-forest-500">Só quem administra integrações escolhe o número.</p>
          : (
            <div className="space-y-3">
              {discovery?.error && <p role="alert" className="text-sm text-red-600">{discovery.error}</p>}
              {discovery && discovery.numbers.length > 0 ? (
                <ul className="divide-y divide-forest-50 overflow-hidden rounded-xl border border-forest-100">{discovery.numbers.map((n) => (
                  <li key={n.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                    <span><span className="block font-semibold text-forest-900">{n.display}</span>
                      <span className="block text-xs text-forest-400">{n.name ?? 'Sem nome verificado'}{n.quality ? ` · qualidade ${n.quality}` : ''}</span></span>
                    {wa.phoneNumberId === n.id ? <span className="text-sm font-semibold text-leaf-700">Em uso</span> : (
                      <ActionForm action={connectWhatsappAction} submit="Usar este número" submitClass="btn text-sm">
                        <input type="hidden" name="phoneNumberId" value={n.id} /><input type="hidden" name="wabaId" value={n.wabaId} /><input type="hidden" name="display" value={n.display} />
                      </ActionForm>
                    )}
                  </li>))}
                </ul>
              ) : !discovery?.error && <p className="text-sm text-forest-500">O token não mostrou nenhum número. Informe o ID da conta do WhatsApp (aparece em WhatsApp › Configuração da API, no app da Meta).</p>}
              <form className="flex flex-wrap items-end gap-2" method="get">
                <label className="label min-w-[16rem] flex-1">ID da conta do WhatsApp Business (só se o número não apareceu)
                  <input name="waba" inputMode="numeric" defaultValue={sp.waba ?? ''} className="input mt-1" placeholder="Ex.: 102290129340398" /></label>
                <button className="btn-secondary">Buscar números</button>
              </form>
            </div>
          )}
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <Link href="/admin/integracoes" className="inline-flex items-center gap-1 text-sm font-medium text-forest-500 hover:text-forest-900">← Integrações</Link>
      <header className="flex flex-wrap items-center gap-4">
        <IntegrationMark k={key} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><h1 className="page-title">{item.name}</h1><StatePill state={item.state} /></div>
          <p className="mt-1 max-w-2xl text-sm text-forest-500">{g.summary}</p>
        </div>
      </header>
      {item.state === 'error' && <p role="alert" className="card border-red-100 bg-red-50 text-sm text-red-700">{item.detail}</p>}
      {whatsapp}
      {key === 'ai' && (
        <section className="card flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="font-semibold text-forest-900">Testar e ligar a IA</h2><p className="text-sm text-forest-500">O teste e o liga/desliga ficam na tela da IA.</p></div>
          <Link href="/admin/ia" className="btn">Abrir a tela da IA</Link>
        </section>
      )}
      {key === 'invoices' && (
        <section className="card flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="font-semibold text-forest-900">Registrar notas</h2><p className="text-sm text-forest-500">Lance o número, a chave e o PDF de cada nota, ligados ao pedido.</p></div>
          <Link href="/financeiro/notas" className="btn">Abrir Notas fiscais</Link>
        </section>
      )}
      {key === 'routine' && (
        <section className="card flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="font-semibold text-forest-900">Acompanhar</h2><p className="text-sm text-forest-500">Veja se há eventos parados ou com erro.</p></div>
          <Link href="/admin/monitoramento" className="btn-secondary">Abrir Monitoramento</Link>
        </section>
      )}
      <SetupGuide guide={g} page connected={item.state === 'connected'} />
    </div>
  );
}
