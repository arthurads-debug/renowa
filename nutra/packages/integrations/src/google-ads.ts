/**
 * Google Ads API REST (documentação oficial lida em 2026-12-03, ver INTEGRATIONS.md).
 * - OAuth web server: accounts.google.com/o/oauth2/v2/auth (access_type=offline, prompt=consent) → oauth2.googleapis.com/token
 * - Escopo: https://www.googleapis.com/auth/adwords
 * - customers:listAccessibleCustomers → resourceNames "customers/{id}" (sem login-customer-id)
 * - POST customers/{id}/googleAds:search {query, pageToken} → results, nextPageToken
 * - login-customer-id = gerente (MCC) quando o acesso à conta é pelo gerente
 * - developer-token: opcional e ignorado desde 09/09/2026 (o acesso é do projeto do Google Cloud); enviado se existir
 */
import { AdsApiError, microsToCents, toInt, type AdAccountInfo, type AdDailyResult } from './ads';

export const GOOGLE_VERSION = (v?: string | null) => (v && /^v\d{2}$/.test(v) ? v : 'v26');
export const GOOGLE_SCOPES = ['https://www.googleapis.com/auth/adwords'];

export interface GoogleApp { clientId: string; clientSecret: string; developerToken: string | null; version: string }

export function googleAuthUrl(app: GoogleApp, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ client_id: app.clientId, redirect_uri: redirectUri, state, response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '), access_type: 'offline', prompt: 'select_account consent' });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function json(res: Response): Promise<Record<string, unknown>> {
  const t = await res.text();
  try { return JSON.parse(t) as Record<string, unknown>; } catch { return { raw: t.slice(0, 300) }; }
}

export function explainGoogle(detail: string): string {
  if (/invalid_grant/i.test(detail)) return 'O login do Google expirou ou foi removido. Conecte de novo.';
  if (/CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION|DEVELOPER_TOKEN_NOT_APPROVED|only approved for use with test accounts/i.test(detail))
    return 'O projeto do Google Cloud ainda tem acesso só a contas de teste. Peça o acesso "Explorer" na página da Google Ads API no Cloud Console.';
  if (/SCOPE_INSUFFICIENT|insufficient authentication scopes/i.test(detail)) return 'O login foi feito sem a permissão do Google Ads. Conecte de novo e aceite a permissão.';
  if (/USER_PERMISSION_DENIED|NOT_ADS_USER|CUSTOMER_NOT_FOUND/i.test(detail)) return 'Esse login do Google não tem acesso a essa conta de anúncios.';
  if (/CUSTOMER_NOT_ENABLED/i.test(detail)) return 'A conta de anúncios está cancelada ou ainda não foi ativada.';
  if (/RESOURCE_EXHAUSTED|RATE_EXCEEDED/i.test(detail)) return 'O Google limitou as consultas por agora. A sincronização tenta de novo mais tarde.';
  return 'O Google não respondeu como esperado. Tente de novo em alguns minutos.';
}

function fail(status: number, body: Record<string, unknown>): never {
  const detail = JSON.stringify(body).slice(0, 600);
  throw new AdsApiError('google', explainGoogle(detail), status, detail);
}

export async function googleExchangeCode(app: GoogleApp, redirectUri: string, code: string, f: typeof fetch = fetch) {
  const res = await f('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: redirectUri }),
  });
  const tok = await json(res);
  if (!res.ok) fail(res.status, tok);
  if (typeof tok.refresh_token !== 'string') throw new AdsApiError('google', 'O Google não devolveu um acesso permanente. Conecte de novo.', 400, 'sem refresh_token');
  if (!String(tok.scope ?? '').includes('auth/adwords')) throw new AdsApiError('google', 'O login foi feito sem a permissão do Google Ads. Conecte de novo e aceite a permissão.', 400, 'escopo ausente');
  return { refreshToken: tok.refresh_token as string, accessToken: String(tok.access_token ?? '') };
}

export async function googleAccessToken(app: GoogleApp, refreshToken: string, f: typeof fetch = fetch): Promise<string> {
  const res = await f('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: app.clientId, client_secret: app.clientSecret }),
  });
  const tok = await json(res);
  if (!res.ok || typeof tok.access_token !== 'string') fail(res.status, tok);
  return tok.access_token as string;
}

const digits = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '');

