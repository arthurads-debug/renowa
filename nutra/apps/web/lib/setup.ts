import 'server-only';
import { hasEnv, whatsappWebhookEnv } from './env';

/**
 * Guias de configuração de cada integração: passo a passo, variáveis do servidor (só "configurada" ou
 * "falta", nunca o valor) e os endereços que precisam ser colados nos painéis das plataformas.
 */
export type GuideKey = 'meta' | 'google' | 'whatsapp' | 'ai' | 'paylog' | 'invoices' | 'routine';
export interface GuideVar { name: string; label: string; set: boolean; optional?: boolean }
export interface GuideCopy { label: string; value: string; secret?: boolean }
export interface GuideStep { text: string; link?: { href: string; label: string } }
export interface Guide { key: GuideKey; title: string; summary: string; ready: boolean; steps: GuideStep[]; vars: GuideVar[]; copy: GuideCopy[]; after?: string }

export const VERCEL_ENV_URL = 'https://vercel.com/ads-8d21/nutra/settings/environment-variables';
export const VERCEL_DEPLOYS_URL = 'https://vercel.com/ads-8d21/nutra/deployments';

const v = (name: string, label: string, optional = false): GuideVar => ({ name, label, set: hasEnv(name), optional });
const vercelStep = (names: string[]): GuideStep => ({
  text: `Na Vercel, em Settings › Environment Variables do projeto "nutra", adicione ${names.join(', ')} (ambiente Production) e salve. Depois, em Deployments, abra o último deploy › ⋯ › Redeploy para o site carregar os valores novos.`,
  link: { href: VERCEL_ENV_URL, label: 'Abrir variáveis na Vercel' },
});

