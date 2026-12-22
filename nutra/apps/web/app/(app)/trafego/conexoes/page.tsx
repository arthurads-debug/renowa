import Link from 'next/link';
import { headers } from 'next/headers';
import { adAppStatus, amPlatformAdmin, listAdAccounts, listAdLogins, listCampaigns, listPlatformCampaigns, metaDatasetStatus, type AdAccount, type AdAppStatus, type AdProvider, type PlatformCampaign } from '@nutra/domain';
import { adStatusLabel, formatBRL, formatDateTime } from '@nutra/shared';
import { adsReady } from '@/lib/ads';
import { publicOrigin } from '@/lib/env';
import { guides } from '@/lib/setup';
import { SetupGuide } from '@/components/ui/setup-guide';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Tone } from '@/components/ui/status-badge';
import { MarketingNav } from '../nav';
import { switchOrg } from '../../actions';
import { SalesToFacebook } from './sales';
import { activateAppAction, chooseAccountsAction, chooseCampaignsAction, linkPlatformAction, refreshLoginAction, removeAppAction, removeLoginAction, syncAllAction } from './actions';

export const metadata = { title: 'Conexões de anúncios' };
export const dynamic = 'force-dynamic';

const NAME: Record<AdProvider, string> = { meta: 'Facebook e Instagram (Meta Ads)', google: 'Google Ads' };
const BUTTON: Record<AdProvider, string> = { meta: 'Conectar com o Facebook', google: 'Conectar com o Google' };
const COLOR: Record<AdProvider, string> = { meta: 'bg-[#1877F2] hover:bg-[#166fe0] text-white', google: 'bg-white text-forest-900 ring-1 ring-forest-200 hover:bg-forest-50' };

/** Formulário "Ativar" (só administrador da plataforma): ID do app + chave secreta; o servidor testa antes de gravar. */
function AppForm({ provider, again }: { provider: AdProvider; again?: boolean }) {
  const meta = provider === 'meta';
  return (
    <ActionForm action={activateAppAction} submit={again ? 'Testar e trocar' : meta ? 'Testar e ativar o Facebook' : 'Testar e ativar o Google'} className="space-y-3 rounded-xl border border-forest-100 bg-forest-50/50 p-3">
      <input type="hidden" name="provider" value={provider} />
      <label className="block text-sm">
        <span className="font-semibold text-forest-800">{meta ? 'ID do app' : 'ID do cliente OAuth'}</span>
        <input name="appId" required autoComplete="off" spellCheck={false} inputMode={meta ? 'numeric' : 'text'} className="input mt-1 w-full"
          placeholder={meta ? 'Ex.: 1234567890123456' : 'Ex.: 1234-abc.apps.googleusercontent.com'} />
        <span className="mt-1 block text-xs text-forest-500">{meta ? 'No painel do app: Configurações do app › Básico › "ID do app".' : 'Google Cloud › Credenciais › seu ID do cliente OAuth.'}</span>
      </label>
      <label className="block text-sm">
        <span className="font-semibold text-forest-800">{meta ? 'Chave secreta do app' : 'Chave secreta do cliente'}</span>
        <input name="secret" type="password" required autoComplete="new-password" spellCheck={false} className="input mt-1 w-full" />
        <span className="mt-1 block text-xs text-forest-500">{meta ? 'Mesma tela, "Chave secreta do app" › Mostrar. Fica guardada cifrada no cofre do banco; ninguém vê depois.' : 'Fica guardada cifrada no cofre do banco; ninguém vê depois.'}</span>
      </label>
      {!meta && (
        <label className="block text-sm">
          <span className="font-semibold text-forest-800">Token de desenvolvedor (opcional)</span>
          <input name="developerToken" autoComplete="off" spellCheck={false} className="input mt-1 w-full" />
          <span className="mt-1 block text-xs text-forest-500">Google Ads › Administrador › Centro de API.</span>
        </label>
      )}
    </ActionForm>
  );
}

