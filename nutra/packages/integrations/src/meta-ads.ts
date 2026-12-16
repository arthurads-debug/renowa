/**
 * Meta Marketing API (documentação oficial lida em 2026-12-03, ver INTEGRATIONS.md).
 * - Login manual: https://www.facebook.com/{v}/dialog/oauth (client_id, redirect_uri, state, scope, response_type=code)
 * - Código → token: GET graph.facebook.com/{v}/oauth/access_token (client_id, redirect_uri, client_secret, code)
 * - Token de longa duração (~60 dias): grant_type=fb_exchange_token
 * - appsecret_proof = HMAC-SHA256(app secret, access token) em hex
 * - Insights: GET /act_{id}/insights level=ad (enum ad|adset|campaign|account), time_increment=1, time_range {since, until} (inclusivo);
 *   campos ad_id, ad_name, adset_id, adset_name, campaign_id, campaign_name (reference/ad-account/insights, lida em 2026-12-06);
 *   spend é texto decimal na moeda da conta (account_currency).
 */
import { createHmac } from 'node:crypto';
import { AdsApiError, decimalToCents, toInt, type AdAccountInfo, type AdCampaignStatus, type AdDailyResult } from './ads';

export const META_VERSION = (v?: string | null) => (v && /^v\d{2}\.0$/.test(v) ? v : 'v26.0');
export const META_SCOPES = ['ads_read'];
const GRAPH = (v: string) => `https://graph.facebook.com/${v}`;

export interface MetaApp { appId: string; appSecret: string; version: string }

export function metaAuthUrl(app: MetaApp, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ client_id: app.appId, redirect_uri: redirectUri, state, response_type: 'code', scope: META_SCOPES.join(','), auth_type: 'rerequest' });
  return `https://www.facebook.com/${app.version}/dialog/oauth?${q}`;
}

const proof = (token: string, secret: string) => createHmac('sha256', secret).update(token).digest('hex');

async function json(res: Response): Promise<Record<string, unknown>> {
  const t = await res.text();
  try { return JSON.parse(t) as Record<string, unknown>; } catch { return { raw: t.slice(0, 300) }; }
}

function fail(status: number, body: Record<string, unknown>): never {
  const e = (body.error ?? {}) as Record<string, unknown>;
  const code = Number(e.code ?? 0);
  // appsecret_proof inválido: o login foi feito com outro app da plataforma (ex.: o app foi trocado). Esperar não resolve.
  const otherApp = code === 100 && /appsecret_proof/i.test(String(e.message ?? ''));
  const msg = code === 190 ? 'O login do Facebook expirou ou foi removido. Conecte de novo.'
    : otherApp ? 'Este login do Facebook foi feito com o app anterior da plataforma. Clique em "Conectar com o Facebook" e entre de novo.'
    : code === 200 || code === 10 ? 'O login do Facebook não tem permissão para ler os anúncios (ads_read). Conecte de novo e aceite as permissões.'
    : [4, 17, 32, 613, 80000, 80004].includes(code) ? 'A Meta limitou as consultas por agora. A sincronização tenta de novo mais tarde.'
    : 'A Meta não respondeu como esperado. Tente de novo em alguns minutos.';
  throw new AdsApiError('meta', msg, status, `code ${code}: ${String(e.message ?? body.raw ?? '').slice(0, 300)}`);
}

/** Troca o código por um token de longa duração. */
export async function metaExchangeCode(app: MetaApp, redirectUri: string, code: string, f: typeof fetch = fetch) {
  const r1 = await f(`${GRAPH(app.version)}/oauth/access_token?${new URLSearchParams({ client_id: app.appId, redirect_uri: redirectUri, client_secret: app.appSecret, code })}`);
  const short = await json(r1);
  if (!r1.ok || typeof short.access_token !== 'string') fail(r1.status, short);
  const r2 = await f(`${GRAPH(app.version)}/oauth/access_token?${new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: app.appId, client_secret: app.appSecret, fb_exchange_token: short.access_token as string })}`);
  const long = await json(r2);
  const token = r2.ok && typeof long.access_token === 'string' ? long.access_token : (short.access_token as string);
  const exp = Number((r2.ok ? long.expires_in : short.expires_in) ?? 0);
  const me = await metaGet(app, token, 'me', { fields: 'id,name' }, f);
  return { token, expiresAt: exp > 0 ? new Date(Date.now() + exp * 1000) : null, userId: String(me.id ?? ''), name: String(me.name ?? 'Facebook') };
}

