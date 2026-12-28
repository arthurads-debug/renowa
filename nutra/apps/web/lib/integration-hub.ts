import 'server-only';
import { adAppStatus, amPlatformAdmin, listAdLogins, listIntegrations, log123Status, platformWhatsappStatus, whatsappConnection, ziveStatus, type AdLogin } from '@nutra/domain';
import { adsReady } from './ads';
import { hasEnv } from './env';
import { asCurrentUser, type AppContext } from './session';

/**
 * Central de integrações: a situação de cada conexão numa linguagem simples, calculada a partir
 * do que de fato existe (login conectado, número escolhido, teste do servidor), nunca de suposição.
 */
export type HubKey = 'meta' | 'google' | 'whatsapp' | 'zivechatz' | 'paylog' | 'log123' | 'ai' | 'invoices' | 'routine';
export type HubState = 'connected' | 'ready' | 'pending' | 'error' | 'automatic';

export interface HubItem {
  key: HubKey;
  name: string;
  description: string;
  state: HubState;
  /** Frase curta do estado ("2 contas conectadas", "Pronto para conectar"…). */
  detail: string;
  href: string;
  cta: string;
}

export const HUB_HREF: Record<HubKey, string> = {
  meta: '/trafego/conexoes#meta', google: '/trafego/conexoes#google', whatsapp: '/admin/integracoes/whatsapp',
  zivechatz: '/admin/integracoes/zivechatz', paylog: '/admin/integracoes/paylog', log123: '/admin/integracoes/log123', ai: '/admin/integracoes/ai', invoices: '/admin/integracoes/invoices', routine: '/admin/integracoes/routine',
};

