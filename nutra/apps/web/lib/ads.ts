import 'server-only';
import { getDb, withService, type Tx } from '@nutra/database';
import {
  adAccountsDiscovered, adAppCredentials, adLoginFailed, adLoginToken, adSyncClaim, adSyncFailed, adSyncRelease, adSyncTargets, getAdAccount, storeAdCampaignStatus, storeAdSync, storeAdFx, type AdProvider,
} from '@nutra/domain';
import { AdsApiError, googleAds, metaAds, ptax } from '@nutra/integrations';
import { businessDate } from '@nutra/shared';
import { adsEnv } from './env';

/**
 * Orquestração da conexão com Meta Ads / Google Ads. As chamadas HTTP acontecem FORA das transações
 * do banco (lê o token cifrado → fala com a plataforma → grava o resultado).
 */

export type Runner = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

export type AdsConfig = {
  meta: metaAds.MetaApp | null;
  google: googleAds.GoogleApp | null;
  source: { meta: 'platform' | 'env' | null; google: 'platform' | 'env' | null };
};

/**
 * Credenciais do app de cada plataforma: primeiro o app da plataforma ativado pelo administrador
 * (Marketing › Conexões), senão as variáveis da Vercel. O mesmo app vale para todas as empresas,
 * que só fazem login (estilo UTMify). A chave nunca vai para o navegador.
 */
export async function adsConfig(run: Runner, org: string): Promise<AdsConfig> {
  const env = adsEnv();
  const [m, g] = await run((tx) => Promise.all([adAppCredentials(tx, org, 'meta'), adAppCredentials(tx, org, 'google')]));
  const meta = m ? { appId: m.appId, appSecret: m.secret, version: metaAds.META_VERSION(env.meta?.version) }
    : env.meta ? { appId: env.meta.appId, appSecret: env.meta.appSecret, version: metaAds.META_VERSION(env.meta.version) } : null;
  const google = g ? { clientId: g.appId, clientSecret: g.secret, developerToken: g.developerToken ?? env.google?.developerToken ?? null, version: googleAds.GOOGLE_VERSION(env.google?.version) }
    : env.google ? { clientId: env.google.clientId, clientSecret: env.google.clientSecret, developerToken: env.google.developerToken, version: googleAds.GOOGLE_VERSION(env.google.version) } : null;
  return { meta, google, source: { meta: m ? 'platform' : env.meta ? 'env' : null, google: g ? 'platform' : env.google ? 'env' : null } };
}

/** Quais plataformas já podem mostrar o botão de conectar (só leitura: serve para qualquer usuário). */
export function adsReady(apps: { provider: AdProvider }[]): Record<AdProvider, 'platform' | 'env' | null> {
  const env = adsEnv();
  const has = (p: AdProvider) => apps.some((a) => a.provider === p);
  return { meta: has('meta') ? 'platform' : env.meta ? 'env' : null, google: has('google') ? 'platform' : env.google ? 'env' : null };
}

/** Testa o par ID + chave secreta na plataforma; devolve o nome do app (Meta) quando a plataforma informa. */
export async function checkAdApp(provider: AdProvider, appId: string, secret: string): Promise<string | null> {
  if (provider === 'meta') return (await metaAds.metaAppCheck(appId, secret, metaAds.META_VERSION(adsEnv().meta?.version))).name;
  await googleAds.googleClientCheck(appId, secret);
  return null;
}