async function metaGet(app: MetaApp, token: string, path: string, params: Record<string, string>, f: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const q = new URLSearchParams({ ...params, appsecret_proof: proof(token, app.appSecret) });
  const res = await f(`${GRAPH(app.version)}/${path}?${q}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(25_000) });
  const body = await json(res);
  if (!res.ok) fail(res.status, body);
  return body;
}

/** Percorre as páginas (paging.next) até o limite. */
async function metaList(app: MetaApp, token: string, path: string, params: Record<string, string>, f: typeof fetch = fetch, max = 200): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let body = await metaGet(app, token, path, params, f);
  for (let page = 0; page < max; page++) {
    out.push(...((body.data as Record<string, unknown>[]) ?? []));
    const next = ((body.paging ?? {}) as Record<string, unknown>).next;
    const after = (((body.paging ?? {}) as Record<string, unknown>).cursors as Record<string, unknown> | undefined)?.after;
    if (!next || typeof after !== 'string') break;
    body = await metaGet(app, token, path, { ...params, after }, f);
  }
  return out;
}

const STATUS: Record<number, string> = { 1: 'Ativa', 2: 'Desativada', 3: 'Pagamento pendente', 7: 'Em análise', 9: 'Período de carência', 100: 'Encerramento pendente', 101: 'Encerrada' };

export async function metaListAccounts(app: MetaApp, token: string, f: typeof fetch = fetch): Promise<AdAccountInfo[]> {
  const rows = await metaList(app, token, 'me/adaccounts', { fields: 'account_id,name,currency,account_status', limit: '200' }, f, 10);
  return rows.filter((a) => /^\d+$/.test(String(a.account_id ?? ''))).map((a) => ({
    id: `act_${a.account_id}`, name: String(a.name ?? `Conta ${a.account_id}`), currency: typeof a.currency === 'string' ? a.currency : null,
    status: STATUS[Number(a.account_status)] ?? null,
  }));
}

/** inline_link_clicks: cliques no link (reference/ad-account/insights, lida em 2026-12-10) */
const INSIGHT_FIELDS = 'campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,clicks,inline_link_clicks,actions,account_currency,date_start';
/** reference/ads-action-stats (lida em 2026-12-10): "Messaging Conversations Started", janela padrão 7d_click + 1d_view. */
export const META_CONVERSATION_ACTION = 'onsite_conversion.messaging_conversation_started_7d';

/** Conversas iniciadas na lista `actions` ([{action_type, value}], value é texto numérico). */
export function metaConversations(actions: unknown): number {
  if (!Array.isArray(actions)) return 0;
  const a = actions.find((x) => x && typeof x === 'object' && (x as Record<string, unknown>).action_type === META_CONVERSATION_ACTION) as Record<string, unknown> | undefined;
  return a ? toInt(a.value) : 0;
}

function toDailyRows(rows: Record<string, unknown>[]) {
  return rows.filter((r) => r.campaign_id && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date_start))).map((r) => ({
    day: String(r.date_start), campaignId: String(r.campaign_id), campaignName: String(r.campaign_name ?? r.campaign_id),
    spendCents: decimalToCents(r.spend), impressions: toInt(r.impressions), clicks: toInt(r.clicks), linkClicks: toInt(r.inline_link_clicks), conversations: metaConversations(r.actions),
    adId: r.ad_id ? String(r.ad_id) : null, adName: r.ad_name ? String(r.ad_name) : null,
    adsetId: r.adset_id ? String(r.adset_id) : null, adsetName: r.adset_name ? String(r.adset_name) : null,
  }));
}

const br = (d: string) => d.split('-').reverse().join('/');

/**
 * Gasto diário por anúncio. Se a Meta não devolver nada por anúncio, pede de novo por campanha; se ainda vier vazio,
 * consulta o gasto mensal da conta inteira (level=account, date_preset=maximum, time_increment=monthly) só para explicar o motivo.
 */
/**
 * use_unified_attribution_setting=true: usa a atribuição de cada conjunto, a mesma do Gerenciador de Anúncios
 * (reference/ad-account/insights, lida em 2026-12-10). Sem isso a API usa 7d_click + 1d_view e as conversas não batem.
 */
const UNIFIED = { use_unified_attribution_setting: 'true' };

export async function metaDaily(app: MetaApp, token: string, accountId: string, from: string, to: string, f: typeof fetch = fetch,
  opts: { quick?: boolean } = {}): Promise<AdDailyResult> {
  const id = accountId.startsWith('act_') ? accountId : `act_${accountId}`;
  const time_range = JSON.stringify({ since: from, until: to });
  let raw = await metaList(app, token, `${id}/insights`, { level: 'ad', time_increment: '1', time_range, fields: INSIGHT_FIELDS, limit: '500', ...UNIFIED }, f);
  // rápido (a cada minuto): sem consultas extras quando ainda não houve entrega hoje
  if (!toDailyRows(raw).length && !opts.quick) {
    raw = await metaList(app, token, `${id}/insights`, {
      level: 'campaign', time_increment: '1', time_range, fields: 'campaign_id,campaign_name,spend,impressions,clicks,inline_link_clicks,actions,account_currency,date_start', limit: '500', ...UNIFIED }, f);
  }
  const rows = toDailyRows(raw);
  const first = raw.find((r) => typeof r.account_currency === 'string');
  let emptyReason: string | null = null;
  if (!rows.length && !opts.quick) {
    const months = (await metaList(app, token, `${id}/insights`, { level: 'account', date_preset: 'maximum', time_increment: 'monthly', fields: 'spend,date_start,date_stop', limit: '100' }, f, 5))
      .filter((m) => decimalToCents(m.spend) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(String(m.date_stop)))
      .sort((a, b) => String(b.date_stop).localeCompare(String(a.date_stop)));
    const last = months[0];
    emptyReason = !last
      ? 'A Meta não mostra nenhum gasto nesta conta para o login conectado. Confira no Gerenciador de Anúncios se é a conta certa e se esse login vê as campanhas.'
      : String(last.date_stop) < from
        ? `A Meta não mostra gasto entre ${br(from)} e ${br(to)}. O último gasto desta conta foi no mês que termina em ${br(String(last.date_stop))}.`
        : `A Meta mostra gasto nesta conta até ${br(String(last.date_stop))}, mas não devolveu o detalhe por dia. Tente importar de novo em alguns minutos.`;
  }
  return { currency: first ? String(first.account_currency) : null, rows, emptyReason, campaigns: await metaCampaignStatus(app, token, id, f) };
}

/**
 * Status de cada campanha (GET act_X/campaigns, fields effective_status; reference/ad-account/campaigns e
 * reference/ad-campaign-group, lidas em 2026-12-10). Sem filtro a Meta devolve as não arquivadas nem apagadas.
 */
export async function metaCampaignStatus(app: MetaApp, token: string, accountId: string, f: typeof fetch = fetch): Promise<AdCampaignStatus[]> {
  const id = accountId.startsWith('act_') ? accountId : `act_${accountId}`;
  const rows = await metaList(app, token, `${id}/campaigns`, { fields: 'id,name,effective_status', limit: '200' }, f, 10);
  return rows.filter((r) => /^[A-Za-z0-9_-]{1,40}$/.test(String(r.id ?? ''))).map((r) => ({
    id: String(r.id), name: String(r.name ?? r.id), status: typeof r.effective_status === 'string' ? r.effective_status : null,
  }));
}

/**
 * Teste do app (ID + chave secreta): pede o token do app (grant_type=client_credentials) e lê o nome do app.
 * Documentação: facebook-login/guides/access-tokens › App Access Tokens; graph-api/reference/application (lidas em 2026-12-03).
 */
export async function metaAppCheck(appId: string, appSecret: string, version: string, f: typeof fetch = fetch): Promise<{ name: string | null }> {
  const r1 = await f(`${GRAPH(version)}/oauth/access_token?${new URLSearchParams({ client_id: appId, client_secret: appSecret, grant_type: 'client_credentials' })}`, { signal: AbortSignal.timeout(20_000) });
  const t = await json(r1);
  if (!r1.ok || typeof t.access_token !== 'string') {
    throw new AdsApiError('meta', 'A Meta recusou esse ID e chave secreta. Confira em Configurações do app › Básico (clique em Mostrar na chave secreta).', r1.status, `code ${String(((t.error ?? {}) as Record<string, unknown>).code ?? '')}`);
  }
  const r2 = await f(`${GRAPH(version)}/${encodeURIComponent(appId)}?${new URLSearchParams({ fields: 'name', access_token: t.access_token })}`, { signal: AbortSignal.timeout(20_000) });
  const app = await json(r2);
  return { name: r2.ok && typeof app.name === 'string' ? app.name : null };
}