function ChooseAccounts({ loginId, label, provider, accounts }: { loginId: string; label: string; provider: AdProvider; accounts: AdAccount[] }) {
  const anyEnabled = accounts.some((a) => a.enabled);
  return (
    <section className="card space-y-4 ring-2 ring-brand-200">
      <div>
        <p className="page-eyebrow">{NAME[provider]} · {label}</p>
        <h2 className="mt-1 text-lg font-bold text-forest-900">Quais contas de anúncio devem aparecer no relatório?</h2>
        <p className="text-sm text-forest-500">Marque e clique em Salvar. O Nutra importa o investimento na hora e depois todo dia, sozinho.</p>
      </div>
      {accounts.length === 0 ? <p className="text-sm text-forest-500">Esse login não enxerga nenhuma conta de anúncio. Entre com a conta que administra os anúncios.</p> : (
        <ActionForm action={chooseAccountsAction} submit="Salvar e importar" className="space-y-3">
          <input type="hidden" name="loginId" value={loginId} />
          <ul className="divide-y divide-forest-50 rounded-xl border border-forest-100">{accounts.map((a) => {
            const fx = a.currency !== null && a.currency !== 'BRL';
            return (
              <li key={a.id}>
                <label className={`flex cursor-pointer items-center gap-3 p-3 hover:bg-forest-50`}>
                  <input type="checkbox" name="accountIds" value={a.id} defaultChecked={anyEnabled ? a.enabled : (a.status ?? 'Ativa') === 'Ativa'} className="h-5 w-5 accent-brand-600" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-forest-900">{a.name}</span>
                    <span className="block text-xs text-forest-400">{a.externalId}{a.currency ? ` · ${a.currency}` : ''}{a.status ? ` · ${a.status}` : ''}{fx ? ' · convertida para reais pela cotação do dia + 3,5% de IOF' : ''}</span>
                  </span>
                </label>
              </li>);
          })}</ul>
        </ActionForm>
      )}
      <Link href="/trafego/conexoes" className="text-sm font-semibold text-forest-500 hover:text-forest-800">Cancelar</Link>
    </section>
  );
}

