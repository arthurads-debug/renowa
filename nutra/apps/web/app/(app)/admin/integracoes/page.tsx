import { headers } from 'next/headers';
import { PROVIDERS, STATUS_LABEL, adAppStatus, amPlatformAdmin, listIntegrations, whatsappConnection } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { adsReady } from '@/lib/ads';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { publicOrigin } from '@/lib/env';
import { guides, type GuideKey } from '@/lib/setup';
import { discoverNumbers } from '@/lib/whatsapp';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { SetupGuide } from '@/components/ui/setup-guide';
import { connectWhatsappAction, disconnectWhatsappAction } from './actions';

export const metadata = { title: 'Integrações' };
export const dynamic = 'force-dynamic';

const STYLE = { awaiting_credentials: 'bg-amber-100 text-amber-800', connected: 'bg-lime-200 text-forest-800', error: 'bg-red-100 text-red-700', disabled: 'bg-forest-50 text-forest-500' } as const;
const GUIDE_OF: Record<string, GuideKey> = { whatsapp_cloud: 'whatsapp', meta_ads: 'meta', google_ads: 'google', paylog: 'paylog', ai: 'ai', invoice_provider: 'invoices' };

export default async function Page({ searchParams }: { searchParams: Promise<{ waba?: string }> }) {
  const ctx = await requirePermission('integrations.read');
  const sp = await searchParams;
  const org = ctx.org.organizationId;
  const canManage = ctx.permissions.has('integrations.manage');
  const [rows, wa] = await asCurrentUser((tx) => Promise.all([listIntegrations(tx, org), whatsappConnection(tx, org)]));
  const [appList, platformAdmin] = await asCurrentUser(async (tx) => [await adAppStatus(tx), await amPlatformAdmin(tx)] as const);
  const adApps = adsReady(appList);
  const g = guides(publicOrigin(await headers()), { showSecrets: canManage, org, platformAdmin, adApps: { meta: adApps.meta !== null, google: adApps.google !== null } });
  const status = new Map(rows.map((r) => [r.provider, r.status]));
  const hint = sp.waba && /^[0-9]{5,30}$/.test(sp.waba) ? sp.waba : wa.wabaId;
  const discovery = canManage && g.whatsapp.ready && !ctx.org.isDemo ? await discoverNumbers(hint) : null;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Administração" title="Integrações"
        description="Cada integração tem o passo a passo abaixo. Uma integração só aparece como Conectada depois de um teste real feito pelo servidor." />

      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Integração</th><th>Situação</th><th>Último teste</th><th></th></tr></thead>
          <tbody>{rows.filter((r) => PROVIDERS[r.provider]).map((r) => (
            <tr key={r.provider}>
              <td>{PROVIDERS[r.provider]?.label ?? r.provider}</td>
              <td><span className={`badge ${STYLE[r.status]}`}>{STATUS_LABEL[r.status]}</span>{r.last_error && <div className="text-xs text-red-600">{r.last_error}</div>}</td>
              <td className="text-xs">{r.last_tested_at ? formatDateTime(r.last_tested_at) : 'Nunca'}</td>
              <td className="text-right">{GUIDE_OF[r.provider] && <a href={`#guia-${GUIDE_OF[r.provider]}`} className="text-sm font-semibold text-brand-700 hover:underline">Como configurar</a>}</td>
            </tr>))}
          </tbody>
        </table>
      </div>

      <section id="whatsapp" className="card scroll-mt-24 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-forest-900">Número do WhatsApp da empresa</h2>
            <p className="text-sm text-forest-500">{wa.phoneNumberId ? <>Ligado a <b>{wa.display || wa.phoneNumberId}</b>{wa.lastTestedAt && <> · conectado em {formatDateTime(wa.lastTestedAt)}</>}</> : 'Nenhum número ligado a esta organização.'}</p>
            {wa.lastError && <p className="text-sm text-red-600">{wa.lastError}</p>}
          </div>
          {canManage && wa.phoneNumberId && <ActionForm action={disconnectWhatsappAction} submit="Desconectar" submitClass="btn-secondary text-red-600" confirm="Desconectar o número? Mensagens novas deixam de entrar no Nutra." />}
        </div>
        {ctx.org.isDemo ? <p className="text-sm text-forest-500">A organização de demonstração não se conecta a números reais.</p>
          : !g.whatsapp.ready ? <p className="text-sm text-forest-500">Siga o guia do WhatsApp mais abaixo. Assim que o token estiver no servidor, os números da empresa aparecem aqui para escolher.</p>
          : !canManage ? <p className="text-sm text-forest-500">Só quem administra integrações escolhe o número.</p>
          : (
            <div className="space-y-3">
              {discovery?.error && <p role="alert" className="text-sm text-red-600">{discovery.error}</p>}
              {discovery && discovery.numbers.length > 0 ? (
                <ul className="divide-y divide-forest-50 rounded-xl border border-forest-100">{discovery.numbers.map((n) => (
                  <li key={n.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                    <span><span className="block font-semibold text-forest-900">{n.display}</span>
                      <span className="block text-xs text-forest-400">{n.name ?? 'Sem nome verificado'}{n.quality ? ` · qualidade ${n.quality}` : ''}</span></span>
                    {wa.phoneNumberId === n.id ? <span className="text-sm font-semibold text-leaf-600">Em uso</span> : (
                      <ActionForm action={connectWhatsappAction} submit="Usar este número" submitClass="btn text-sm">
                        <input type="hidden" name="phoneNumberId" value={n.id} /><input type="hidden" name="wabaId" value={n.wabaId} /><input type="hidden" name="display" value={n.display} />
                      </ActionForm>
                    )}
                  </li>))}
                </ul>
              ) : !discovery?.error && <p className="text-sm text-forest-500">O token não mostrou nenhum número. Informe o ID da conta do WhatsApp (aparece em WhatsApp › Configuração da API, no app da Meta).</p>}
              <form className="flex flex-wrap items-end gap-2" method="get">
                <label className="label">ID da conta do WhatsApp Business (só se o número não apareceu)
                  <input name="waba" inputMode="numeric" defaultValue={sp.waba ?? ''} className="input mt-1" placeholder="Ex.: 102290129340398" /></label>
                <button className="btn-secondary">Buscar números</button>
              </form>
            </div>
          )}
      </section>

      <div className="space-y-3">
        <h2 className="text-lg font-bold text-forest-900">Como configurar</h2>
        {(['whatsapp', 'meta', 'google', 'paylog', 'ai', 'invoices', 'routine'] as const).map((k) => (
          <SetupGuide key={k} guide={g[k]} open={!g[k].ready && k === 'whatsapp'}
            connected={k === 'routine' || k === 'invoices' ? undefined : status.get(({ whatsapp: 'whatsapp_cloud', meta: 'meta_ads', google: 'google_ads', paylog: 'paylog', ai: 'ai' } as const)[k]) === 'connected'} />
        ))}
      </div>
    </div>
  );
}
