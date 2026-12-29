import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { afterpayStatus, conversationSettings, focusStatus, listAfterpayPeople, log123Catalog, log123Status, listMembers, platformWhatsappStatus, whatsappConnection, whatsappNumbers, ziveStatus, type WhatsappNumber } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { publicOrigin } from '@/lib/env';
import { guides } from '@/lib/setup';
import { discoverNumbers, waConfig } from '@/lib/whatsapp';
import { waWebhookSecrets } from '@/lib/wa-config';
import { WhatsappConnect } from '@/components/whatsapp-connect';
import { HUB_HREF, integrationHub, type HubKey } from '@/lib/integration-hub';
import { ActionForm } from '@/components/ui/action-form';
import { ZivePanel } from '@/components/zive-panel';
import { SetupGuide } from '@/components/ui/setup-guide';
import { IntegrationMark, StatePill } from '@/components/ui/integration-card';
import { connectWhatsappAction, connectWhatsappCoexistenceAction, connectWhatsappEmbeddedAction, connectWhatsappTokenAction, disconnectWhatsappNumberAction, resyncWhatsappNumberAction, setWhatsappNumberAssigneeAction, registerWhatsappAction, saveWhatsappConfigIdAction, disconnectAfterpayAction, disconnectFocusAction, disconnectLog123Action, mapLog123Action, refreshLog123Action, saveLog123Action, saveLog123OptionsAction, saveFocusAction, disconnectWhatsappAction, linkAfterpayPersonAction, saveAfterpayAction } from '../actions';

export const dynamic = 'force-dynamic';

const KEYS = ['whatsapp', 'zivechatz', 'paylog', 'log123', 'ai', 'invoices', 'routine'] as const;
type DetailKey = (typeof KEYS)[number];

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const names: Record<string, string> = { whatsapp: 'WhatsApp', zivechatz: 'ZiveChatz', paylog: 'AfterPay', log123: '123log', ai: 'IA', invoices: 'Notas fiscais', routine: 'Rotinas automáticas' };
  return { title: `${names[key] ?? 'Integração'} · Integrações` };
}