const errText = (e: unknown) => (e instanceof AdsApiError ? e.message : 'Falha inesperada ao falar com a plataforma.');
const errDetail = (e: unknown) => (e instanceof AdsApiError ? `${e.message} (${e.detail})` : String((e as Error)?.message ?? e)).replace(/access_token=[^&\s"]+/g, 'access_token=…');

/** Lista as contas que o login enxerga e grava (é o teste real da conexão). */
export async function discoverAccounts(run: Runner, org: string, loginId: string, provider: AdProvider): Promise<{ ok: boolean; message: string }> {
  const c = await adsConfig(run, org);
  try {
    const secret = await run((tx) => adLoginToken(tx, org, loginId));
    let list;
    if (provider === 'meta') {
      if (!c.meta) return { ok: false, message: 'A conexão com a Meta ainda está em liberação pela Renowa.' };
      list = await metaAds.metaListAccounts(c.meta, secret);
    } else {
      if (!c.google) return { ok: false, message: 'A conexão com o Google ainda está em liberação pela Renowa.' };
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
/**
 * quick: só hoje e ontem (a cada minuto); senão 30 dias (90 na primeira vez).
 * quiet: limite de consultas da Meta não vira erro na tela (a próxima tentativa é no minuto seguinte).
 */
export async function syncAccount(run: Runner, org: string, accountId: string, opts: { quick?: boolean; quiet?: boolean } = {}): Promise<{ ok: boolean; message: string }> {
  const c = await adsConfig(run, org);
  const acc = await run((tx) => getAdAccount(tx, org, accountId));
  if (!acc) return { ok: false, message: 'Conta não encontrada.' };
  if (!acc.loginId) return { ok: false, message: 'Essa conta não tem mais um login conectado. Conecte de novo.' };
  const to = businessDate(new Date());
  const from = shift(to, opts.quick && acc.lastSyncedAt ? -1 : acc.lastSyncedAt ? -29 : -89);
  const quick = from === shift(to, -1);
  try {
    const secret = await run((tx) => adLoginToken(tx, org, acc.loginId!));
    let res;
    if (acc.provider === 'meta') {
      if (!c.meta) return { ok: false, message: 'A conexão com a Meta ainda está em liberação pela Renowa.' };
      res = await metaAds.metaDaily(c.meta, secret, acc.externalId, from, to, fetch, { quick });
    } else {
      if (!c.google) return { ok: false, message: 'A conexão com o Google ainda está em liberação pela Renowa.' };
      res = await googleAds.googleDaily(c.google, await googleAds.googleAccessToken(c.google, secret), acc.externalId, acc.managerId, from, to);
    }
    const currency = res.currency ?? acc.currency;
    // Conta em outra moeda (ex.: USD): o gasto de cada dia vira reais pela PTAX de venda daquele dia (Banco Central) + IOF.
    const foreign = currency && currency !== 'BRL' ? currency : null;
    const rates = foreign ? await ptax.ptaxDailyRates(foreign, from, to, fetch, acc.provider) : [];
    const rateOf = new Map(rates.map((r) => [r.day, r.rate]));
    const rows = foreign ? res.rows.map((r) => ({ ...r, spendCents: ptax.convertCents(r.spendCents, rateOf.get(r.day)!) })) : res.rows;
    const n = await run((tx) => storeAdSync(tx, org, accountId, from, to, rows, currency));
    if (foreign) await run((tx) => storeAdFx(tx, org, accountId, foreign, rates, ptax.IOF_BP));
    // lista vazia também vale: todas as campanhas foram excluídas ou arquivadas
    if (res.campaigns) await run((tx) => storeAdCampaignStatus(tx, org, accountId, res.campaigns!));
    if (!res.rows.length && res.emptyReason) {
      // importação feita, mas sem gasto: guarda o motivo para aparecer na conta em Conexões
      await run((tx) => adSyncFailed(tx, org, accountId, res.emptyReason!));
      return { ok: true, message: res.emptyReason };
    }
    return { ok: true, message: `Importado: ${n} dia(s) de campanha entre ${from.split('-').reverse().join('/')} e ${to.split('-').reverse().join('/')}.` };
  } catch (e) {
    console.error('[ads sync]', acc.provider, errDetail(e));
    const limited = e instanceof AdsApiError && /limitou/.test(e.message);
    if (!(opts.quiet && limited)) await run((tx) => adSyncFailed(tx, org, accountId, errText(e)));
    if (e instanceof AdsApiError && /expirou|removido|app anterior/.test(e.message)) await run((tx) => adLoginFailed(tx, org, acc.loginId!, e.message));
    return { ok: false, message: errText(e) };
  }
}

/** Importa várias contas em sequência (após escolher as contas). */
export async function syncMany(run: Runner, org: string, accountIds: string[]): Promise<{ ok: number; errors: string[] }> {
  let ok = 0; const errors: string[] = [];
  for (const id of accountIds.slice(0, 50)) { const r = await syncAccount(run, org, id); if (r.ok) ok++; else errors.push(r.message); }
  return { ok, errors };
}

/** A cada minuto (pg_cron → /api/cron/ads-tick): importa as contas reservadas pelo banco; cada conta no máximo 1x por minuto. */
export async function syncTick(): Promise<{ accounts: number; ok: number }> {
  const db = getDb();
  const service: Runner = (fn) => withService(db, fn);
  const due = await service((tx) => adSyncClaim(tx, 20));
  let ok = 0;
  for (const d of due) {
    const r = await syncAccount(service, d.organizationId, d.accountId, { quick: !d.full, quiet: true });
    if (r.ok) ok++; else await service((tx) => adSyncRelease(tx, d.accountId));
  }
  return { accounts: due.length, ok };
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