export async function integrationHub(ctx: AppContext): Promise<{ items: HubItem[]; platformAdmin: boolean }> {
  const org = ctx.org.organizationId;
  const canAds = ctx.permissions.has('marketing.read');
  const { rows, wa, apps, logins, platformAdmin, waApp, l123, zive } = await asCurrentUser(async (tx) => {
    const rows = ctx.permissions.has('integrations.read') ? await listIntegrations(tx, org) : [];
    const wa = await whatsappConnection(tx, org);
    const apps = await adAppStatus(tx);
    const logins: AdLogin[] = canAds ? await listAdLogins(tx, org) : [];
    const platformAdmin = await amPlatformAdmin(tx);
    const waApp = await platformWhatsappStatus(tx).catch(() => ({ appId: null, configId: null }));
    const l123 = ctx.permissions.has('integrations.read') ? await log123Status(tx, org) : null;
    const zive = ctx.permissions.has('integrations.read') ? await ziveStatus(tx, org) : null;
    return { rows, wa, apps, logins, platformAdmin, waApp, l123, zive };
  });
  const status = new Map(rows.map((r) => [r.provider, r]));
  const ready = adsReady(apps);

  const ads = (p: 'meta' | 'google', who: string): Pick<HubItem, 'state' | 'detail' | 'cta'> => {
    const mine = logins.filter((l) => l.provider === p);
    if (mine.length) return { state: 'connected', detail: `${mine.length} login(s) conectado(s)`, cta: 'Ver contas' };
    if (ready[p]) return { state: 'ready', detail: 'Pronto: é só entrar com o ' + who, cta: `Conectar com o ${who}` };
    return platformAdmin ? { state: 'pending', detail: 'Falta ativar o app da plataforma', cta: 'Ativar' }
      : { state: 'pending', detail: 'Em liberação pela Renowa', cta: 'Ver detalhes' };
  };

  const waState = (): Pick<HubItem, 'state' | 'detail' | 'cta'> => {
    if (wa.lastError) return { state: 'error', detail: wa.lastError, cta: 'Resolver' };
    if (wa.phoneNumberId) return { state: 'connected', detail: `Número ${wa.display || wa.phoneNumberId}`, cta: 'Gerenciar' };
    if (waApp.appId && waApp.configId) return { state: 'ready', detail: 'Pronto: é só clicar em Conectar WhatsApp', cta: 'Conectar WhatsApp' };
    const tokenOk = hasEnv('WHATSAPP_ACCESS_TOKEN') && hasEnv('META_APP_ID') && hasEnv('META_APP_SECRET');
    if (tokenOk) return { state: 'ready', detail: 'Escolha o número da empresa', cta: 'Escolher número' };
    return platformAdmin ? { state: 'pending', detail: 'Falta o ID da configuração da Meta', cta: 'Configurar' } : { state: 'pending', detail: 'Em liberação pela Renowa', cta: 'Ver detalhes' };
  };

  const invoiceState = (): Pick<HubItem, 'state' | 'detail' | 'cta'> => {
    const r = status.get('invoice_provider');
    const env = r?.config?.environment === 'producao' ? 'produção' : 'homologação (teste)';
    if (r?.config?.mode === 'focus' && r.status === 'connected' && r.last_error) return { state: 'error', detail: r.last_error, cta: 'Resolver' };
    if (r?.status === 'connected') return { state: 'connected', detail: `Focus NFe em ${env}`, cta: 'Ver detalhes' };
    if (r?.config?.mode === 'focus') return { state: 'ready', detail: `Token salvo (${env}); falta a primeira nota`, cta: 'Ver detalhes' };
    return { state: 'pending', detail: 'Registro manual; emissão pela Focus a conectar', cta: 'Conectar' };
  };

  const fromRow = (provider: 'paylog' | 'ai', configured: boolean): Pick<HubItem, 'state' | 'detail' | 'cta'> => {
    const r = status.get(provider);
    if (r?.status === 'error') return { state: 'error', detail: r.last_error ?? 'Erro no último teste', cta: 'Resolver' };
    if (r?.status === 'connected') return { state: 'connected', detail: 'Testado e funcionando', cta: 'Ver detalhes' };
    return configured ? { state: 'ready', detail: provider === 'ai' ? 'Falta testar a conexão' : 'Aguardando o primeiro aviso da AfterPay', cta: 'Ver detalhes' }
      : { state: 'pending', detail: 'Falta configurar', cta: 'Configurar' };
  };

  const log123State = (): Pick<HubItem, 'state' | 'detail' | 'cta'> => {
    if (!l123?.hasToken) return { state: 'pending', detail: 'Falta a chave da API da 123log', cta: 'Conectar' };
    if (l123.lastError) return { state: 'error', detail: l123.lastError, cta: 'Resolver' };
    if (!l123.lastOkAt) return { state: 'ready', detail: 'Chave salva; aguardando a primeira resposta', cta: 'Ver detalhes' };
    return { state: 'connected', detail: l123.errors ? `${l123.errors} pedido(s) precisam de atenção` : `${l123.open} envio(s) em andamento`, cta: 'Ver detalhes' };
  };

  const ziveState = (): Pick<HubItem, 'state' | 'detail' | 'cta'> => {
    if (!zive) return { state: 'ready', detail: 'Pronto: é só entrar com o usuário da ZiveChatz', cta: 'Conectar' };
    if (zive.needsLogin || zive.lastError) return { state: 'error', detail: zive.lastError ?? 'Entre de novo na ZiveChatz', cta: 'Resolver' };
    if (!zive.connectionId) return { state: 'pending', detail: 'Falta escolher de quem são as conversas', cta: 'Escolher' };
    if (!zive.lastOkAt) return { state: 'ready', detail: 'Buscando as primeiras conversas', cta: 'Ver detalhes' };
    return { state: 'connected', detail: `${zive.connectionName}: ${zive.conversations} conversa(s)`, cta: 'Ver detalhes' };
  };

  const items: HubItem[] = [
    { key: 'meta', name: 'Meta Ads', description: 'Investimento do Facebook e Instagram no relatório, junto com as vendas.', href: HUB_HREF.meta, ...ads('meta', 'Facebook') },
    { key: 'google', name: 'Google Ads', description: 'Investimento das campanhas do Google, importado todo dia.', href: HUB_HREF.google, ...ads('google', 'Google') },
    { key: 'whatsapp', name: 'WhatsApp', description: 'Conversas da empresa em Atendimentos e mensagens automáticas.', href: HUB_HREF.whatsapp, ...waState() },
    { key: 'zivechatz', name: 'ZiveChatz', description: 'Conversas atendidas na ZiveChatz aparecem no Nutra, só para leitura.', href: HUB_HREF.zivechatz, ...ziveState() },
    { key: 'paylog', name: 'AfterPay (Paylog)', description: 'Pedidos da AfterPay entram no Nutra com a situação do envio e do pagamento.', href: HUB_HREF.paylog, ...fromRow('paylog', hasEnv('PAYLOG_WEBHOOK_SECRET') || status.has('paylog')) },
    { key: 'log123', name: '123log', description: 'Pedidos, entregas e estoque da 123log no Nutra; o pedido feito aqui vai para a separação.', href: HUB_HREF.log123, ...log123State() },
    { key: 'ai', name: 'IA (Claude)', description: 'Resumo dos atendimentos e sugestão de resposta.', href: HUB_HREF.ai, ...fromRow('ai', hasEnv('ANTHROPIC_API_KEY')) },
    { key: 'invoices', name: 'Notas fiscais', description: 'Emissão da NF-e do pedido pela Focus NFe (ou registro das notas emitidas fora).', href: HUB_HREF.invoices, ...invoiceState() },
    { key: 'routine', name: 'Rotinas automáticas', description: 'Automações a cada minuto e anúncios todo dia.', href: HUB_HREF.routine, state: 'automatic', detail: 'Funcionando, nada a fazer', cta: 'Ver detalhes' },
  ];
  // Quem não vê marketing não precisa dos cartões de anúncio
  return { items: canAds ? items : items.filter((i) => i.key !== 'meta' && i.key !== 'google'), platformAdmin };
}