/** Quais campanhas da conta entram nos relatórios (as outras ficam guardadas, sem contar). */
function ChooseCampaigns({ account, campaigns }: { account: AdAccount; campaigns: PlatformCampaign[] }) {
  const chosen = account.campaignScope === 'chosen';
  return (
    <ActionForm action={chooseCampaignsAction} submit="Salvar campanhas" className="group mt-3 space-y-3">
      <input type="hidden" name="accountId" value={account.id} />
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">O que conta nos relatórios</legend>
        {([['all', 'Todas as campanhas', 'As novas também entram sozinhas.'], ['chosen', 'Só as que eu marcar', 'As novas só entram se você marcar.']] as const).map(([v, t, d]) => (
          <label key={v} className="flex cursor-pointer items-start gap-3 rounded-xl border border-forest-100 p-3 text-sm hover:bg-forest-50 has-[:checked]:border-brand-300 has-[:checked]:bg-forest-50">
            <input type="radio" name="scope" value={v} defaultChecked={chosen === (v === 'chosen')} className="mt-0.5 h-4 w-4 accent-brand-600" />
            <span><span className="block font-semibold text-forest-900">{t}</span><span className="block text-xs text-forest-500">{d}</span></span>
          </label>))}
      </fieldset>
      <ul className="hidden divide-y divide-forest-50 rounded-xl border border-forest-100 group-has-[[value=chosen]:checked]:block">{campaigns.map((c) => (
        <li key={c.id}>
          <label className="flex cursor-pointer items-center gap-3 p-3 text-sm hover:bg-forest-50">
            <input type="checkbox" name="campaignIds" value={c.id} defaultChecked={chosen && c.counted} className="h-5 w-5 shrink-0 accent-brand-600" />
            <span className="min-w-0 flex-1">
              <span className="block break-words font-semibold text-forest-900">{c.name}</span>
              <span className="block text-xs text-forest-500">{adStatusLabel(c.status)} · {formatBRL(c.spendCents)} em 30 dias</span>
            </span>
          </label>
        </li>))}
      </ul>
    </ActionForm>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string; escolher?: string }> }) {
  const ctx = await requirePermission('marketing.read');
  const realOrg = ctx.memberships.find((m) => !m.isDemo);
  const sp = await searchParams;
  const org = ctx.org.organizationId;
  const canManage = ctx.permissions.has('marketing.manage');
  const [logins, accounts, platform, campaigns, apps, platformAdmin, dataset] = await asCurrentUser(async (tx) => Promise.all([
    listAdLogins(tx, org), listAdAccounts(tx, org), listPlatformCampaigns(tx, org, 30), listCampaigns(tx, org), adAppStatus(tx), amPlatformAdmin(tx), metaDatasetStatus(tx, org),
  ]));
  const readyBy = adsReady(apps);
  const appOf = (p: AdProvider): AdAppStatus | undefined => apps.find((a) => a.provider === p);
  const choosing = canManage ? logins.find((l) => l.id === sp.escolher) : undefined;
  const soon = (d: Date | null) => d && d.getTime() - Date.now() < 10 * 864e5;
  const active = accounts.filter((a) => a.enabled && a.available);
  const linkable = platform.filter((c) => c.counted);
  const g = guides(publicOrigin(await headers()), { platformAdmin, adApps: { meta: readyBy.meta !== null, google: readyBy.google !== null } });
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Marketing" title="Conexões"
        description="Clique em conectar, entre com o Facebook ou o Google de quem cuida dos anúncios e marque as contas. O resto o Nutra faz: importa o investimento todo dia e junta com as vendas para mostrar o ROAS." />
      <MarketingNav current="/trafego/conexoes" permissions={ctx.permissions} />

      {sp.ok && <p role="status" className="card border-leaf-200 bg-leaf-50 text-sm text-leaf-700">{sp.ok}</p>}
      {sp.erro && <p role="alert" className="card border-red-200 bg-red-50 text-sm text-red-700">{sp.erro}</p>}

      {choosing && <ChooseAccounts loginId={choosing.id} label={choosing.label} provider={choosing.provider} accounts={accounts.filter((a) => a.loginId === choosing.id && a.available)} />}

      <section className="grid gap-4 md:grid-cols-2">
        {(['meta', 'google'] as const).map((p) => {
          const ready = readyBy[p] !== null;
          const app = appOf(p);
          const mine = logins.filter((l) => l.provider === p);
          return (
            <div key={p} id={p} className="card scroll-mt-24 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-forest-900">{NAME[p]}</h2>
                {mine.length ? <Tone tone="ok">Conectado</Tone> : ready ? <Tone tone="muted">Não conectado</Tone> : <Tone tone="warn">{platformAdmin ? 'Falta ativar o app' : 'Em liberação'}</Tone>}
              </div>
              {!ready && (platformAdmin ? (
                <div className="space-y-2">
                  <p className="text-sm text-forest-600"><strong>Só você vê isto (administrador da plataforma).</strong> Ative o app {p === 'meta' ? 'da Meta' : 'do Google'} da Renowa uma vez: cole o ID e a chave secreta. O Nutra testa na hora, e o botão de conectar passa a aparecer para todas as empresas. Ainda não tem o app? <a href={`#guia-${p}`} className="font-semibold text-brand-700 hover:underline">Veja como criar ↓</a></p>
                  <AppForm provider={p} />
                </div>
              ) : <p className="text-sm text-forest-500">A Renowa está liberando a conexão com o {p === 'meta' ? 'Facebook' : 'Google'}. Quando estiver pronta, o botão de conectar aparece aqui. Não precisa criar nada.</p>)}
              {app && platformAdmin && (
                <div className="text-xs text-forest-500">
                  <p>App da plataforma: <strong className="text-forest-800">{app.appName ?? (p === 'meta' ? 'Meta' : 'Google')}</strong> · ID {app.appId.length > 24 ? `${app.appId.slice(0, 12)}…` : app.appId} · {formatDateTime(app.updatedAt)} · vale para todas as empresas</p>
                  <details className="mt-1">
                    <summary className="cursor-pointer font-semibold text-forest-600 hover:text-forest-900">Trocar ou remover o app</summary>
                    <div className="mt-2 space-y-2">
                      <AppForm provider={p} again />
                      <ActionForm action={removeAppAction} submit="Remover o app" submitClass="btn-secondary text-xs text-red-600"
                        confirm="Remover o app da plataforma? As contas e o histórico continuam, mas o botão de conectar some para todas as empresas até ativar de novo."><input type="hidden" name="provider" value={p} /></ActionForm>
                    </div>
                  </details>
                </div>
              )}
              {ctx.org.isDemo && (
                <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                  <p>Você está na <b>organização de demonstração</b>, que não se conecta a contas reais.{realOrg ? <> A conta da Meta se conecta na <b>{realOrg.organizationName}</b>.</> : ''}</p>
                  {realOrg && (
                    <form action={switchOrg} className="mt-2">
                      <input type="hidden" name="organizationId" value={realOrg.organizationId} />
                      <input type="hidden" name="next" value="/trafego/conexoes" />
                      <button className="btn text-sm">Ir para {realOrg.organizationName}</button>
                    </form>
                  )}
                </div>
              )}
              <ul className="space-y-2">{mine.map((l) => (
                <li key={l.id} className="rounded-lg bg-forest-50 p-3 text-sm">
                  <p className="font-semibold text-forest-900">{l.label}</p>
                  <p className="text-xs text-forest-500">{accounts.filter((a) => a.loginId === l.id && a.enabled).length} de {l.accounts} conta(s) no relatório{l.connectedByName ? ` · conectado por ${l.connectedByName}` : ''}
                    {l.expiresAt && soon(l.expiresAt) && <> · <strong className="text-red-600">o acesso vence em {formatDateTime(l.expiresAt)}: clique em Conectar de novo</strong></>}</p>
                  {canManage && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <ActionForm action={refreshLoginAction} submit="Escolher contas" submitClass="btn-secondary text-xs"><input type="hidden" name="loginId" value={l.id} /></ActionForm>
                      <ActionForm action={removeLoginAction} submit="Desconectar" submitClass="btn-secondary text-xs text-red-600"
                        confirm="Desconectar? O que já foi importado continua no relatório, mas nada novo chega."><input type="hidden" name="loginId" value={l.id} /></ActionForm>
                    </div>
                  )}
                </li>))}
              </ul>
              {canManage && ready && !ctx.org.isDemo && (
                // Link comum: a rota confere sessão e permissão e leva ao login da plataforma
                <a href={`/nutra/api/oauth/${p}`} className={`inline-flex items-center justify-center rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition ${COLOR[p]}`}>
                  {mine.length ? (p === 'meta' ? 'Adicionar outro perfil do Facebook' : `${BUTTON[p]} (outra conta)`) : BUTTON[p]}</a>
              )}
              {canManage && ready && !ctx.org.isDemo && mine.length > 0 && (
                <p className="text-xs text-forest-400">{p === 'meta'
                  ? 'Cada perfil traz as contas de anúncio que ele enxerga; todas as marcadas somam no mesmo relatório. A Meta usa o perfil aberto no navegador: para outro perfil, troque de perfil no facebook.com antes de clicar. Se o mesmo perfil entrar de novo, só renova o acesso.'
                  : 'Cada conta Google traz as contas de anúncio que ela enxerga; todas as marcadas somam no mesmo relatório.'}</p>
              )}
            </div>
          );
        })}
      </section>

      {platformAdmin && (['meta', 'google'] as const).filter((p) => readyBy[p] === null).map((p) => <SetupGuide key={p} guide={g[p]} open />)}

      {canManage && !ctx.org.isDemo && <SalesToFacebook d={dataset} />}

      {active.length > 0 && (
        <section id="campanhas" className="card scroll-mt-24 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-forest-900">Contas no relatório</h2>
              <p className="text-sm text-forest-500">Atualizadas sozinhas a cada minuto. Para buscar agora, clique em Atualizar.</p>
            </div>
            {canManage && <ActionForm action={syncAllAction} submit="Atualizar agora" submitClass="btn text-sm" />}
          </div>
          <ul className="divide-y divide-forest-50">{active.map((a) => {
            const mine = platform.filter((c) => c.adAccountId === a.id);
            const on = mine.filter((c) => c.counted);
            return (
            <li key={a.id} className="py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
              <span><span className="font-semibold text-forest-900">{a.name}</span> <span className="text-xs text-forest-400">{a.provider === 'meta' ? 'Meta' : 'Google'}</span></span>
              <span className="text-xs">{a.lastError ? <span className="text-red-600">{a.lastError}</span> : a.lastSyncedAt ? `atualizada em ${formatDateTime(a.lastSyncedAt)}` : 'aguardando a primeira importação'}</span>
              </div>
              {mine.length > 0 && (
                <p className="mt-1 text-forest-600">{a.campaignScope === 'all' ? `Contando todas as ${mine.length} campanhas.`
                  : <>Contando só: <strong className="text-forest-900">{on.map((c) => c.name).join(', ') || 'nenhuma campanha'}</strong></>}{' '}
                  <Link href="/trafego/campanhas#vendedoras" className="font-semibold text-brand-700 hover:underline">Atribuir a uma vendedora</Link></p>)}
              {canManage && mine.length > 0 && (
                <details className="mt-2">
                  <summary className="cursor-pointer font-semibold text-brand-700 hover:underline">Escolher campanhas</summary>
                  <ChooseCampaigns key={`${a.campaignScope}:${on.map((c) => c.id).join()}`} account={a} campaigns={mine} />
                </details>)}
            </li>);
          })}
          </ul>
        </section>
      )}

      {linkable.length > 0 && (
        <details className="card">
          <summary className="cursor-pointer list-none font-semibold text-forest-900">Campanhas importadas ({linkable.length}) <span className="text-sm font-normal text-forest-500">— ajuste opcional</span></summary>
          <p className="mt-2 text-sm text-forest-500">Cada campanha da Meta/Google entra automaticamente numa campanha do Nutra com o mesmo nome. Se quiser juntar várias numa só, troque aqui.</p>
          <div className="mt-4 overflow-x-auto"><table className="table">
            <thead><tr><th>Campanha na plataforma</th><th className="text-right">Gasto 30 dias</th><th>Campanha no Nutra</th></tr></thead>
            <tbody>{linkable.map((pc) => (
              <tr key={pc.id}>
                <td><p className="font-semibold">{pc.name}</p><p className="text-xs text-forest-400">{pc.accountName}</p></td>
                <td className="text-right tabular-nums">{formatBRL(pc.spendCents)}</td>
                <td>{canManage ? (
                  <ActionForm action={linkPlatformAction} submit="Salvar" submitClass="btn-secondary text-xs" className="flex flex-wrap items-center gap-2" inline>
                    <input type="hidden" name="platformCampaignId" value={pc.id} />
                    <select name="campaignId" defaultValue={pc.campaignId ?? ''} className="input py-1 text-sm">
                      <option value="">— fora do relatório —</option>
                      {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </ActionForm>
                ) : (pc.campaignName ?? <span className="text-forest-400">fora do relatório</span>)}</td>
              </tr>))}
            </tbody>
          </table></div>
        </details>
      )}
    </div>
  );
}