export default async function Page({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ waba?: string; erro?: string }> }) {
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
  const waApp = key === 'whatsapp' ? await asCurrentUser((tx) => platformWhatsappStatus(tx)).catch(() => ({ appId: null, configId: null })) : null;
  const legacyToken = key === 'whatsapp' && waConfig() !== null;
  const waVerify = key === 'whatsapp' && platformAdmin ? (await waWebhookSecrets()).verifyToken : null;
  const g = guides(publicOrigin(await headers()), { showSecrets: canManage, org, platformAdmin, wa: { ready: !!(waApp?.appId && waApp.configId) || legacyToken, verifyToken: waVerify } })[key];

  let whatsapp: React.ReactNode = null;
  if (key === 'whatsapp') {
    const wa = await asCurrentUser((tx) => whatsappConnection(tx, org));
    const hint = sp.waba && /^[0-9]{5,30}$/.test(sp.waba) ? sp.waba : wa.wabaId;
    const discovery = canManage && legacyToken && !ctx.org.isDemo ? await discoverNumbers(org, hint) : null;
    const embedded = !!(waApp?.appId && waApp.configId);
    const numbers = await asCurrentUser((tx) => whatsappNumbers(tx, org));
    const agents = canManage ? (await asCurrentUser((tx) => conversationSettings(tx, org)).catch(() => null))?.agents ?? [] : [];
    whatsapp = (<>
      <section id="numeros" className="card scroll-mt-24 space-y-4">
        <div>
          <h2 className="font-semibold text-forest-900">Números de atendimento</h2>
          <p className="mt-0.5 text-sm text-forest-500">Cada número tem a atendente responsável: as conversas novas dele vão direto para ela. Sem atendente fixa, segue a distribuição de Atendimentos.</p>
        </div>
        {numbers.length === 0 ? <p className="text-sm text-forest-500">Nenhum número ligado ainda.</p> : (
          <ul className="divide-y divide-forest-50 overflow-hidden rounded-xl border border-forest-100">
            {numbers.map((n) => <NumberRow key={n.id} n={n} agents={agents} canManage={canManage} />)}
          </ul>
        )}
        {canManage && !ctx.org.isDemo && embedded && (
          <div className="space-y-2 rounded-xl border border-forest-100 bg-gradient-to-br from-white to-leaf-50/40 p-4">
            <p className="text-sm font-semibold text-forest-800">Número que já está no app WhatsApp Business do celular</p>
            <p className="text-sm text-forest-600">O número continua no celular (a atendente pode responder pelos dois) e todas as conversas aparecem no Nutra, inclusive as enviadas pelo celular. Os contatos e até 180 dias de histórico são importados. Precisa do app WhatsApp Business atualizado (2.24.17 ou mais novo); abra o app no celular para ler o QR code da Meta.</p>
            <WhatsappConnect appId={waApp!.appId!} configId={waApp!.configId!} action={connectWhatsappCoexistenceAction} coexistence
              label={numbers.length ? 'Adicionar outro número do WhatsApp Business' : 'Conectar WhatsApp Business (manter no celular)'} />
          </div>
        )}
      </section>
      <section id="numero" className="card scroll-mt-24 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-forest-900">Número principal e outras formas de conectar</h2>
            <p className="mt-0.5 text-sm text-forest-500">{wa.phoneNumberId ? <>Ligado a <b className="text-forest-800">{wa.display || wa.phoneNumberId}</b>{wa.lastTestedAt && <> · desde {formatDateTime(wa.lastTestedAt)}</>}</> : 'Nenhum número ligado ainda.'}</p>
            {wa.lastError && <p className="mt-1 text-sm text-red-600">{wa.lastError}</p>}
          </div>
          {canManage && wa.phoneNumberId && (
            <div className="flex flex-wrap gap-2">
              <ActionForm action={registerWhatsappAction} submit="Registrar número" submitClass="btn-secondary" />
              <ActionForm action={disconnectWhatsappAction} submit="Desconectar" submitClass="btn-secondary text-red-600" confirm="Desconectar o número? Mensagens novas deixam de entrar no Nutra e o token é apagado do cofre." />
            </div>
          )}
        </div>
        {ctx.org.isDemo ? <p className="rounded-xl bg-forest-50 px-3 py-2.5 text-sm text-forest-600">A organização de demonstração não se conecta a números reais.</p>
          : !canManage ? <p className="text-sm text-forest-500">Só quem administra integrações conecta o número.</p>
          : embedded ? (
            <div className="space-y-2 rounded-xl border border-forest-100 bg-gradient-to-br from-white to-leaf-50/40 p-4">
              <p className="text-sm text-forest-600">Número novo, só no Nutra (fora de qualquer app do WhatsApp): tenha-o em mãos para receber o código por SMS ou ligação. Cada número conectado se soma aos que já estão na lista acima.</p>
              <WhatsappConnect appId={waApp!.appId!} configId={waApp!.configId!} action={connectWhatsappEmbeddedAction} label={wa.phoneNumberId ? 'Conectar outro número' : 'Conectar WhatsApp'} />
            </div>
          )
          : !legacyToken ? <p className="rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-800">{platformAdmin ? 'Falta o ID da configuração do cadastro incorporado (campo abaixo). Assim que for salvo, o botão "Conectar WhatsApp" aparece aqui.' : 'A Renowa está liberando a conexão do WhatsApp. Quando estiver pronta, o botão "Conectar WhatsApp" aparece aqui.'}</p>
          : null}
        {canManage && !ctx.org.isDemo && (
          <details className="group rounded-xl border border-forest-100 p-4" open={!embedded && !legacyToken}>
            <summary className="cursor-pointer text-sm font-semibold text-forest-800">Número do próprio Business Manager (token de usuário do sistema)</summary>
            <p className="mt-2 break-words text-sm text-forest-500">Use quando a janela da Meta disser que o portfólio não pode integrar clientes, ou quando o número é da mesma empresa dona do app. No Business Manager: Usuários do sistema › adicionar (Admin) › atribuir a conta do WhatsApp com controle total e o app RENOWA IMOB › Gerar token com <b>whatsapp_business_management</b> e <b>whatsapp_business_messaging</b>, validade &quot;Nunca&quot;. O token vai direto para o cofre e não aparece de novo.</p>
            <ActionForm action={connectWhatsappTokenAction} submit={wa.phoneNumberId ? 'Trocar pelo número do token' : 'Conectar com o token'} className="mt-3 space-y-2" reset>
              <label className="label block">Token do usuário do sistema
                <input name="token" type="password" autoComplete="off" spellCheck={false} required className="input mt-1" placeholder="EAA…" /></label>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="label block">ID da conta do WhatsApp (opcional)
                  <input name="wabaId" inputMode="numeric" className="input mt-1" placeholder="Só se o token não achar a conta" /></label>
                <label className="label block">ID do número (opcional)
                  <input name="phoneNumberId" inputMode="numeric" className="input mt-1" placeholder="Só se houver mais de um número" /></label>
              </div>
            </ActionForm>
          </details>
        )}
        {canManage && !ctx.org.isDemo && legacyToken && (
          <div className="space-y-3">
            {embedded && <p className="text-xs font-semibold uppercase tracking-wide text-forest-400">Ou escolha um número que o token do servidor já enxerga</p>}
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
        {platformAdmin && (
          <ActionForm action={saveWhatsappConfigIdAction} submit="Salvar" className="flex flex-wrap items-end gap-2 rounded-xl border border-dashed border-forest-200 p-3">
            <label className="label min-w-[16rem] flex-1">ID da configuração do cadastro incorporado (Facebook Login for Business) · só plataforma
              <input name="configId" inputMode="numeric" defaultValue={waApp?.configId ?? ''} className="input mt-1" placeholder="Ex.: 1234567890123456" /></label>
          </ActionForm>
        )}
      </section>
    </>);
  }

  let afterpay: React.ReactNode = null;
  let focus: React.ReactNode = null;
  if (key === 'invoices') {
    const st = await asCurrentUser((tx) => focusStatus(tx, org));
    const envName = st.environment === 'producao' ? 'Produção' : 'Homologação (teste)';
    focus = (
      <section className="card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-forest-900">Conexão com a Focus NFe</h2>
            <p className="mt-0.5 text-sm text-forest-500">
              {st.hasToken ? <>Ambiente: <b className="text-forest-800">{envName}</b> · </> : 'Ainda não conectada · '}
              <b className="text-forest-800">{st.authorized}</b> nota(s) autorizada(s){st.pending ? <> · {st.pending} em processamento</> : null}{st.errors ? <> · <span className="text-amber-700">{st.errors} recusada(s)</span></> : null}
            </p>
            <p className="mt-1 text-xs text-forest-400">
              {st.lastOkAt ? <>Última conversa com a Focus: {formatDateTime(st.lastOkAt)}</> : st.hasToken ? 'A conexão é testada na primeira nota emitida.' : null}
              {!st.hasSettings && <> · <Link href="/financeiro/notas#dados-fiscais" className="font-semibold text-amber-700 underline">faltam os dados fiscais</Link></>}
            </p>
            {st.lastError && <p role="alert" className="mt-1 text-sm text-red-600">{st.lastError}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/financeiro/notas" className="btn-secondary">Abrir Notas fiscais</Link>
            {canManage && st.hasToken && <ActionForm action={disconnectFocusAction} submit="Desconectar" submitClass="btn-secondary text-red-600" confirm="Desconectar a Focus NFe? O token é apagado; as notas já emitidas continuam registradas." />}
          </div>
        </div>
        {ctx.org.isDemo ? <p className="rounded-xl bg-forest-50 px-3 py-2.5 text-sm text-forest-600">A organização de demonstração não se conecta a contas reais.</p>
          : !canManage ? <p className="text-sm text-forest-500">Só quem administra integrações cola o token.</p>
          : (
            <ActionForm action={saveFocusAction} submit={st.hasToken ? 'Trocar token' : 'Salvar token'} reset className="grid gap-3 rounded-xl border border-forest-100 p-3 md:grid-cols-[14rem_1fr]">
              <label className="label">Ambiente
                <select name="environment" defaultValue={st.environment} className="input mt-1">
                  <option value="homologacao">Homologação (teste, sem valor fiscal)</option>
                  <option value="producao">Produção (nota de verdade)</option>
                </select></label>
              <label className="label">Token da Focus {st.hasToken ? <span className="ml-1 text-xs font-semibold text-leaf-700">✓ guardado (cifrado)</span> : <span className="ml-1 text-xs text-amber-700">falta</span>}
                <input name="token" type="password" autoComplete="off" spellCheck={false} required minLength={16} maxLength={200} className="input mt-1" placeholder={st.hasToken ? 'Cole um novo para trocar' : 'Cole aqui o token do ambiente escolhido'} /></label>
              <p className="text-xs text-forest-400 md:col-span-2">No painel da Focus, em Tokens, cada ambiente tem o seu token. O valor vai direto para o cofre do banco e não aparece mais.</p>
            </ActionForm>
          )}
      </section>
    );
  }
  let zive: React.ReactNode = null;
  if (key === 'zivechatz') {
    const { st, people } = await asCurrentUser(async (tx) => ({ st: await ziveStatus(tx, org), people: canManage && ctx.permissions.has('conversations.read') ? (await conversationSettings(tx, org)).agents : [] }));
    zive = <ZivePanel st={st} people={people} canManage={canManage} isDemo={ctx.org.isDemo} error={sp.erro?.slice(0, 200)} since={new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10)} />;
  }
  let log123: React.ReactNode = null;
  if (key === 'log123') {
    const { st, cat } = await asCurrentUser(async (tx) => ({ st: await log123Status(tx, org), cat: await log123Catalog(tx, org) }));
    const missing = cat.items.filter((i) => !i.offerCode && !i.byProducts).length;
    log123 = (<>
      <section className="card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-forest-900">Conexão com a 123log</h2>
            <p className="mt-0.5 text-sm text-forest-500"><b className="text-forest-800">{st.open}</b> envio(s) em andamento · {st.queued} na fila{st.errors ? <> · <span className="text-amber-700">{st.errors} com problema</span></> : null}</p>
            <p className="mt-1 text-xs text-forest-400">{st.lastOkAt ? <>Última resposta da 123log: {formatDateTime(st.lastOkAt)}</> : st.hasToken ? 'Chave salva; ainda sem resposta da 123log.' : 'Ainda não conectada.'}</p>
            {st.hasToken && <p className="mt-1 text-sm text-forest-500"><b className="text-forest-800">{st.imported}</b> pedido(s) lançados direto na 123log já estão no Nutra{st.ordersAt ? <> · lidos em {formatDateTime(st.ordersAt)}</> : ' · primeira leitura em andamento'}</p>}
            {st.importIssue && <p role="alert" className="mt-1 text-sm text-amber-700">{st.importIssue}</p>}
            {st.lastError && <p role="alert" className="mt-1 text-sm text-red-600">{st.lastError}</p>}
          </div>
          {canManage && st.hasToken && (
            <div className="flex flex-wrap gap-2">
              <ActionForm action={refreshLog123Action} submit="Atualizar agora" submitClass="btn-secondary" />
              <ActionForm action={disconnectLog123Action} submit="Desconectar" submitClass="btn-secondary text-red-600" confirm="Desconectar a 123log? A chave é apagada e o rastreio dos envios abertos para de atualizar." />
            </div>
          )}
        </div>
        {ctx.org.isDemo ? <p className="rounded-xl bg-forest-50 px-3 py-2.5 text-sm text-forest-600">A organização de demonstração não se conecta a contas reais.</p>
          : !canManage ? <p className="text-sm text-forest-500">Só quem administra integrações cola a chave.</p>
          : (
            <ActionForm action={saveLog123Action} submit={st.hasToken ? 'Trocar chave' : 'Conectar'} reset className="space-y-2 rounded-xl border border-forest-100 p-3">
              <label className="label">Chave da API {st.hasToken ? <span className="ml-1 text-xs font-semibold text-leaf-700">✓ guardada (cifrada)</span> : <span className="ml-1 text-xs text-amber-700">falta</span>}
                <input name="token" type="password" autoComplete="off" spellCheck={false} required minLength={16} maxLength={500} className="input mt-1" placeholder={st.hasToken ? 'Cole uma nova para trocar' : 'Cole aqui a API Key da 123log'} /></label>
              <p className="text-xs text-forest-400">A chave vai direto para o cofre do banco e não aparece mais.</p>
            </ActionForm>
          )}
      </section>
      {canManage && st.hasToken && (
        <section className="card">
          <h2 className="font-semibold text-forest-900">Como enviar</h2>
          <ActionForm key={`${st.autoSend}${st.afterPay}`} action={saveLog123OptionsAction} submit="Salvar" className="mt-3 space-y-3">
            <label className="flex items-start gap-3 text-sm text-forest-700"><input type="checkbox" name="autoSend" defaultChecked={st.autoSend} className="mt-0.5 h-4 w-4 accent-leaf-500" />
              <span><b className="text-forest-900">Enviar sozinho ao confirmar</b><span className="block text-forest-500">Todo pedido confirmado no Nutra daqui para a frente vai para a 123log. Desligado, só pelo botão na tela do pedido.</span></span></label>
            <label className="flex items-start gap-3 text-sm text-forest-700"><input type="checkbox" name="afterPay" defaultChecked={st.afterPay} className="mt-0.5 h-4 w-4 accent-leaf-500" />
              <span><b className="text-forest-900">Marcar como AfterPay (cliente paga depois)</b><span className="block text-forest-500">Vale para os pedidos ainda não pagos. Confirme com a 123log como isso entra na sua fatura.</span></span></label>
          </ActionForm>
        </section>
      )}
      {st.hasToken && (
        <section className="card space-y-3">
          <div>
            <h2 className="font-semibold text-forest-900">Produtos e ofertas</h2>
            <p className="text-sm text-forest-500">Diga qual oferta da 123log corresponde a cada produto ou kit do Nutra.{missing ? <> Faltam <b className="text-amber-700">{missing}</b>.</> : cat.items.length ? ' Tudo ligado.' : ''}</p>
          </div>
          {cat.offers.length === 0 && <p className="rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-800">Nenhuma oferta ativa lida da 123log. Cadastre as ofertas no painel deles e clique em &quot;Atualizar agora&quot;.</p>}
          <ul className="divide-y divide-forest-50 overflow-hidden rounded-xl border border-forest-100">{cat.items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <span className="min-w-0"><span className="block font-semibold text-forest-900">{i.name}</span><span className="block text-xs text-forest-400">{i.kind === 'kit' ? 'Kit' : 'Produto'} · {i.sku}{!i.offerCode && i.byProducts ? ' · vai pela oferta dos produtos do kit' : ''}</span></span>
              {canManage && cat.offers.length > 0 ? (
                <ActionForm key={i.offerCode ?? ''} action={mapLog123Action} submit="Ligar" submitClass="btn-secondary text-sm" className="flex flex-wrap items-center gap-2" inline>
                  <input type="hidden" name="kind" value={i.kind} /><input type="hidden" name="id" value={i.id} />
                  <select name="code" defaultValue={i.offerCode ?? ''} className="input max-w-xs py-1.5 text-sm" aria-label={`Oferta da 123log para ${i.name}`}>
                    <option value="">Não ligado</option>
                    {i.offerCode && !cat.offers.some((x) => x.code === i.offerCode) && <option value={i.offerCode}>{i.offerCode} (não está mais ativa)</option>}
                    {cat.offers.map((x) => <option key={x.code} value={x.code}>{x.name} · {x.code}{x.contents ? ` (${x.contents})` : ''}</option>)}
                  </select>
                </ActionForm>
              ) : <span className="text-sm text-forest-500">{i.offerCode ?? 'Não ligado'}</span>}
            </li>))}
          </ul>
        </section>
      )}
      {cat.stock.length > 0 && (
        <section className="card overflow-x-auto">
          <h2 className="font-semibold text-forest-900">Estoque na 123log</h2>
          <p className="mb-3 text-sm text-forest-500">Saldo físico informado por eles{st.catalogAt ? <> em {formatDateTime(st.catalogAt)}</> : null}. O produto do Nutra ligado a uma oferta passa a usar este saldo, menos o que você vendeu e ainda não foi separado lá.</p>
          <table className="table"><thead><tr><th>Produto</th><th>Código</th><th className="text-right">Saldo</th></tr></thead>
            <tbody>{cat.stock.map((x) => <tr key={x.code}><td>{x.name}</td><td className="font-mono text-xs">{x.code}</td><td className={`text-right tabular-nums ${x.quantity <= 0 ? 'font-semibold text-red-600' : ''}`}>{x.quantity}</td></tr>)}</tbody></table>
        </section>
      )}
    </>);
  }
  if (key === 'paylog') {
    const { st, people, members } = await asCurrentUser(async (tx) => ({
      st: await afterpayStatus(tx, org), people: await listAfterpayPeople(tx, org),
      members: canManage && ctx.permissions.has('permissions.read') ? (await listMembers(tx, org)).filter((m) => m.status === 'active') : [],
    }));
    const memberName = (id: string | null) => { const m = members.find((x) => x.userId === id); return m ? (m.fullName || m.email) : null; };
    const syncing = st.hasToken && !st.historyDoneAt && !st.lastError;
    afterpay = (
      <>
        <section className="card space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-forest-900">Conexão com a AfterPay</h2>
              <p className="mt-0.5 text-sm text-forest-500">
                {st.account ? <>Conta <b className="text-forest-800">{st.account}</b> · </> : null}
                <b className="text-forest-800">{st.orders}</b> pedido(s) importado(s) · {st.events24h} aviso(s) nas últimas 24 h
              </p>
              <p className="mt-1 text-xs text-forest-400">
                {st.lastWebhookAt ? <>Último aviso: {formatDateTime(st.lastWebhookAt)}</> : 'Nenhum aviso recebido ainda'}
                {st.lastSyncAt && <> · última conferência: {formatDateTime(st.lastSyncAt)}</>}
                {st.historyDoneAt ? <> · histórico importado em {formatDateTime(st.historyDoneAt)}</> : syncing ? ' · importando o histórico…' : null}
              </p>
              {st.lastError && <p role="alert" className="mt-1 text-sm text-red-600">{st.lastError}</p>}
            </div>
            {canManage && (st.hasSecret || st.hasToken) && <ActionForm action={disconnectAfterpayAction} submit="Desconectar" submitClass="btn-secondary text-red-600" confirm="Desconectar a AfterPay? O segredo e o token são apagados; os pedidos já importados continuam." />}
          </div>
          {ctx.org.isDemo ? <p className="rounded-xl bg-forest-50 px-3 py-2.5 text-sm text-forest-600">A organização de demonstração não se conecta a contas reais.</p>
            : !canManage ? <p className="text-sm text-forest-500">Só quem administra integrações cola o segredo e o token.</p>
            : (
              <div className="grid gap-4 md:grid-cols-2">
                {([['webhook_secret', 'Segredo do webhook', st.hasSecret, 'Aparece uma vez ao criar o webhook na AfterPay'], ['api_token', 'Token da API', st.hasToken, 'Gerado no painel da AfterPay']] as const).map(([kind, label, has, hint]) => (
                  <ActionForm key={kind} action={saveAfterpayAction} submit={has ? 'Trocar' : 'Salvar'} reset className="space-y-2 rounded-xl border border-forest-100 p-3">
                    <input type="hidden" name="kind" value={kind} />
                    <label className="label">{label} {has ? <span className="ml-1 text-xs font-semibold text-leaf-700">✓ guardado (cifrado)</span> : <span className="ml-1 text-xs text-amber-700">falta</span>}
                      <input name="value" type="password" autoComplete="off" spellCheck={false} required minLength={16} maxLength={500} className="input mt-1" placeholder={has ? 'Cole um novo para trocar' : 'Cole aqui'} /></label>
                    <p className="text-xs text-forest-400">{hint}. O valor vai direto para o cofre do banco e não aparece mais.</p>
                  </ActionForm>
                ))}
              </div>
            )}
          {st.recent.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-forest-700">Últimos avisos</h3>
              <ul className="mt-2 divide-y divide-forest-50 overflow-hidden rounded-xl border border-forest-100 text-sm">{st.recent.map((r, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span><b className="text-forest-800">{r.order ?? '—'}</b> <span className="text-forest-500">{r.event}</span></span>
                  <span className="text-xs text-forest-400">{r.result ?? ''} · {formatDateTime(r.at)}</span>
                </li>))}
              </ul>
            </div>
          )}
        </section>
        {people.length > 0 && (
          <section className="card space-y-3">
            <div>
              <h2 className="font-semibold text-forest-900">Quem vendeu na AfterPay</h2>
              <p className="text-sm text-forest-500">Ligue cada pessoa da AfterPay ao vendedor do Nutra: os pedidos dela (os antigos e os novos) passam a contar nas metas, no painel do vendedor e nas premiações.</p>
            </div>
            <ul className="divide-y divide-forest-50 overflow-hidden rounded-xl border border-forest-100">{people.map((p) => (
              <li key={p.code} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <span><span className="block font-semibold text-forest-900">{p.code}</span>
                  <span className="block text-xs text-forest-400">{p.role ?? 'papel não informado'} · {p.orders} pedido(s){p.userId && memberName(p.userId) ? <> · ligado a <b className="text-forest-700">{memberName(p.userId)}</b></> : null}</span></span>
                {canManage && members.length > 0 && (
                  <ActionForm action={linkAfterpayPersonAction} submit="Ligar" submitClass="btn-secondary text-sm" inline>
                    <input type="hidden" name="code" value={p.code} />
                    <select name="userId" defaultValue={p.userId ?? ''} className="input py-1.5 text-sm" aria-label={`Vendedor do Nutra para ${p.code}`}>
                      <option value="">Ninguém</option>
                      {members.map((m) => <option key={m.userId} value={m.userId}>{m.fullName || m.email}</option>)}
                    </select>
                  </ActionForm>
                )}
              </li>))}
            </ul>
          </section>
        )}
      </>
    );
  }

  return (
    <div className="space-y-6">
      <Link href="/admin/integracoes" className="inline-flex items-center gap-1 text-sm font-medium text-forest-500 hover:text-forest-900 max-lg:hidden">← Integrações</Link>
      <header className="flex flex-wrap items-start gap-4 lg:items-center">
        <IntegrationMark k={key} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><h1 className="page-title">{item.name}</h1><StatePill state={item.state} /></div>
          <p className="mt-1 max-w-2xl text-sm text-forest-500">{g.summary}</p>
        </div>
      </header>
      {item.state === 'error' && <p role="alert" className="card border-red-100 bg-red-50 text-sm text-red-700">{item.detail}</p>}
      {whatsapp}
      {afterpay}
      {log123}
      {zive}
      {key === 'ai' && (
        <section className="card flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="font-semibold text-forest-900">Testar e ligar a IA</h2><p className="text-sm text-forest-500">O teste e o liga/desliga ficam na tela da IA.</p></div>
          <Link href="/admin/ia" className="btn">Abrir a tela da IA</Link>
        </section>
      )}
      {focus}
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

const SYNC: Record<string, string> = {
  not_applicable: '', pending: 'aguardando pedido', requested: 'pedido à Meta', running: 'importando', done: 'concluído',
  declined: 'recusado no celular', failed: 'falhou',
};

function NumberRow({ n, agents, canManage }: { n: WhatsappNumber; agents: { userId: string; name: string }[]; canManage: boolean }) {
  const coex = n.mode === 'coexistence';
  const canResync = coex && canManage && !!n.syncDeadline && n.syncDeadline.getTime() > Date.now()
    && (['pending', 'failed'].includes(n.contactsSync) || ['pending', 'failed'].includes(n.historySync));
  return (
    <li className="space-y-3 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="block font-semibold text-forest-900">{n.display}</span>
          <span className="block text-xs text-forest-400">
            {coex ? 'App do celular + Nutra (coexistência)' : 'Só pelo Nutra (Cloud API)'} · {n.status === 'connected' ? 'conectado' : 'com erro'} · desde {formatDateTime(n.onboardedAt)}
          </span>
          {n.lastError && <span className="block text-sm text-red-600">{n.lastError}</span>}
        </div>
        {canManage && (
          <ActionForm action={disconnectWhatsappNumberAction} submit="Desconectar" submitClass="btn-secondary text-sm text-red-600"
            confirm={`Desconectar ${n.display}? Mensagens novas deixam de entrar no Nutra e o token do número é apagado do cofre.`}>
            <input type="hidden" name="numberId" value={n.id} />
          </ActionForm>
        )}
      </div>
      {coex && (
        <div className="space-y-1 rounded-lg bg-forest-50/60 px-3 py-2 text-sm text-forest-600">
          <p>Contatos: <b>{SYNC[n.contactsSync]}</b> · Histórico: <b>{SYNC[n.historySync]}</b>{n.historySync === 'running' && <> ({n.historyProgress}%)</>}</p>
          {n.historySync !== 'not_applicable' && n.historySync !== 'declined' && (
            <div className="h-1.5 overflow-hidden rounded-full bg-forest-100" role="progressbar" aria-valuenow={n.historySync === 'done' ? 100 : n.historyProgress} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-leaf-500 transition-all" style={{ width: `${n.historySync === 'done' ? 100 : n.historyProgress}%` }} />
            </div>
          )}
          {n.syncError && <p className="text-red-600">{n.syncError}</p>}
          {canResync && (
            <ActionForm action={resyncWhatsappNumberAction} submit="Sincronizar de novo" submitClass="btn-secondary text-sm">
              <input type="hidden" name="numberId" value={n.id} />
              <p className="text-xs text-forest-500">A Meta só aceita até {formatDateTime(n.syncDeadline!)}.</p>
            </ActionForm>
          )}
        </div>
      )}
      {canManage ? (
        <ActionForm action={setWhatsappNumberAssigneeAction} submit="Salvar" submitClass="btn-secondary text-sm" className="flex flex-wrap items-end gap-2" inline>
          <input type="hidden" name="numberId" value={n.id} />
          <label className="label min-w-[14rem] flex-1">Atendente responsável
            <select name="userId" defaultValue={n.assigneeUserId ?? ''} className="input mt-1">
              <option value="">Distribuição normal de Atendimentos</option>
              {agents.map((a) => <option key={a.userId} value={a.userId}>{a.name}</option>)}
            </select>
          </label>
        </ActionForm>
      ) : <p className="text-sm text-forest-500">Atendente responsável: <b>{n.assigneeName ?? 'distribuição normal'}</b></p>}
    </li>
  );
}
