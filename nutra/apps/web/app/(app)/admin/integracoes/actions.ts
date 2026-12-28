'use server';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { adAppCredentials, afterpayDisconnect, afterpaySave, focusDisconnect, focusSave, log123Disconnect, log123Map, log123Options, log123Save, log123Status, connectWhatsapp, connectWhatsappNumber, disconnectWhatsapp, disconnectWhatsappNumber, linkAfterpayPerson, markWhatsappSync, savePlatformWhatsappConfig, setWhatsappNumberAssignee, whatsappConnection, whatsappNumbers, ziveChoose, ziveDisconnect, ziveFunnelEnd, ziveStatus, ziveStore, ziveTokens } from '@nutra/domain';
import { whatsapp, zivechatz } from '@nutra/integrations';
import { waConnectInput } from '@nutra/validation';
import { act, fields, type ActionState } from '@/lib/actions';
import { prepareNumber, serviceRun, waConfigFor } from '@/lib/whatsapp';
import { syncLog123 } from '@/lib/log123-core';
import { ziveBase } from '@/lib/env';
import { syncZive } from '@/lib/zive-core';
import { asCurrentUser, requirePermission } from '@/lib/session';

const PATHS = ['/admin/integracoes', '/admin/integracoes/whatsapp', '/atendimentos'];

export async function connectWhatsappAction(_: ActionState, f: FormData): Promise<ActionState> {
  const parsed = waConnectInput.safeParse(fields(f));
  if (!parsed.success) return { ok: false, message: 'Número inválido.' };
  const ctx = await requirePermission('integrations.manage');
  const check = await prepareNumber(ctx.org.organizationId, parsed.data.wabaId, parsed.data.phoneNumberId);
  if (!check.ok) return { ok: false, message: check.message };
  return act((tx, ctx) => connectWhatsapp(tx, ctx.org.organizationId, { ...parsed.data, display: check.display ?? parsed.data.display }),
    'WhatsApp conectado: as mensagens novas chegam em Atendimentos.', PATHS);
}

