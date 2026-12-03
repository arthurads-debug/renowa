import { listAdAccounts, listAdLogins, listCampaigns, listPlatformCampaigns, type AdProvider } from '@nutra/domain';
import { formatBRL, formatDateTime } from '@nutra/shared';
import { adsMissing } from '@/lib/ads';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Tone } from '@/components/ui/status-badge';
import { MarketingNav } from '../nav';
import { adoptPlatformAction, linkPlatformAction, refreshLoginAction, removeLoginAction, syncAccountAction, toggleAccountAction } from './actions';

export const metadata = { title: 'Conexões de anúncios' };
export const dynamic = 'force-dynamic';

const NAME: Record<AdProvider, string> = { meta: 'Meta Ads (Facebook e Instagram)', google: 'Google Ads' };
const BUTTON: Record<AdProvider, string> = { meta: 'Conectar Facebook', google: 'Conectar Google' };

export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const ctx = await requirePermission('marketing.read');
  const sp = await searchParams;
  const org = ctx.org.organizationId;
  const canManage = ctx.permissions.has('marketing.manage');
  const [logins, accounts, platform, campaigns] = await asCurrentUser(async (tx) => Promise.all([
    listAdLogins(tx, org), listAdAccounts(tx, org), listPlatformCampaigns(tx, org, 30), listCampaigns(tx, org),
  ]));
  const soon = (d: Date | null) => d && d.getTime() - Date.now() < 10 * 864e5;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Marketing" title="Conexões"
        description="Conecte o Facebook e o Google de quem administra os anúncios, escolha as contas e ligue cada campanha da plataforma a uma campanha do Nutra. O investimento de cada dia passa a chegar sozinho (todo dia às 6h e quando você clica em Importar agora)." />
      <MarketingNav current="/trafego/conexoes" permissions={ctx.permissions} />

      {sp.ok && <p role="status" className="card border-leaf-200 bg-leaf-50 text-sm text-leaf-700">{sp.ok}</p>}
      {sp.erro && <p role="alert" className="card border-red-200 bg-red-50 text-sm text-red-700">{sp.erro}</p>}

      <section className="grid gap-4 md:grid-cols-2">
        {(['meta', 'google'] as const).map((p) => {
          const miss = adsMissing(p);
          const mine = logins.filter((l) => l.provider === p);
          return (
            <div key={p} id={p} className="card scroll-mt-24 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-forest-900">{NAME[p]}</h2>
                {miss.length ? <Tone tone="warn">Aguardando credenciais</Tone> : mine.length ? <Tone tone="ok">{mine.length} login(s)</Tone> : <Tone tone="muted">Não conectado</Tone>}
              </div>
              {miss.length > 0 && <p className="text-xs text-forest-500">Falta configurar no servidor: {miss.join(', ')}.</p>}
              {ctx.org.isDemo && <p className="text-xs text-forest-500">A organização de demonstração não se conecta a contas reais.</p>}
              <ul className="space-y-2">{mine.map((l) => (
                <li key={l.id} className="rounded-lg bg-forest-50 p-3 text-sm">
                  <p className="font-semibold text-forest-900">{l.label}</p>
                  <p className="text-xs text-forest-500">{l.accounts} conta(s) · conectado em {formatDateTime(l.connectedAt)}{l.connectedByName ? ` por ${l.connectedByName}` : ''}
                    {l.expiresAt && <> · {soon(l.expiresAt) ? <strong className="text-red-600">expira em {formatDateTime(l.expiresAt)} — conecte de novo</strong> : `vale até ${formatDateTime(l.expiresAt)}`}</>}</p>
                  {canManage && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <ActionForm action={refreshLoginAction} submit="Atualizar lista de contas" submitClass="btn-secondary text-xs"><input type="hidden" name="loginId" value={l.id} /></ActionForm>
                      <ActionForm action={removeLoginAction} submit="Desconectar" submitClass="btn-secondary text-xs text-red-600"
                        confirm="Desconectar este login? O histórico já importado fica; as contas param de sincronizar."><input type="hidden" name="loginId" value={l.id} /></ActionForm>
                    </div>
                  )}
                </li>))}
              </ul>
              {canManage && !miss.length && !ctx.org.isDemo && (
                // Link comum (GET): a rota confere sessão e permissão e leva ao login da plataforma
                <a href={`/nutra/api/oauth/${p}`} className="btn inline-flex">{mine.length ? `${BUTTON[p]} (outro login)` : BUTTON[p]}</a>
              )}
            </div>
          );
        })}
      </section>

      <section className="card">
        <h2 className="font-bold text-forest-900">Contas de anúncio</h2>
        <p className="mt-1 text-sm text-forest-500">Só as contas marcadas como “importar” entram no investimento. Contas em outra moeda que não o real não são somadas.</p>
        {accounts.length === 0 ? <p className="mt-4 text-sm text-forest-400">Nenhuma conta ainda. Conecte um login acima.</p> : (
          <div className="mt-4 overflow-x-auto"><table className="table">
            <thead><tr><th>Conta</th><th>Situação</th><th>Última importação</th>{canManage && <th />}</tr></thead>
            <tbody>{accounts.map((a) => (
              <tr key={a.id} className={a.available ? '' : 'opacity-60'}>
                <td><p className="font-semibold">{a.name}</p><p className="text-xs text-forest-400">{a.provider === 'meta' ? 'Meta' : 'Google'} · {a.externalId}{a.currency ? ` · ${a.currency}` : ''}{a.managerId ? ` · via gerente ${a.managerId}` : ''}</p></td>
                <td>{a.enabled ? <Tone tone="ok">Importando</Tone> : <Tone tone="muted">Não importa</Tone>}
                  {!a.available && <div className="text-xs text-forest-500">Sem login com acesso</div>}
                  {a.status && <div className="text-xs text-forest-400">{a.status}</div>}</td>
                <td className="text-xs">{a.lastSyncedAt ? formatDateTime(a.lastSyncedAt) : 'Nunca'}{a.lastError && <div className="text-red-600">{a.lastError}</div>}</td>
                {canManage && <td><div className="flex flex-wrap justify-end gap-2">
                  <ActionForm action={toggleAccountAction} submit={a.enabled ? 'Parar de importar' : 'Importar esta conta'} submitClass="btn-secondary text-xs" inline>
                    <input type="hidden" name="accountId" value={a.id} /><input type="hidden" name="enabled" value={a.enabled ? 'false' : 'true'} /></ActionForm>
                  {a.enabled && a.available && <ActionForm action={syncAccountAction} submit="Importar agora" submitClass="btn text-xs">
                    <input type="hidden" name="accountId" value={a.id} /></ActionForm>}
                </div></td>}
              </tr>))}
            </tbody>
          </table></div>
        )}
      </section>

      <section className="card">
        <h2 className="font-bold text-forest-900">Campanhas das plataformas</h2>
        <p className="mt-1 text-sm text-forest-500">Ligue cada campanha da Meta/Google a uma campanha do Nutra (várias podem ir para a mesma). Enquanto não estiver ligada, o gasto dela não entra no ROAS. No relatório, o valor importado substitui o lançado à mão no mesmo dia e campanha.</p>
        {platform.length === 0 ? <EmptyState title="Nada importado ainda" text="Depois da primeira importação as campanhas aparecem aqui." /> : (
          <div className="mt-4 overflow-x-auto"><table className="table">
            <thead><tr><th>Campanha na plataforma</th><th className="text-right">Gasto 30 dias</th><th>Campanha no Nutra</th></tr></thead>
            <tbody>{platform.map((pc) => (
              <tr key={pc.id}>
                <td><p className="font-semibold">{pc.name}</p><p className="text-xs text-forest-400">{pc.accountName} · {pc.externalId}{pc.lastDay ? ` · último dia ${pc.lastDay.split('-').reverse().join('/')}` : ''}</p></td>
                <td className="text-right tabular-nums">{formatBRL(pc.spendCents)}</td>
                <td>{canManage ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <ActionForm action={linkPlatformAction} submit="Salvar" submitClass="btn-secondary text-xs" className="flex flex-wrap items-center gap-2" inline>
                      <input type="hidden" name="platformCampaignId" value={pc.id} />
                      <select name="campaignId" defaultValue={pc.campaignId ?? ''} className="input py-1 text-sm">
                        <option value="">— não ligada —</option>
                        {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </ActionForm>
                    {!pc.campaignId && <ActionForm action={adoptPlatformAction} submit="Criar com este nome" submitClass="btn-secondary text-xs" inline>
                      <input type="hidden" name="platformCampaignId" value={pc.id} /></ActionForm>}
                  </div>
                ) : (pc.campaignName ?? <span className="text-forest-400">não ligada</span>)}</td>
              </tr>))}
            </tbody>
          </table></div>
        )}
      </section>
    </div>
  );
}
