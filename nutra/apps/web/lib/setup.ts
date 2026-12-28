import 'server-only';
import { hasEnv, whatsappWebhookEnv } from './env';

/**
 * Guias de configuração de cada integração: passo a passo, variáveis do servidor (só "configurada" ou
 * "falta", nunca o valor) e os endereços que precisam ser colados nos painéis das plataformas.
 */
export type GuideKey = 'meta' | 'google' | 'whatsapp' | 'ai' | 'zivechatz' | 'paylog' | 'log123' | 'invoices' | 'routine';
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

export function guides(origin: string, opts: { showSecrets?: boolean; org?: string; adApps?: { meta: boolean; google: boolean }; platformAdmin?: boolean; wa?: { ready: boolean; verifyToken: string | null } } = {}): Record<GuideKey, Guide> {
  const base = `${origin}/nutra`;
  const metaVars = [v('META_APP_ID', 'ID do app da Meta'), v('META_APP_SECRET', 'Chave secreta do app da Meta')];
  const metaReady = opts.adApps?.meta ?? metaVars.every((x) => x.set);
  const googleReady = opts.adApps?.google ?? (hasEnv('GOOGLE_ADS_CLIENT_ID') && hasEnv('GOOGLE_ADS_CLIENT_SECRET'));
  const conexoes = { href: `${base}/trafego/conexoes`, label: 'Abrir Conexões' };
  const activateStep = (who: string): GuideStep => ({ text: `Em Marketing › Conexões, no quadro ${who}, cole o ID e a chave secreta e clique em "Testar e ativar". O Nutra confere na hora e guarda a chave cifrada no banco. Vale para todas as empresas da plataforma.`, link: conexoes });
  // Para as empresas (clientes) o app já é da Renowa: só login, como na UTMify.
  const clientGuide = (key: 'meta' | 'google', title: string, who: string, ready: boolean): Guide => ({
    key, title, ready, vars: [], copy: [],
    summary: ready ? `Liberado. Basta entrar com o ${who} de quem cuida dos anúncios e marcar as contas.` : `A Renowa está liberando a conexão com o ${who}. Quando estiver pronta, o botão aparece em Marketing › Conexões.`,
    steps: [
      { text: `Em Marketing › Conexões, clique em "Conectar com o ${who}".`, link: conexoes },
      { text: `Entre com a conta do ${who} que administra os anúncios da empresa e autorize o acesso de leitura.` },
      { text: 'Marque as contas de anúncio que entram no relatório e clique em "Salvar e importar". O investimento chega sozinho todo dia.' },
    ],
  });
  const verify = opts.wa?.verifyToken ?? whatsappWebhookEnv().verifyToken;
  const g: Record<GuideKey, Guide> = {
    meta: opts.platformAdmin ? {
      key: 'meta', title: 'Meta Ads (Facebook e Instagram) · app da plataforma', summary: 'Feito uma vez pela Renowa. Depois disso, todas as empresas só clicam em "Conectar com o Facebook", fazem login e marcam as contas.',
      ready: metaReady,
      steps: [
        { text: 'Entre no Facebook (facebook.com) com a conta que administra o portfólio empresarial (Business Manager) da Renowa. Se o painel de apps da Meta mostrar "Página não encontrada", você ainda não está logado ou não se registrou como desenvolvedor: faça o registro neste link.', link: { href: 'https://developers.facebook.com/async/registration', label: 'Registrar como desenvolvedor da Meta' } },
        { text: 'Crie o app: nome (ex.: "Renowa Nutra") e e-mail. Em Casos de uso, escolha o de anúncios (API de Marketing; se não aparecer, "Outro" › tipo "Empresa"). Ligue ao portfólio empresarial da Renowa.', link: { href: 'https://developers.facebook.com/apps/creation/', label: 'Criar app na Meta' } },
        { text: 'No painel do app, abra Login do Facebook para Empresas (ou Login do Facebook) › Configurações e cole o endereço abaixo em "URIs de redirecionamento do OAuth válidos". Salve.' },
        { text: 'Em Configurações do app › Básico, copie o "ID do app" e a "Chave secreta do app".' },
        activateStep('"Facebook e Instagram"'),
        { text: 'Teste já: você e quem tiver função no app (Administrador, Desenvolvedor ou Testador, em Funções do app) conseguem conectar desde agora. Se as contas dos clientes estão no Business Manager da Renowa, isso já basta para trazer todas elas.' },
        { text: 'Para liberar qualquer cliente: verifique a empresa (CNPJ) em Configurações do app › Básico › Verificação › "Iniciar verificação". Quem conclui é um administrador do portfólio empresarial.' },
        { text: 'Depois, em Análise do app › Permissões e recursos, clique em "Solicitar acesso avançado" na permissão ads_read e envie a análise (descreva o uso: relatório de investimento x vendas, e grave um vídeo curto do botão Conectar até o relatório). Com o acesso avançado aprovado, qualquer pessoa que fizer login consegue conectar.' },
      ],
      vars: [], copy: [{ label: 'URI de redirecionamento', value: `${base}/api/oauth/meta` }],
      after: 'Pronto: o botão "Conectar com o Facebook" aparece em Marketing › Conexões de todas as empresas.',
    } : clientGuide('meta', 'Meta Ads (Facebook e Instagram)', 'Facebook', metaReady),
    google: opts.platformAdmin ? {
      key: 'google', title: 'Google Ads · app da plataforma', summary: 'Um projeto no Google Cloud da Renowa, feito uma vez. Depois disso, todas as empresas só clicam em "Conectar com o Google".',
      ready: googleReady,
      steps: [
        { text: 'No Google Cloud Console, crie um projeto (com faturamento ativo, fora do período de teste gratuito) e ative a "Google Ads API".', link: { href: 'https://console.cloud.google.com/flows/enableapi?apiid=googleads.googleapis.com', label: 'Ativar a Google Ads API' } },
        { text: 'Em APIs e serviços › Tela de consentimento OAuth, escolha "Externo", preencha nome e e-mail de suporte e adicione o escopo da Google Ads API (.../auth/adwords).' },
        { text: 'Em Credenciais › Criar credenciais › ID do cliente OAuth, escolha "Aplicativo da Web" e cole o endereço abaixo em "URIs de redirecionamento autorizados". Copie o ID do cliente e a chave secreta.' },
        activateStep('"Google Ads"'),
        { text: 'Peça o nível de acesso para contas reais: na página da Google Ads API no Cloud Console, abra "Upgrade access level" e solicite Explorer ou Basic (o Basic pede a verificação da marca do projeto). Desde setembro de 2026 o acesso é por projeto do Cloud, não mais pelo token do Centro de API.', link: { href: 'https://console.cloud.google.com/google/ads-apis/overview', label: 'Abrir nível de acesso' } },
        { text: 'Para clientes fora da sua equipe, envie a tela de consentimento OAuth para verificação do Google (o Cloud Console avisa quando o escopo exige). Até lá aparece um aviso de "app não verificado" no login.' },
      ],
      vars: [],
      copy: [{ label: 'URI de redirecionamento', value: `${base}/api/oauth/google` }],
      after: 'Pronto: o botão "Conectar com o Google" aparece em Marketing › Conexões de todas as empresas.',
    } : clientGuide('google', 'Google Ads', 'Google', googleReady),
    whatsapp: {
      key: 'whatsapp', title: 'WhatsApp (Cloud API oficial)', summary: 'Conexão oficial da Meta, sem chaves para copiar: as mensagens chegam em Atendimentos, a equipe responde por aqui e as automações enviam mensagens.',
      ready: opts.wa?.ready ?? hasEnv('WHATSAPP_ACCESS_TOKEN'),
      steps: [
        { text: 'Separe um número novo, que não esteja em nenhum aplicativo do WhatsApp (nem no WhatsApp Business do celular), e que receba SMS ou ligação para o código de confirmação.' },
        { text: 'Clique em "Conectar WhatsApp" e entre com o Facebook de quem administra a empresa. Na janela da Meta, escolha (ou crie) o portfólio e a conta do WhatsApp Business, informe o nome que aparece para os clientes, cadastre o número e digite o código recebido.' },
        { text: 'Ao fechar a janela, o Nutra liga o número sozinho: confere a conta, ativa o recebimento das mensagens e registra o número. O token fica cifrado no cofre do banco.' },
        { text: 'No WhatsApp Manager, em Configurações da conta › Pagamentos, adicione uma forma de pagamento. Sem ela a Meta não libera mensagens iniciadas pela empresa (modelos).', link: { href: 'https://business.facebook.com/wa/manage/home/', label: 'Abrir WhatsApp Manager' } },
        ...(opts.platformAdmin ? [{ text: 'Só administrador da plataforma (uma vez): no app da Meta, em WhatsApp › Configuração › Webhook, cole a URL de retorno e o token de verificação abaixo, clique em "Verificar e salvar" e assine os campos "messages" e "account_update". Em Facebook Login for Business › Configurações, crie a configuração do cadastro incorporado e cole o ID dela no campo abaixo.', link: { href: 'https://developers.facebook.com/apps', label: 'Abrir Meta for Developers' } }] : []),
      ],
      vars: [],
      copy: opts.platformAdmin ? [
        { label: 'URL de retorno (webhook)', value: `${base}/api/webhooks/whatsapp` },
        ...(verify ? [{ label: 'Token de verificação', value: opts.showSecrets ? verify : 'visível para quem administra integrações', secret: true }] : []),
      ] : [],
      after: 'Pronto: as mensagens novas entram em Atendimentos e a resposta sai pelo número da empresa.',
    },
    ai: {
      key: 'ai', title: 'IA (Claude, da Anthropic)', summary: 'Liga a Nina (assistente que atualiza pedidos, pagamentos, devoluções e estoque a pedido da equipe), o resumo de atendimentos e a sugestão de respostas. Cobrança por uso, direto na conta da Anthropic da empresa; a Nina usa o modelo mais barato (Claude Haiku 5.5): cada pedido custa uma fração de centavo.',
      ready: hasEnv('ANTHROPIC_API_KEY'),
      steps: [
        { text: 'Crie a conta da empresa no Console da Anthropic e adicione créditos em Billing.', link: { href: 'https://console.anthropic.com/settings/billing', label: 'Abrir Console da Anthropic' } },
        { text: 'Em API Keys, clique em "Create Key", dê o nome "Nutra" e copie a chave (ela só aparece uma vez).', link: { href: 'https://console.anthropic.com/settings/keys', label: 'Abrir API Keys' } },
        vercelStep(['ANTHROPIC_API_KEY']),
        { text: 'Em Administração › IA, clique em "Testar conexão". Só depois do teste os botões de IA aparecem nos atendimentos.' },
      ],
      vars: [v('ANTHROPIC_API_KEY', 'Chave da API da Anthropic'), v('NUTRA_AI_MODEL', 'Modelo do resumo e das sugestões (opcional; padrão claude-opus-5-5)', true), v('NUTRA_CLAUDIA_MODEL', 'Modelo da Nina (opcional; padrão claude-haiku-5-5, o mais barato)', true)],
      copy: [],
    },
    paylog: {
      key: 'paylog', title: 'AfterPay (Paylog)', summary: 'Cada pedido criado na AfterPay entra no Nutra com cliente, itens e valor, e a situação do envio e do pagamento se atualiza sozinha. Na primeira conexão o histórico é importado em silêncio.',
      ready: true,
      steps: [
        { text: 'No painel da AfterPay, abra Webhooks e crie um webhook novo com o endereço abaixo, marcando todos os eventos. Os webhooks que já existem (por exemplo o de cobrança) continuam funcionando.', link: { href: 'https://afterpaylog.com/webhooks', label: 'Abrir Webhooks da AfterPay' } },
        { text: 'A AfterPay mostra o segredo do webhook uma única vez: copie e cole no campo "Segredo do webhook" abaixo.' },
        { text: 'No painel da AfterPay, gere um token da API (área de API/integrações) e cole no campo "Token da API" abaixo. Com ele o Nutra traz o histórico e confere a cada ~10 minutos o que mudou.', link: { href: 'https://afterpaylog.com/docs', label: 'Documentação da API' } },
        { text: 'Em até 1 minuto a importação começa. Depois, ligue cada atendente da AfterPay ao vendedor do Nutra para as vendas contarem nas metas e premiações.' },
      ],
      vars: [],
      copy: opts.org ? [{ label: 'URL do webhook (desta organização)', value: afterpayUrl(origin, opts.org) }] : [],
    },
    zivechatz: {
      key: 'zivechatz', title: 'ZiveChatz (conversas)', summary: 'As conversas do número escolhido na ZiveChatz aparecem no Nutra com os dois lados, ligadas ao cliente e aos pedidos pelo telefone. O Nutra só lê: quem atende continua respondendo por lá.',
      ready: true,
      steps: [
        { text: 'Entre na ZiveChatz com um usuário que veja a conexão que vai aparecer aqui. De preferência um usuário comum, que veja só ela: a chave enxerga o que esse usuário enxerga.', link: { href: 'https://login.zivechatz.com.br', label: 'Abrir a ZiveChatz' } },
        { text: 'Um administrador liga, em Integrações › Claude, "Permitir conexões de assistentes". As outras duas chaves (enviar mensagens e fazer alterações) ficam desligadas.' },
        { text: 'Na mesma tela, em "Chave manual", clique em "Conectar o Claude" e copie a chave. Ela aparece uma vez só. Cole no campo acima.' },
        { text: 'Escolha o número, a vendedora dona das conversas e desde quando trazer.' },
      ],
      vars: [], copy: [],
      after: 'Mensagem nova aparece em cerca de um minuto, sem marcar como lida na ZiveChatz. De cada conversa vêm até as 300 últimas mensagens; fotos e áudios aparecem só como indicação. O anúncio de origem não vem por este caminho.',
    },
    log123: {
      key: 'log123', title: '123log (envios)', summary: 'O pedido confirmado no Nutra vai para a 123log separar e enviar. A transportadora, o código de rastreio e a situação da entrega voltam sozinhos para o pedido.',
      ready: true,
      steps: [
        { text: 'Peça a chave da API (API Key) à 123log, ou gere no painel deles se a sua conta tiver essa opção, e cole no campo acima. O Nutra testa na hora.', link: { href: 'https://app.123log.com.br', label: 'Abrir a 123log' } },
        { text: 'Em "Produtos e ofertas", ligue cada produto ou kit do Nutra à oferta certa da 123log. Produto sem ligação não é enviado.' },
        { text: 'Envie um primeiro pedido pela tela do pedido, no botão "Enviar para a 123log", e confira no painel deles.' },
        { text: 'Deu certo? Ligue "Enviar sozinho ao confirmar": os próximos pedidos confirmados no Nutra vão direto.' },
      ],
      vars: [], copy: [],
      after: 'A 123log não avisa quando algo muda: o Nutra lê os pedidos, as entregas e o estoque de lá a cada 5 minutos. Pedido lançado direto no painel deles também entra no Nutra. Pedidos da AfterPay não são enviados por aqui.',
    },
    invoices: {
      key: 'invoices', title: 'Notas fiscais (Focus NFe)', summary: 'O Nutra emite a NF-e do pedido pela Focus NFe: um clique em Notas fiscais e a nota volta autorizada, com o DANFE em PDF e o XML. Também dá para só registrar notas emitidas fora.',
      ready: true,
      steps: [
        { text: 'Contrate a Focus NFe (focusnfe.com.br). No painel deles, cadastre a empresa com o CNPJ real, a inscrição estadual, o endereço, o regime tributário e o certificado digital A1 (arquivo .pfx e senha). A Focus exige o certificado mesmo para testes.', link: { href: 'https://focusnfe.com.br/precos/', label: 'Abrir a Focus NFe' } },
        { text: 'No painel da Focus, em Tokens, copie o token de HOMOLOGAÇÃO e cole aqui, escolhendo "Homologação (teste)".' },
        { text: 'Em Financeiro › Notas fiscais, preencha os dados fiscais com o contador (NCM do produto, CFOP, CSOSN, PIS/COFINS) e emita uma nota de teste num pedido confirmado com CPF e endereço.' },
        { text: 'Deu certo? Cole o token de PRODUÇÃO escolhendo "Produção". A partir daí as notas valem de verdade e entram na lista de notas emitidas.' },
      ],
      vars: [], copy: [],
      after: 'A rotina de cada minuto confere as notas em processamento e envia os cancelamentos. O token fica cifrado no cofre do banco.',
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

/** Endereço do webhook da AfterPay é por organização. */
export function afterpayUrl(origin: string, org: string) { return `${origin}/nutra/api/webhooks/afterpay/${org}`; }

/** Endereço do webhook v2 da Paylog (formato antigo, ev.paylog.cash) é por organização. */
export function paylogUrl(origin: string, org: string) { return `${origin}/nutra/api/webhooks/paylog/${org}`; }
