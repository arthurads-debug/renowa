import 'server-only';
import { getDb, withService, type Tx } from '@nutra/database';
import {
  adAccountsDiscovered, adLoginFailed, adLoginToken, adSyncFailed, adSyncTargets, getAdAccount, storeAdSync, type AdProvider,
} from '@nutra/domain';
import { AdsApiError, googleAds, metaAds } from '@nutra/integrations';
import { businessDate } from '@nutra/shared';
import { adsEnv } from './env';

/**
 * Orquestração da conexão com Meta Ads / Google Ads. As chamadas HTTP acontecem FORA das transações
 * do banco (lê o token cifrado → fala com a plataforma → grava o resultado).
 */

export type Runner = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

export function adsConfig() {
  const env = adsEnv();
  return {
    meta: env.meta ? { appId: env.meta.appId, appSecret: env.meta.appSecret, version: metaAds.META_VERSION(env.meta.version) } : null,
    google: env.google ? { clientId: env.google.clientId, clientSecret: env.google.clientSecret, developerToken: env.google.developerToken, version: googleAds.GOOGLE_VERSION(env.google.version) } : null,
    cronSecret: env.cronSecret,
  };
}

/** O que falta para cada plataforma (nomes de variáveis, nunca valores). */
export function adsMissing(provider: AdProvider): string[] {
  const c = adsConfig(); const miss: string[] = [];
  if (provider === 'meta' && !c.meta) miss.push('META_APP_ID', 'META_APP_SECRET');
  if (provider === 'google' && !c.google) miss.push('GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET');
  return miss;
}

const errText = (e: unknown) => (e instanceof AdsApiError ? e.message : 'Falha inesperada ao falar com a plataforma.');
const errDetail = (e: unknown) => (e instanceof AdsApiError ? `${e.message} (${e.detail})` : String((e as Error)?.message ?? e)).replace(/access_token=[^&\s"]+/g, 'access_token=…');

/** Lista as contas que o login enxerga e grava (é o teste real da conexão). */
export async function discoverAccounts(run: Runner, org: string, loginId: string, provider: AdProvider): Promise<{ ok: boolean; message: string }> {
  const c = adsConfig();
  try {
    const secret = await run((tx) => adLoginToken(tx, org, loginId));
    let list;
    if (provider === 'meta') {
      if (!c.meta) return { ok: false, message: 'Aguardando credenciais: META_APP_ID e META_APP_SECRET.' };
      list = await metaAds.metaListAccounts(c.meta, secret);
    } else {
      if (!c.google) return { ok: false, message: 'Aguardando credenciais: GOOGLE_ADS_CLIENT_ID e GOOGLE_ADS_CLIENT_SECRET.' };
      list = await googleAds.googleListAccounts(c.google, await googleAds.googleAccessToken(c.google, secret));
    }
    const n = await run((tx) => adAccountsDiscovered(tx, org, loginId, list));
    return { ok: true, message: n ? `${n} conta(s) de anúncio encontrada(s). Escolha quais importar.` : 'Conectado, mas esse login não enxerga nenhuma conta de anúncio.' };
  } catch (e) {
    console.error('[ads discover]', provider, errDetail(e));
    await run((tx) => adLoginFailed(tx, org, loginId, errText(e)));
    return { ok: false, message: errText(e) };
  }
}

const shift = (day: string, days: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

/** Importa o investimento diário de uma conta: 90 dias na primeira vez, depois os últimos 30 (a plataforma ainda ajusta dias recentes). */
export async function syncAccount(run: Runner, org: string, accountId: string): Promise<{ ok: boolean; message: string }> {
  const c = adsConfig();
  const acc = await run((tx) => getAdAccount(tx, org, accountId));
  if (!acc) return { ok: false, message: 'Conta não encontrada.' };
  if (!acc.loginId) return { ok: false, message: 'Essa conta não tem mais um login conectado. Conecte de novo.' };
  const to = businessDate(new Date());
  const from = shift(to, acc.lastSyncedAt ? -29 : -89);
  try {
    const secret = await run((tx) => adLoginToken(tx, org, acc.loginId!));
    let res;
    if (acc.provider === 'meta') {
      if (!c.meta) return { ok: false, message: 'Aguardando credenciais: META_APP_ID e META_APP_SECRET.' };
      res = await metaAds.metaDaily(c.meta, secret, acc.externalId, from, to);
    } else {
      if (!c.google) return { ok: false, message: 'Aguardando credenciais: GOOGLE_ADS_CLIENT_ID e GOOGLE_ADS_CLIENT_SECRET.' };
      res = await googleAds.googleDaily(c.google, await googleAds.googleAccessToken(c.google, secret), acc.externalId, acc.managerId, from, to);
    }
    const currency = res.currency ?? acc.currency;
    if (currency && currency !== 'BRL') {
      await run((tx) => adSyncFailed(tx, org, accountId, `A conta usa ${currency}. Só contas em reais (BRL) entram no investimento.`));
      return { ok: false, message: `A conta usa ${currency}; só contas em reais são importadas.` };
    }
    const n = await run((tx) => storeAdSync(tx, org, accountId, from, to, res.rows, currency));
    return { ok: true, message: `Importado: ${n} dia(s) de campanha entre ${from.split('-').reverse().join('/')} e ${to.split('-').reverse().join('/')}.` };
  } catch (e) {
    console.error('[ads sync]', acc.provider, errDetail(e));
    await run((tx) => adSyncFailed(tx, org, accountId, errText(e)));
    if (e instanceof AdsApiError && /expirou|removido/.test(e.message)) await run((tx) => adLoginFailed(tx, org, acc.loginId!, e.message));
    return { ok: false, message: errText(e) };
  }
}

/** Importa várias contas em sequência (após escolher as contas). */
export async function syncMany(run: Runner, org: string, accountIds: string[]): Promise<{ ok: number; errors: string[] }> {
  let ok = 0; const errors: string[] = [];
  for (const id of accountIds.slice(0, 50)) { const r = await syncAccount(run, org, id); if (r.ok) ok++; else errors.push(r.message); }
  return { ok, errors };
}

/** Rotina diária de todas as contas ativas (somente serviço). minAgeHours evita repetir conta importada há pouco. */
export async function syncAll(minAgeHours = 0): Promise<{ accounts: number; ok: number }> {
  const db = getDb();
  const service: Runner = (fn) => withService(db, fn);
  const targets = await service((tx) => adSyncTargets(tx, minAgeHours));
  let ok = 0;
  for (const t of targets) if ((await syncAccount(service, t.organizationId, t.accountId)).ok) ok++;
  return { accounts: targets.length, ok };
}