const digits = z.string().regex(/^[0-9]{5,30}$/);
const embeddedInput = z.object({ code: z.string().min(10).max(2000).regex(/^[A-Za-z0-9_\-.#|]+$/), wabaId: digits, phoneNumberId: digits, businessId: digits.nullish() });
const waDetail = (e: unknown) => (e instanceof whatsapp.WaApiError ? `${e.message} (${e.detail})` : String((e as Error)?.message ?? e));
const waVersion = () => whatsapp.WA_VERSION(process.env.WHATSAPP_API_VERSION || null);
const newPin = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

/**
 * Fim do cadastro incorporado da Meta: o navegador manda o código (vale 5 min) e os IDs da conta e do número.
 * Aqui o código vira o token da empresa, o número é conferido, os avisos do app são ligados à conta e o número é
 * registrado na Cloud API com um PIN de duas etapas gerado aqui. Token e PIN vão direto para o cofre do banco.
 */
export async function connectWhatsappEmbeddedAction(raw: unknown): Promise<ActionState> {
  const ctx = await requirePermission('integrations.manage');
  if (ctx.org.isDemo) return { ok: false, message: 'A organização de demonstração não se conecta a números reais.' };
  const parsed = embeddedInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: 'A Meta devolveu dados incompletos. Clique em "Conectar WhatsApp" de novo.' };
  const { code, wabaId, phoneNumberId, businessId } = parsed.data;
  const org = ctx.org.organizationId;
  const app = await asCurrentUser((tx) => adAppCredentials(tx, org, 'meta')).catch(() => null);
  if (!app) return { ok: false, message: 'O app da Meta da plataforma ainda não está ativo. Fale com a Renowa.' };
  const cfg: whatsapp.WaConfig = { token: '', version: waVersion() };
  let display = phoneNumberId;
  try {
    cfg.token = await whatsapp.waExchangeCode(app.appId, app.secret, code, cfg.version);
    const n = (await whatsapp.waListNumbers(cfg, wabaId)).find((x) => x.id === phoneNumberId);
    if (!n) return { ok: false, message: 'O número escolhido não apareceu na conta do WhatsApp. Tente conectar de novo.' };
    display = n.display;
    await whatsapp.waSubscribeApp(cfg, wabaId);
  } catch (e) {
    console.error('[whatsapp embedded]', waDetail(e));
    return { ok: false, message: e instanceof whatsapp.WaApiError ? e.message : 'Não foi possível falar com a Meta agora. Tente de novo.' };
  }
  const pin = newPin();
  let registered = true;
  try { await whatsapp.waRegister(cfg, phoneNumberId, pin); }
  catch (e) { registered = false; console.error('[whatsapp register]', waDetail(e)); }
  const saved = await act((tx) => connectWhatsappNumber(tx, org, { token: cfg.token, pin: registered ? pin : null, phoneNumberId, display, wabaId, businessId: businessId ?? null, mode: 'cloud' }),
    'WhatsApp conectado: as mensagens novas chegam em Atendimentos.', PATHS);
  if (saved?.ok && !registered) return { ok: false, message: 'Conta ligada, mas o WhatsApp ainda não confirmou o registro do número. Clique em "Registrar número" em alguns minutos.' };
  return saved;
}

const tokenInput = z.object({
  token: z.string().trim().min(20).max(1000).regex(/^[A-Za-z0-9_|-]+$/),
  wabaId: digits.optional().or(z.literal('')),
  phoneNumberId: digits.optional().or(z.literal('')),
});

/**
 * Número do próprio portfólio do app (o cadastro incorporado só aceita portfólios de outras empresas — erro 3441128 —
 * e exige o portfólio do app liberado para integrar clientes). A pessoa cola o token de um usuário do sistema do BM
 * (whatsapp_business_management + whatsapp_business_messaging); o servidor acha os números que o token enxerga,
 * confere, liga os webhooks, registra o número com PIN novo e guarda token e PIN no cofre. O token não volta para a tela.
 */
export async function connectWhatsappTokenAction(_: ActionState, f: FormData): Promise<ActionState> {
  const ctx = await requirePermission('integrations.manage');
  if (ctx.org.isDemo) return { ok: false, message: 'A organização de demonstração não se conecta a números reais.' };
  const parsed = tokenInput.safeParse(fields(f));
  if (!parsed.success) return { ok: false, message: 'Token inválido: cole o token completo do usuário do sistema (começa com EAA).' };
  const { token, wabaId, phoneNumberId } = parsed.data;
  const org = ctx.org.organizationId;
  const app = await asCurrentUser((tx) => adAppCredentials(tx, org, 'meta')).catch(() => null);
  const cfg: whatsapp.WaConfig = { token, version: waVersion(), appId: app?.appId ?? null, appSecret: app?.secret ?? null };
  let chosen: whatsapp.WaNumber | undefined;
  try {
    const wabas = new Set(await whatsapp.waDiscoverWabas(cfg).catch(() => [] as string[]));
    if (wabaId) wabas.add(wabaId);
    if (!wabas.size) return { ok: false, message: 'O token não enxerga nenhuma conta do WhatsApp. Dê ao usuário do sistema acesso à conta do WhatsApp (controle total) e gere o token de novo, ou informe o ID da conta.' };
    const numbers: whatsapp.WaNumber[] = [];
    for (const w of wabas) numbers.push(...await whatsapp.waListNumbers(cfg, w));
    if (!numbers.length) return { ok: false, message: 'A conta do WhatsApp não tem número. Adicione o número no WhatsApp Manager (com o código por SMS) e tente de novo.' };
    chosen = phoneNumberId ? numbers.find((n) => n.id === phoneNumberId) : numbers.length === 1 ? numbers[0] : undefined;
    if (!chosen) {
      const list = numbers.map((n) => `${n.display} (ID ${n.id})`).join(', ');
      return { ok: false, message: phoneNumberId ? `Esse ID não está entre os números do token: ${list}.` : `O token enxerga mais de um número: ${list}. Informe o ID do número que vai usar.` };
    }
    await whatsapp.waSubscribeApp(cfg, chosen.wabaId);
  } catch (e) {
    console.error('[whatsapp token]', waDetail(e));
    return { ok: false, message: e instanceof whatsapp.WaApiError ? e.message : 'Não foi possível falar com a Meta agora. Tente de novo.' };
  }
  const n = chosen;
  if (!n) return { ok: false, message: 'Escolha o número.' };
  const pin = newPin();
  let registered = true;
  try { await whatsapp.waRegister(cfg, n.id, pin); }
  catch (e) { registered = false; console.error('[whatsapp register]', waDetail(e)); }
  const saved = await act((tx) => connectWhatsappNumber(tx, org, { token, pin: registered ? pin : null, phoneNumberId: n.id, display: n.display, wabaId: n.wabaId, businessId: null, mode: 'cloud' }),
    `WhatsApp conectado (${n.display}): as mensagens novas chegam em Atendimentos.`, PATHS);
  if (saved?.ok && !registered) return { ok: false, message: `Número ${n.display} ligado, mas o WhatsApp ainda não confirmou o registro. Clique em "Registrar número" em alguns minutos.` };
  return saved;
}

// ---------------------------------------------------------------------
// Coexistência: o número continua no app WhatsApp Business do celular e também entra no Nutra
// ---------------------------------------------------------------------
const coexInput = z.object({ code: embeddedInput.shape.code, wabaId: digits, phoneNumberId: digits.nullish(), businessId: digits.nullish() });

/** Pede à Meta os contatos e o histórico do celular (cada um só uma vez, em até 24 h do cadastro). */
async function requestSync(cfg: whatsapp.WaConfig, phoneNumberId: string, kinds: ('contacts' | 'history')[]): Promise<string[]> {
  const failed: string[] = [];
  for (const kind of kinds) {
    let status = 'requested'; let error: string | null = null;
    try { await whatsapp.waSmbAppData(cfg, phoneNumberId, kind === 'contacts' ? 'smb_app_state_sync' : 'history'); }
    catch (e) { status = 'failed'; error = waDetail(e).slice(0, 1000); failed.push(kind === 'contacts' ? 'contatos' : 'histórico'); console.error('[whatsapp smb_app_data]', kind, error); }
    await asCurrentUser((tx) => markWhatsappSync(tx, phoneNumberId, kind, status, null, error));
  }
  return failed;
}

/**
 * Fim do cadastro de coexistência (featureType whatsapp_business_app_onboarding): troca o código pelo token, confere o
 * número, liga os webhooks da conta, NÃO registra o número (ele segue no app do celular), guarda o token no cofre e
 * pede logo em seguida a sincronização dos contatos e do histórico (180 dias). O progresso chega pelo webhook.
 */
export async function connectWhatsappCoexistenceAction(raw: unknown): Promise<ActionState> {
  const ctx = await requirePermission('integrations.manage');
  if (ctx.org.isDemo) return { ok: false, message: 'A organização de demonstração não se conecta a números reais.' };
  const parsed = coexInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: 'A Meta devolveu dados incompletos. Clique em "Conectar WhatsApp Business" de novo.' };
  const { code, wabaId, phoneNumberId, businessId } = parsed.data;
  const org = ctx.org.organizationId;
  const app = await asCurrentUser((tx) => adAppCredentials(tx, org, 'meta')).catch(() => null);
  if (!app) return { ok: false, message: 'O app da Meta da plataforma ainda não está ativo. Fale com a Renowa.' };
  const cfg: whatsapp.WaConfig = { token: '', version: waVersion() };
  let n: whatsapp.WaNumber | undefined;
  try {
    cfg.token = await whatsapp.waExchangeCode(app.appId, app.secret, code, cfg.version);
    const list = await whatsapp.waListNumbers(cfg, wabaId);
    n = phoneNumberId ? list.find((x) => x.id === phoneNumberId) : list.length === 1 ? list[0] : undefined;
    if (!n) return { ok: false, message: 'O número do app WhatsApp Business não apareceu na conta. Tente conectar de novo.' };
    await whatsapp.waSubscribeApp(cfg, wabaId);
  } catch (e) {
    console.error('[whatsapp coexistence]', waDetail(e));
    return { ok: false, message: e instanceof whatsapp.WaApiError ? e.message : 'Não foi possível falar com a Meta agora. Tente de novo.' };
  }
  const num = n;
  const saved = await act((tx) => connectWhatsappNumber(tx, org, { token: cfg.token, pin: null, phoneNumberId: num.id, display: num.display, wabaId, businessId: businessId ?? null, mode: 'coexistence' }),
    `WhatsApp Business conectado (${num.display}): continua no celular e as conversas novas já chegam em Atendimentos.`, PATHS);
  if (!saved?.ok) return saved;
  const failed = await requestSync(cfg, num.id, ['contacts', 'history']);
  if (failed.length) return { ok: false, message: `Número ligado, mas a Meta não aceitou o pedido de ${failed.join(' e ')}. Use "Sincronizar de novo" em até 24 h.` };
  return { ok: true, message: `${saved.message} Contatos e histórico de até 180 dias estão sendo importados (aceite o compartilhamento no celular, se o app pedir).` };
}

/** Repete o pedido de sincronização que falhou (só dentro das 24 h após o cadastro). */
export async function resyncWhatsappNumberAction(_: ActionState, f: FormData): Promise<ActionState> {
  const numberId = String(f.get('numberId') ?? '');
  const ctx = await requirePermission('integrations.manage');
  const org = ctx.org.organizationId;
  const n = (await asCurrentUser((tx) => whatsappNumbers(tx, org))).find((x) => x.id === numberId);
  if (!n || n.mode !== 'coexistence') return { ok: false, message: 'Número não encontrado.' };
  if (!n.syncDeadline || n.syncDeadline.getTime() < Date.now()) return { ok: false, message: 'Passaram as 24 h depois do cadastro: a Meta não aceita mais o pedido de histórico.' };
  const kinds = [...(['pending', 'failed'].includes(n.contactsSync) ? ['contacts' as const] : []), ...(['pending', 'failed'].includes(n.historySync) ? ['history' as const] : [])];
  if (!kinds.length) return { ok: true, message: 'A sincronização já foi pedida.' };
  const cfg = await waConfigFor(org, n.phoneNumberId);
  if (!cfg) return { ok: false, message: 'Conecte o número de novo.' };
  const failed = await requestSync(cfg, n.phoneNumberId, kinds);
  return failed.length ? { ok: false, message: `A Meta não aceitou o pedido de ${failed.join(' e ')}. Tente de novo em alguns minutos.` }
    : { ok: true, message: 'Sincronização pedida: o histórico chega aos poucos.' };
}

export async function setWhatsappNumberAssigneeAction(_: ActionState, f: FormData): Promise<ActionState> {
  const numberId = String(f.get('numberId') ?? ''); const user = String(f.get('userId') ?? '');
  return act((tx, ctx) => setWhatsappNumberAssignee(tx, ctx.org.organizationId, numberId, user || null),
    user ? 'Atendente responsável salva: as conversas novas desse número vão para ela.' : 'Número sem atendente fixa: as conversas seguem a distribuição normal.', PATHS);
}

export async function disconnectWhatsappNumberAction(_: ActionState, f: FormData): Promise<ActionState> {
  const numberId = String(f.get('numberId') ?? '');
  return act((tx, ctx) => disconnectWhatsappNumber(tx, ctx.org.organizationId, numberId), 'Número desconectado do Nutra. As conversas já recebidas continuam aqui.', PATHS);
}

/** Repete o registro do número na Cloud API (quando falhou no fim do cadastro). Novo PIN, guardado no cofre. */
export async function registerWhatsappAction(): Promise<ActionState> {
  const ctx = await requirePermission('integrations.manage');
  const org = ctx.org.organizationId;
  const cfg = await waConfigFor(org);
  const r = await asCurrentUser((tx) => whatsappConnection(tx, org));
  if (!cfg || !r.phoneNumberId || !r.wabaId) return { ok: false, message: 'Conecte o WhatsApp primeiro.' };
  const phone = r.phoneNumberId; const waba = r.wabaId;
  const own = (await asCurrentUser((tx) => whatsappNumbers(tx, org))).find((x) => x.phoneNumberId === phone);
  if (own?.mode === 'coexistence') return { ok: false, message: 'Esse número fica no app WhatsApp Business do celular (coexistência) e não precisa de registro.' };
  const pin = newPin();
  try { await whatsapp.waRegister(cfg, phone, pin); }
  catch (e) {
    console.error('[whatsapp register]', waDetail(e));
    return { ok: false, message: e instanceof whatsapp.WaApiError && e.code === 133016 ? 'Limite de tentativas de registro atingido (10 em 72 h). Tente de novo mais tarde.' : e instanceof whatsapp.WaApiError ? e.message : 'Não foi possível falar com a Meta agora.' };
  }
  return act((tx) => connectWhatsappNumber(tx, org, { token: cfg.token, pin, phoneNumberId: phone, display: r.display ?? phone, wabaId: waba, businessId: null, mode: 'cloud' }),
    'Número registrado: o WhatsApp já pode enviar e receber.', PATHS);
}

/** Administrador da plataforma: ID da configuração do cadastro incorporado (Facebook Login for Business). */
export async function saveWhatsappConfigIdAction(_: ActionState, f: FormData): Promise<ActionState> {
  return act((tx) => savePlatformWhatsappConfig(tx, String(f.get('configId') ?? '')), 'Configuração salva: o botão "Conectar WhatsApp" já aparece para as empresas.', PATHS);
}

export async function disconnectWhatsappAction(): Promise<ActionState> {
  return act((tx, ctx) => disconnectWhatsapp(tx, ctx.org.organizationId), 'WhatsApp desconectado.', PATHS);
}

const AP_PATHS = ['/admin/integracoes', '/admin/integracoes/paylog'];

/** Segredo do webhook ou token da API da AfterPay: vão direto para o Vault (o valor nunca volta para a tela). */
export async function saveAfterpayAction(_: ActionState, f: FormData): Promise<ActionState> {
  const kind = f.get('kind') === 'api_token' ? 'api_token' : 'webhook_secret';
  const value = String(f.get('value') ?? '');
  return act((tx, ctx) => afterpaySave(tx, ctx.org.organizationId, kind, value),
    kind === 'api_token' ? 'Token salvo. A importação dos pedidos começa em até 1 minuto.' : 'Segredo salvo. Os avisos novos da AfterPay já entram no Nutra.', AP_PATHS);
}

export async function disconnectAfterpayAction(): Promise<ActionState> {
  return act((tx, ctx) => afterpayDisconnect(tx, ctx.org.organizationId), 'AfterPay desconectada. Os pedidos já importados continuam no Nutra.', AP_PATHS);
}

export async function linkAfterpayPersonAction(_: ActionState, f: FormData): Promise<ActionState> {
  const code = String(f.get('code') ?? '');
  const user = String(f.get('userId') ?? '') || null;
  return act(async (tx, ctx) => { await linkAfterpayPerson(tx, ctx.org.organizationId, code, user); },
    user ? 'Ligado: os pedidos dessa pessoa passam a contar para o vendedor.' : 'Desligado.', [...AP_PATHS, '/vendas']);
}

const FOCUS_PATHS = ['/admin/integracoes', '/admin/integracoes/invoices', '/financeiro/notas'];
export async function saveFocusAction(_: ActionState, f: FormData): Promise<ActionState> {
  const env = f.get('environment') === 'producao' ? 'producao' : 'homologacao';
  const token = String(f.get('token') ?? '');
  return act((tx, ctx) => focusSave(tx, ctx.org.organizationId, env, token),
    env === 'producao' ? 'Token de produção salvo: as notas emitidas agora valem de verdade.' : 'Token de homologação salvo: emita uma nota de teste em Notas fiscais.', FOCUS_PATHS);
}
export async function disconnectFocusAction(): Promise<ActionState> {
  return act((tx, ctx) => focusDisconnect(tx, ctx.org.organizationId), 'Focus NFe desconectada. As notas já emitidas continuam registradas.', FOCUS_PATHS);
}

const L123_PATHS = ['/admin/integracoes', '/admin/integracoes/log123'];
/** Chave da 123log: vai direto para o Vault e é testada na hora com uma leitura real (ofertas e estoque). */
export async function saveLog123Action(_: ActionState, f: FormData): Promise<ActionState> {
  const token = String(f.get('token') ?? '');
  const saved = await act(async (tx, ctx) => { await log123Save(tx, ctx.org.organizationId, token); return ctx.org.organizationId; }, 'Chave salva.');
  return saved?.ok ? testLog123() : saved;
}
export async function refreshLog123Action(): Promise<ActionState> { return testLog123(); }
async function testLog123(): Promise<ActionState> {
  const org = (await requirePermission('integrations.manage')).org.organizationId;
  await syncLog123(serviceRun, fetch, { org, catalog: true, max: 0, budgetMs: 25_000 }).catch((e) => console.error('[123log]', (e as Error).name));
  const st = await asCurrentUser((tx) => log123Status(tx, org));
  if (st.lastError || !st.lastOkAt) return { ok: false, message: st.lastError ?? 'A 123log ainda não respondeu; o Nutra tenta de novo sozinho em 1 minuto.' };
  return act(async () => undefined, `Tudo em dia: pedidos, ofertas e estoque lidos da 123log${st.imported ? ` (${st.imported} pedido(s) de lá no Nutra)` : ''}.`, [...L123_PATHS, '/estoque', '/pedidos', '/rastreamento']);
}
export async function saveLog123OptionsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const autoSend = f.get('autoSend') === 'on';
  return act((tx, ctx) => log123Options(tx, ctx.org.organizationId, { afterPay: f.get('afterPay') === 'on', autoSend }),
    autoSend ? 'Salvo: os próximos pedidos confirmados vão sozinhos para a 123log.' : 'Salvo: os pedidos só vão pelo botão.', L123_PATHS);
}
export async function mapLog123Action(_: ActionState, f: FormData): Promise<ActionState> {
  return act((tx, ctx) => log123Map(tx, ctx.org.organizationId, String(f.get('kind') ?? ''), String(f.get('id') ?? ''), String(f.get('code') ?? '') || null), 'Ligação salva.', [...L123_PATHS, '/estoque']);
}
export async function disconnectLog123Action(): Promise<ActionState> {
  return act((tx, ctx) => log123Disconnect(tx, ctx.org.organizationId), '123log desconectada. Os pedidos já enviados seguem por lá, mas o rastreio para de atualizar no Nutra.', L123_PATHS);
}

const ZIVE_PATHS = ['/admin/integracoes', '/admin/integracoes/zivechatz', '/atendimentos'];
/** Chave manual da ZiveChatz: testada na hora com uma leitura real e guardada no Vault. Nunca volta para a tela. */
export async function saveZiveKeyAction(_: ActionState, f: FormData): Promise<ActionState> {
  const ctx = await requirePermission('integrations.manage');
  if (ctx.org.isDemo) return { ok: false, message: 'A organização de demonstração não se conecta a contas reais.' };
  const key = zivechatz.readKey(String(f.get('key') ?? ''));
  if (!key) return { ok: false, message: 'Isso não parece a chave. Na ZiveChatz, clique em Copiar ao lado da chave e cole aqui.' };
  const tokens = zivechatz.manualTokens(key);
  try {
    const connections = await (await new zivechatz.ZiveClient(key, ziveBase()).start()).connections();
    if (!connections.length) return { ok: false, message: 'Essa conta não vê nenhum WhatsApp na ZiveChatz.' };
    return act((tx, c) => ziveStore(tx, c.org.organizationId, { clientId: zivechatz.MANUAL, redirect: zivechatz.MANUAL, tokens, connections }), 'Chave aceita. Confira abaixo de quem são as conversas.', ZIVE_PATHS);
  } catch (e) {
    const z = e instanceof zivechatz.ZiveError ? e : null;
    console.error('[zivechatz chave]', z ? z.detail || z.message : (e as Error).name);
    return { ok: false, message: z?.login ? 'A ZiveChatz não reconheceu essa chave. Gere outra lá e cole de novo.' : z?.message ?? 'Não foi possível testar a chave. Tente de novo.' };
  }
}
export async function chooseZiveAction(_: ActionState, f: FormData): Promise<ActionState> {
  const saved = await act((tx, ctx) => ziveChoose(tx, ctx.org.organizationId, fields(f)), 'Salvo.', ZIVE_PATHS);
  return saved?.ok ? refreshZiveAction() : saved;
}
export async function funnelEndZiveAction(_: ActionState, f: FormData): Promise<ActionState> {
  return act((tx, ctx) => ziveFunnelEnd(tx, ctx.org.organizationId, String(f.get('text') ?? '')), 'Salvo. As marcas foram refeitas em todas as conversas.', [...ZIVE_PATHS, '/tempo-real']);
}
export async function refreshZiveAction(): Promise<ActionState> {
  const org = (await requirePermission('integrations.manage')).org.organizationId;
  await syncZive(serviceRun, { org, base: ziveBase(), calls: 25, ms: 20_000 }).catch((e) => console.error('[zivechatz]', (e as Error).name));
  const st = await asCurrentUser((tx) => ziveStatus(tx, org));
  if (!st || st.lastError || !st.lastOkAt) return { ok: false, message: st?.lastError ?? 'A primeira leitura ainda está em andamento; as conversas entram sozinhas em alguns minutos.' };
  return act(async () => undefined, st.pending || !st.historyDone ? `${st.conversations} conversa(s) no Nutra; o restante entra sozinho nos próximos minutos.` : `Tudo em dia: ${st.conversations} conversa(s) no Nutra.`, ZIVE_PATHS);
}
export async function disconnectZiveAction(_: ActionState, f: FormData): Promise<ActionState> {
  const org = (await requirePermission('integrations.manage')).org.organizationId;
  const erase = f.get('erase') === 'on';
  const old = await serviceRun((tx) => ziveTokens(tx, org)).catch(() => null);
  const r = await act((tx) => ziveDisconnect(tx, org, erase), erase ? 'ZiveChatz desconectada e conversas apagadas do Nutra. Remova também a chave na ZiveChatz.' : 'ZiveChatz desconectada. As conversas que já vieram continuam no Nutra. Remova também a chave na ZiveChatz.', ZIVE_PATHS);
  if (r?.ok && old) await zivechatz.revoke(old.clientId, JSON.parse(old.tokens) as zivechatz.ZiveTokens, ziveBase()).catch(() => undefined);
  return r;
}