export function guides(origin: string, opts: { showSecrets?: boolean; org?: string; adApps?: { meta: boolean; google: boolean } } = {}): Record<GuideKey, Guide> {
  const base = `${origin}/nutra`;
  const metaVars = [v('META_APP_ID', 'ID do app da Meta'), v('META_APP_SECRET', 'Chave secreta do app da Meta')];
  const metaReady = opts.adApps?.meta ?? metaVars.every((x) => x.set);
  const googleReady = opts.adApps?.google ?? (hasEnv('GOOGLE_ADS_CLIENT_ID') && hasEnv('GOOGLE_ADS_CLIENT_SECRET'));
  const activateStep = (who: string): GuideStep => ({ text: `Em Marketing › Conexões, no quadro ${who}, cole o ID e a chave secreta e clique em "Testar e ativar". O Nutra confere na hora e guarda a chave cifrada no banco (não precisa mexer na Vercel).`, link: { href: `${base}/trafego/conexoes`, label: 'Abrir Conexões' } });
  const verify = whatsappWebhookEnv().verifyToken;
  const g: Record<GuideKey, Guide> = {
    meta: {
      key: 'meta', title: 'Meta Ads (Facebook e Instagram)', summary: 'Um app da Meta da agência, criado uma vez. Depois disso é só clicar em "Conectar com o Facebook" e marcar as contas.',
      ready: metaReady,
      steps: [
        { text: 'Entre no Facebook (facebook.com) com a conta que administra o Business Manager da agência. Se o painel de apps da Meta mostrar "Página não encontrada", é porque você ainda não está logado ou ainda não se registrou como desenvolvedor: faça o registro neste link (aceitar os termos, confirmar o código por SMS/e-mail e escolher a profissão).', link: { href: 'https://developers.facebook.com/async/registration', label: 'Registrar como desenvolvedor da Meta' } },
        { text: 'Crie o app: dê um nome (ex.: "Renowa Nutra") e um e-mail. Em Casos de uso, escolha o de anúncios (API de Marketing; se não aparecer, escolha "Outro" › tipo "Empresa"). Ligue ao portfólio empresarial (Business Manager) da agência e clique em "Ir para o painel".', link: { href: 'https://developers.facebook.com/apps/creation/', label: 'Criar app na Meta' } },
        { text: 'No painel do app, abra Login do Facebook para Empresas (ou Login do Facebook) › Configurações e cole o endereço abaixo em "URIs de redirecionamento do OAuth válidos". Salve.' },
        { text: 'Em Configurações do app › Básico, copie o "ID do app" e a "Chave secreta do app" (clique em Mostrar e confirme a senha do Facebook).' },
        activateStep('"Facebook e Instagram"'),
        { text: 'Enquanto o app estiver "Em desenvolvimento", só quem tem função no app consegue conectar. Para conectar contas de clientes de fora, peça a permissão ads_read em Análise do app e coloque o app no modo "Ao vivo".' },
      ],
      vars: [], copy: [{ label: 'URI de redirecionamento', value: `${base}/api/oauth/meta` }],
      after: 'Pronto: o botão "Conectar com o Facebook" aparece em Marketing › Conexões.',
    },
    google: {
      key: 'google', title: 'Google Ads', summary: 'Um projeto no Google Cloud e o token de desenvolvedor da conta administradora (MCC), feitos uma vez.',
      ready: googleReady,
      steps: [
        { text: 'No Google Cloud Console, crie um projeto e ative a "Google Ads API" em APIs e serviços › Biblioteca.', link: { href: 'https://console.cloud.google.com/apis/library/googleads.googleapis.com', label: 'Abrir Google Cloud' } },
        { text: 'Em APIs e serviços › Tela de consentimento OAuth, escolha "Externo", preencha nome e e-mail de suporte, adicione o escopo da Google Ads API (.../auth/adwords) e publique o app.' },
        { text: 'Em Credenciais › Criar credenciais › ID do cliente OAuth, escolha "Aplicativo da Web" e cole o endereço abaixo em "URIs de redirecionamento autorizados". Copie o ID do cliente e a chave secreta.' },
        { text: 'No Google Ads da conta administradora (MCC), abra Administrador › Centro de API e copie o token de desenvolvedor (precisa de acesso Básico para contas reais).', link: { href: 'https://ads.google.com/aw/apicenter', label: 'Abrir Centro de API' } },
        activateStep('"Google Ads"'),
      ],
      vars: [],
      copy: [{ label: 'URI de redirecionamento', value: `${base}/api/oauth/google` }],
      after: 'Pronto: o botão "Conectar com o Google" aparece em Marketing › Conexões.',
    },
    whatsapp: {
      key: 'whatsapp', title: 'WhatsApp (Cloud API oficial)', summary: 'Usa o mesmo app da Meta dos anúncios. Com ele, as mensagens chegam no Nutra, a equipe responde por aqui e as automações enviam mensagens.',
      ready: metaVars.every((x) => x.set) && hasEnv('WHATSAPP_ACCESS_TOKEN'),
      steps: [
        { text: 'Siga primeiro o guia da Meta Ads (é o mesmo app). No painel do app, adicione o produto "WhatsApp" e, em WhatsApp › Configuração da API, ligue a conta do WhatsApp Business e o número da empresa.', link: { href: 'https://developers.facebook.com/apps', label: 'Abrir Meta for Developers' } },
        { text: 'No Business Manager, abra Configurações › Usuários do sistema › Adicionar (função Admin). Em "Atribuir ativos", dê Controle total do app e da conta do WhatsApp a esse usuário.', link: { href: 'https://business.facebook.com/latest/settings/system_users', label: 'Abrir usuários do sistema' } },
        { text: 'Ainda no usuário do sistema, clique em "Gerar token", escolha o app, validade "Nunca" e marque business_management, whatsapp_business_messaging e whatsapp_business_management. Copie o token.' },
        vercelStep(['WHATSAPP_ACCESS_TOKEN (e META_APP_ID / META_APP_SECRET, se ainda não estiverem)']),
        { text: 'No app da Meta, em WhatsApp › Configuração › Webhook, clique em Editar, cole a URL de retorno e o token de verificação abaixo, clique em "Verificar e salvar" e assine o campo "messages".' },
        { text: 'Volte a esta página e clique em "Usar este número" no número da empresa.' },
      ],
      vars: [...metaVars, v('WHATSAPP_ACCESS_TOKEN', 'Token permanente do usuário do sistema')],
      copy: [
        { label: 'URL de retorno (webhook)', value: `${base}/api/webhooks/whatsapp` },
        ...(verify ? [{ label: 'Token de verificação', value: opts.showSecrets ? verify : 'visível para quem administra integrações', secret: true }] : []),
      ],
      after: 'Pronto: as mensagens novas entram em Atendimentos e a resposta sai pelo número da empresa.',
    },
    ai: {
      key: 'ai', title: 'IA (Claude, da Anthropic)', summary: 'Resume atendimentos e sugere respostas para a equipe. Cobrança por uso, direto na conta da Anthropic da empresa.',
      ready: hasEnv('ANTHROPIC_API_KEY'),
      steps: [
        { text: 'Crie a conta da empresa no Console da Anthropic e adicione créditos em Billing.', link: { href: 'https://console.anthropic.com/settings/billing', label: 'Abrir Console da Anthropic' } },
        { text: 'Em API Keys, clique em "Create Key", dê o nome "Nutra" e copie a chave (ela só aparece uma vez).', link: { href: 'https://console.anthropic.com/settings/keys', label: 'Abrir API Keys' } },
        vercelStep(['ANTHROPIC_API_KEY']),
        { text: 'Em Administração › IA, clique em "Testar conexão". Só depois do teste os botões de IA aparecem nos atendimentos.' },
      ],
      vars: [v('ANTHROPIC_API_KEY', 'Chave da API da Anthropic'), v('NUTRA_AI_MODEL', 'Modelo (opcional; padrão claude-opus-5-5)', true)],
      copy: [],
    },
    paylog: {
      key: 'paylog', title: 'Paylog (rastreio automático)', summary: 'A Paylog avisa o Nutra a cada mudança do envio: o código de rastreio, os eventos e a situação do pedido se atualizam sozinhos.',
      ready: hasEnv('PAYLOG_WEBHOOK_SECRET'),
      steps: [
        { text: 'No painel da Paylog, abra Integrações › Webhooks e crie um webhook versão 2 com o endereço abaixo, marcando os eventos de pedido (order.*) e de envio (shipment.*).', link: { href: 'https://ev.paylog.cash', label: 'Abrir painel da Paylog' } },
        { text: 'Copie o segredo de assinatura que a Paylog mostrar para esse webhook.' },
        vercelStep(['PAYLOG_WEBHOOK_SECRET']),
        { text: 'De volta à Paylog, clique em "Enviar teste". Quando o teste chegar, a Paylog aparece como Conectada em Administração › Integrações.' },
        { text: 'Para o Nutra achar o pedido certo, use o número do pedido do Nutra como "referência externa" na Paylog (ou cadastre o código de rastreio no pedido).' },
      ],
      vars: [v('PAYLOG_WEBHOOK_SECRET', 'Segredo de assinatura do webhook')],
      copy: opts.org ? [{ label: 'URL do webhook (desta organização)', value: paylogUrl(origin, opts.org) }] : [],
    },
    invoices: {
      key: 'invoices', title: 'Notas fiscais', summary: 'O registro das notas já funciona: quem emite no sistema do contador ou da SEFAZ lança aqui o número, a chave e o PDF, ligados ao pedido.',
      ready: true,
      steps: [
        { text: 'Emita a nota no emissor que a empresa já usa (contador, ERP ou portal da SEFAZ).' },
        { text: 'Em Financeiro › Notas fiscais, escolha o pedido e registre número, série, chave de acesso (44 números) e o link do PDF.' },
        { text: 'Emissão automática pelo Nutra: escolha um emissor com API (por exemplo Focus NFe, NFE.io ou eNotas) com o certificado digital A1 da empresa e avise a Renowa para ligar a emissão a partir do pedido.' },
      ],
      vars: [], copy: [],
    },
    routine: {
      key: 'routine', title: 'Rotinas automáticas', summary: 'O Supabase chama o Nutra a cada minuto para rodar as automações e a Vercel importa os anúncios todo dia. Não há nada para configurar.',
      ready: true,
      steps: [
        { text: 'Automações: processadas a cada minuto (Supabase pg_cron). Veja em Administração › Monitoramento se há eventos parados.' },
        { text: 'Anúncios: importados todo dia às 6h (Vercel Cron). Opcional: defina CRON_SECRET para que só a Vercel possa disparar a importação completa.' },
      ],
      vars: [v('CRON_SECRET', 'Senha da rotina diária (opcional)', true)], copy: [{ label: 'Rotina dos eventos', value: `${base}/api/cron/outbox` }],
    },
  };
  return g;
}

/** Endereço do webhook da Paylog é por organização. */
export function paylogUrl(origin: string, org: string) { return `${origin}/nutra/api/webhooks/paylog/${org}`; }