function headers(app: GoogleApp, access: string, loginCustomerId?: string | null): Record<string, string> {
  const h: Record<string, string> = { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' };
  if (app.developerToken) h['developer-token'] = app.developerToken;
  if (digits(loginCustomerId)) h['login-customer-id'] = digits(loginCustomerId);
  return h;
}

export async function googleSearch(app: GoogleApp, access: string, customerId: string, query: string, loginCustomerId?: string | null, f: typeof fetch = fetch) {
  const out: Record<string, unknown>[] = [];
  let pageToken: string | undefined;
  for (let i = 0; i < 100; i++) {
    const res = await f(`https://googleads.googleapis.com/${app.version}/customers/${digits(customerId)}/googleAds:search`, {
      method: 'POST', headers: headers(app, access, loginCustomerId), body: JSON.stringify(pageToken ? { query, pageToken } : { query }), signal: AbortSignal.timeout(25_000),
    });
    const body = await json(res);
    if (!res.ok) fail(res.status, body);
    out.push(...((body.results as Record<string, unknown>[]) ?? []));
    pageToken = typeof body.nextPageToken === 'string' && body.nextPageToken ? body.nextPageToken : undefined;
    if (!pageToken) break;
  }
  return out;
}

const STATUS: Record<string, string> = { ENABLED: 'Ativa', CANCELED: 'Cancelada', SUSPENDED: 'Suspensa', CLOSED: 'Encerrada' };
type O = Record<string, unknown>;

/** Contas que o login enxerga: diretas e as que estão sob gerentes (MCC), cada uma com o gerente por onde é acessada. */
export async function googleListAccounts(app: GoogleApp, access: string, f: typeof fetch = fetch): Promise<AdAccountInfo[]> {
  const res = await f(`https://googleads.googleapis.com/${app.version}/customers:listAccessibleCustomers`, { headers: headers(app, access), signal: AbortSignal.timeout(25_000) });
  const body = await json(res);
  if (!res.ok) fail(res.status, body);
  const ids = ((body.resourceNames as string[]) ?? []).map((r) => r.split('/')[1]!).filter((x) => /^\d+$/.test(x)).slice(0, 50);
  const found = new Map<string, AdAccountInfo>();
  let lastErr: unknown = null;
  for (const id of ids) {
    try {
      const rows = await googleSearch(app, access, id,
        "SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, customer_client.currency_code, customer_client.status, customer_client.level FROM customer_client WHERE customer_client.level <= 1", id, f);
      for (const r of rows) {
        const c = (r.customerClient ?? {}) as O;
        if (c.manager) continue;
        const cid = String(c.id ?? '');
        if (!/^\d+$/.test(cid)) continue;
        const direct = cid === id;
        const prev = found.get(cid);
        if (prev && !prev.managerId) continue; // acesso direto tem preferência
        found.set(cid, { id: cid, name: String(c.descriptiveName ?? `Conta ${cid}`), currency: typeof c.currencyCode === 'string' ? c.currencyCode : null,
          status: STATUS[String(c.status)] ?? null, managerId: direct ? null : id });
      }
    } catch (e) { lastErr = e; }
  }
  if (!found.size && lastErr) throw lastErr;
  return [...found.values()];
}

export async function googleDaily(app: GoogleApp, access: string, customerId: string, managerId: string | null, from: string, to: string, f: typeof fetch = fetch): Promise<AdDailyResult> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error('período inválido');
  const [cur] = await googleSearch(app, access, customerId, 'SELECT customer.currency_code FROM customer LIMIT 1', managerId, f);
  const rows = await googleSearch(app, access, customerId,
    `SELECT segments.date, campaign.id, campaign.name, metrics.cost_micros, metrics.impressions, metrics.clicks FROM campaign WHERE segments.date BETWEEN '${from}' AND '${to}' AND metrics.impressions > 0`,
    managerId, f);
  return {
    currency: (((cur?.customer ?? {}) as O).currencyCode as string) ?? null,
    rows: rows.map((r) => {
      const c = (r.campaign ?? {}) as O; const m = (r.metrics ?? {}) as O; const s = (r.segments ?? {}) as O;
      return { day: String(s.date), campaignId: String(c.id), campaignName: String(c.name ?? c.id), spendCents: microsToCents(m.costMicros), impressions: toInt(m.impressions), clicks: toInt(m.clicks) };
    }).filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.day) && /^\d+$/.test(r.campaignId)),
  };
}

/**
 * Teste do cliente OAuth (ID + chave secreta) sem precisar de login: troca um código inválido no endpoint
 * de token. Pela RFC 6749 §5.2, cliente errado responde invalid_client; cliente certo com código inválido
 * responde invalid_grant. Qualquer outra resposta não confirma nada (lido em 2026-12-03).
 */
export async function googleClientCheck(clientId: string, clientSecret: string, f: typeof fetch = fetch): Promise<void> {
  const res = await f('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(20_000),
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code: 'nutra-teste-de-credencial', grant_type: 'authorization_code', redirect_uri: 'https://localhost/' }),
  });
  let err = '';
  try { err = String(((await res.json()) as Record<string, unknown>).error ?? ''); } catch { /* corpo não JSON */ }
  if (err === 'invalid_grant' || err === 'redirect_uri_mismatch') return;
  if (err === 'invalid_client' || err === 'unauthorized_client') {
    throw new AdsApiError('google', 'O Google recusou esse ID do cliente e chave secreta. Confira em Credenciais › ID do cliente OAuth.', res.status, err);
  }
  throw new AdsApiError('google', 'Não consegui confirmar o cliente com o Google agora. Tente de novo em alguns minutos.', res.status, err || 'sem erro');
}
