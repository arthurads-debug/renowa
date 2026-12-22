import type { Tx } from '@nutra/database';
import { adCampaignsChooseInput, adAccountToggleInput, adAppInput, adAppProviderInput, adChooseInput, adLoginInput, adPlatformLinkInput, uuid } from '@nutra/validation';
import { requirePermission } from './access';
import { forbidden, guard } from './errors';

// =====================================================================
// Fase 6 · Contas de anúncio (Meta Ads / Google Ads). As chamadas HTTP às plataformas ficam
// em @nutra/integrations; aqui só o banco (funções security definer com checagem de permissão).
// O token fica no Supabase Vault; só adLoginToken o devolve, e apenas ao servidor.
// =====================================================================

export type AdProvider = 'meta' | 'google';

export interface AdLogin { id: string; provider: AdProvider; label: string; expiresAt: Date | null; connectedAt: Date; connectedByName: string | null; accounts: number }
export interface AdAccount {
  id: string; loginId: string | null; provider: AdProvider; externalId: string; name: string; currency: string | null; managerId: string | null;
  status: string | null; enabled: boolean; available: boolean; lastSyncedAt: Date | null; lastError: string | null;
  /** 'chosen': só as campanhas marcadas contam nos relatórios. */
  campaignScope: 'all' | 'chosen';
}
export interface PlatformCampaign {
  id: string; adAccountId: string; accountName: string; provider: AdProvider; externalId: string; name: string; campaignId: string | null;
  campaignName: string | null; spendCents: number; lastDay: string | null; status: string | null;
  /** Entra nos relatórios (a conta conta todas, ou esta foi marcada). */
  counted: boolean;
}

export async function listAdLogins(tx: Tx, org: string): Promise<AdLogin[]> {
  await requirePermission(tx, org, 'marketing.read');
  const { rows } = await guard(tx.query('select * from public.ad_logins_list($1)', [org]));
  return rows.map((r) => ({ id: r.id, provider: r.provider, label: r.label, expiresAt: r.expires_at, connectedAt: r.connected_at, connectedByName: r.connected_by_name, accounts: Number(r.accounts) }));
}

export async function listAdAccounts(tx: Tx, org: string): Promise<AdAccount[]> {
  await requirePermission(tx, org, 'marketing.read');
  const { rows } = await tx.query(`
    select id, login_id, provider, external_id, name, currency, manager_id, account_status, enabled, available, last_synced_at, last_error, campaign_scope
      from public.ad_accounts where organization_id = $1 order by enabled desc, available desc, provider, name`, [org]);
  return rows.map((r) => ({ id: r.id, loginId: r.login_id, provider: r.provider, externalId: r.external_id, name: r.name, currency: r.currency,
    managerId: r.manager_id, status: r.account_status, enabled: r.enabled, available: r.available, lastSyncedAt: r.last_synced_at, lastError: r.last_error, campaignScope: r.campaign_scope }));
}

/** Campanhas vindas das plataformas (inclusive as que não contam nos relatórios), com o investimento dos últimos `days` dias. */
export async function listPlatformCampaigns(tx: Tx, org: string, days = 30): Promise<PlatformCampaign[]> {
  await requirePermission(tx, org, 'marketing.read');
  const { rows } = await tx.query(`
    select pc.id, pc.ad_account_id, a.name as account_name, a.provider, pc.external_id, pc.name, pc.campaign_id, c.name as campaign_name, pc.status,
           (a.campaign_scope = 'all' or pc.counted) as counted,
           coalesce(sum(d.spend_cents) filter (where d.day >= current_date - $2::int), 0)::bigint as spend, max(d.day)::text as last_day
      from public.ad_platform_campaigns pc
      join public.ad_accounts a on a.id = pc.ad_account_id
      left join public.campaigns c on c.id = pc.campaign_id
      left join public.ad_platform_daily_all d on d.platform_campaign_id = pc.id
     where pc.organization_id = $1 and a.enabled
     group by pc.id, a.name, a.provider, a.campaign_scope, c.name
     order by (pc.campaign_id is null) desc, spend desc, pc.name`, [org, days]);
  return rows.map((r) => ({ id: r.id, adAccountId: r.ad_account_id, accountName: r.account_name, provider: r.provider, externalId: r.external_id, name: r.name,
    campaignId: r.campaign_id, campaignName: r.campaign_name, spendCents: Number(r.spend), lastDay: r.last_day, status: r.status, counted: r.counted === true }));
}

/** Ida do OAuth: state de uso único guardado no banco (15 min, amarrado à organização e ao usuário). */
export async function beginAdOAuth(tx: Tx, org: string, provider: AdProvider): Promise<string> {
  await requirePermission(tx, org, 'marketing.manage');
  const { rows } = await guard(tx.query<{ s: string }>('select public.ad_oauth_begin($1,$2) as s', [org, provider]));
  return rows[0]!.s;
}

/** Volta do OAuth: consome o state; falso se vencido, usado, de outro usuário ou de outra organização. */
export async function finishAdOAuth(tx: Tx, org: string, provider: AdProvider, state: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(state)) return false;
  const { rows } = await guard(tx.query<{ ok: boolean }>('select public.ad_oauth_finish($1,$2,$3) as ok', [org, provider, state]));
  return rows[0]!.ok === true;
}

/** Grava o login; o token vai para o Supabase Vault (nunca volta para a tela). */
export async function storeAdLogin(tx: Tx, org: string, l: { provider: AdProvider; externalUserId: string; label: string; token: string; expiresAt: Date | null }): Promise<string> {
  await requirePermission(tx, org, 'marketing.manage');
  const { rows } = await guard(tx.query<{ id: string }>('select public.ad_login_store($1,$2,$3,$4,$5,$6) as id',
    [org, l.provider, l.externalUserId.slice(0, 200), l.label.slice(0, 200) || l.provider, l.token, l.expiresAt]));
  return rows[0]!.id;
}

/** Token do login (só no servidor, para falar com a plataforma). marketing.manage ou serviço. */
export async function adLoginToken(tx: Tx, org: string, loginId: string): Promise<string> {
  uuid.parse(loginId);
  const { rows } = await guard(tx.query<{ t: string }>('select public.ad_login_token($1,$2) as t', [org, loginId]));
  return rows[0]!.t;
}

/** Escolha das contas de um login: as marcadas importam, as outras não. */
export async function chooseAdAccounts(tx: Tx, org: string, raw: unknown): Promise<number> {
  const v = adChooseInput.parse(raw);
  await requirePermission(tx, org, 'marketing.manage');
  const { rows } = await guard(tx.query<{ n: number }>('select public.ad_accounts_choose($1,$2,$3::uuid[]) as n', [org, v.loginId, v.accountIds]));
  return Number(rows[0]!.n);
}

/** Quais campanhas da conta contam nos relatórios: todas, ou só as marcadas (campanha nova não entra sozinha). */
export async function chooseAdCampaigns(tx: Tx, org: string, raw: unknown): Promise<number> {
  const v = adCampaignsChooseInput.parse(raw);
  await requirePermission(tx, org, 'marketing.manage');
  const { rows } = await guard(tx.query<{ n: number }>('select public.ad_campaigns_choose($1,$2,$3::uuid[]) as n',
    [org, v.accountId, v.scope === 'all' ? null : v.campaignIds]));
  return Number(rows[0]!.n);
}

export async function adAccountsDiscovered(tx: Tx, org: string, loginId: string,
  accounts: { id: string; name: string; currency: string | null; status: string | null; managerId?: string | null }[]): Promise<number> {
  const payload = accounts.slice(0, 500).map((a) => ({ id: a.id, name: a.name, currency: a.currency, status: a.status, manager_id: a.managerId ?? null }));
  const { rows } = await guard(tx.query<{ n: number }>('select public.ad_accounts_discovered($1,$2,$3::jsonb) as n', [org, loginId, JSON.stringify(payload)]));
  return Number(rows[0]!.n);
}

export async function adLoginFailed(tx: Tx, org: string, loginId: string, error: string): Promise<void> {
  await guard(tx.query('select public.ad_login_failed($1,$2,$3)', [org, loginId, error.slice(0, 500)]));
}

export async function removeAdLogin(tx: Tx, org: string, raw: unknown): Promise<void> {
  const { loginId } = adLoginInput.parse(raw);
  await requirePermission(tx, org, 'marketing.manage');
  await guard(tx.query('select public.ad_login_remove($1,$2)', [org, loginId]));
}

export async function setAdAccountEnabled(tx: Tx, org: string, raw: unknown): Promise<void> {
  const v = adAccountToggleInput.parse(raw);
  await requirePermission(tx, org, 'marketing.manage');
  await guard(tx.query('select public.ad_account_set_enabled($1,$2,$3)', [org, v.accountId, v.enabled]));
}

export async function getAdAccount(tx: Tx, org: string, accountId: string): Promise<AdAccount | null> {
  uuid.parse(accountId);
  const { rows } = await tx.query(`
    select id, login_id, provider, external_id, name, currency, manager_id, account_status, enabled, available, last_synced_at, last_error, campaign_scope
      from public.ad_accounts where organization_id = $1 and id = $2`, [org, accountId]);
  const r = rows[0];
  return r ? { id: r.id, loginId: r.login_id, provider: r.provider, externalId: r.external_id, name: r.name, currency: r.currency, managerId: r.manager_id,
    status: r.account_status, enabled: r.enabled, available: r.available, lastSyncedAt: r.last_synced_at, lastError: r.last_error, campaignScope: r.campaign_scope } : null;
}

export interface SyncRow { day: string; campaignId: string; campaignName: string; spendCents: number; impressions: number; clicks: number; conversations?: number; linkClicks?: number;
  adId?: string | null; adName?: string | null; adsetId?: string | null; adsetName?: string | null }

export async function storeAdSync(tx: Tx, org: string, accountId: string, from: string, to: string, rows: SyncRow[], currency: string | null): Promise<number> {
  const payload = rows.map((r) => ({ day: r.day, campaign_id: r.campaignId, campaign_name: r.campaignName, spend_cents: r.spendCents, impressions: r.impressions, clicks: r.clicks, conversations: Math.max(0, Math.floor(r.conversations ?? 0)), link_clicks: Math.max(0, Math.floor(r.linkClicks ?? 0)),
    ad_id: r.adId ?? null, ad_name: r.adName ?? null, adset_id: r.adsetId ?? null, adset_name: r.adsetName ?? null }));
  const { rows: out } = await guard(tx.query<{ n: number }>('select public.ad_sync_store($1,$2,$3,$4,$5::jsonb,$6) as n',
    [org, accountId, from, to, JSON.stringify(payload), currency]));
  return Number(out[0]!.n);
}

/** Cotação e IOF usados em cada dia de uma conta em moeda estrangeira (o gasto já foi gravado em reais). */
export async function storeAdFx(tx: Tx, org: string, accountId: string, currency: string, rates: { day: string; rate: string; quoteDate: string; bulletin: string }[], iofBp = 0): Promise<number> {
  const payload = rates.slice(0, 1000).map((r) => ({ day: r.day, currency, rate: r.rate, quote_date: r.quoteDate, bulletin: r.bulletin, iof_bp: iofBp }));
  const { rows: out } = await guard(tx.query<{ n: number }>('select public.ad_fx_store($1,$2,$3::jsonb) as n', [org, accountId, JSON.stringify(payload)]));
  return Number(out[0]!.n);
}

/** Status das campanhas da conta (Meta effective_status). A lista é a conta inteira: quem não veio foi excluída ou arquivada. */
export async function storeAdCampaignStatus(tx: Tx, org: string, accountId: string, rows: { id: string; name: string; status: string | null }[]): Promise<number> {
  const { rows: out } = await guard(tx.query<{ n: number }>('select public.ad_campaigns_status_store($1,$2,$3::jsonb) as n',
    [org, accountId, JSON.stringify(rows.slice(0, 5000))]));
  return Number(out[0]!.n);
}

export async function adSyncFailed(tx: Tx, org: string, accountId: string, error: string): Promise<void> {
  await guard(tx.query('select public.ad_sync_failed($1,$2,$3)', [org, accountId, error.slice(0, 600)]));
}

export async function linkPlatformCampaign(tx: Tx, org: string, raw: unknown): Promise<void> {
  const v = adPlatformLinkInput.parse(raw);
  await requirePermission(tx, org, 'marketing.manage');
  await guard(tx.query('select public.ad_platform_campaign_link($1,$2,$3)', [org, v.platformCampaignId, v.campaignId]));
}

/** Importação a cada minuto (somente serviço): reserva as contas na hora de importar; full = refazer 30 dias. */
export async function adSyncClaim(tx: Tx, limit = 20): Promise<{ organizationId: string; accountId: string; full: boolean }[]> {
  const { rows } = await tx.query('select * from public.ad_sync_claim($1)', [limit]);
  return rows.map((r) => ({ organizationId: r.organization_id as string, accountId: r.account_id as string, full: r.full_sync === true }));
}
export async function adSyncRelease(tx: Tx, accountId: string): Promise<void> {
  await tx.query('select public.ad_sync_release($1)', [accountId]);
}

/** Sincronização agendada (somente serviço). */
export async function adSyncTargets(tx: Tx, minAgeHours = 0) {
  const { rows } = await tx.query('select * from public.ad_sync_targets(make_interval(hours => $1))', [Math.max(0, Math.floor(minAgeHours))]);
  return rows.map((r) => ({ organizationId: r.organization_id as string, accountId: r.account_id as string, loginId: r.login_id as string,
    provider: r.provider as AdProvider, externalId: r.external_id as string, managerId: r.manager_id as string | null, lastSyncedAt: r.last_synced_at as Date | null }));
}

// ---------------------------------------------------------------------
// App da Meta / Google da PLATAFORMA (estilo UTMify): a Renowa ativa uma vez e todas as empresas
// só fazem login. Só o administrador da plataforma grava; a chave fica no Vault.
// ---------------------------------------------------------------------
export interface AdAppStatus { provider: AdProvider; appId: string; appName: string | null; hasDevToken: boolean; updatedAt: Date }

/** O usuário logado administra a plataforma (pode ativar o app de anúncios)? */
export async function amPlatformAdmin(tx: Tx): Promise<boolean> {
  const { rows } = await tx.query('select public.am_platform_admin() as ok');
  return rows[0]?.ok === true;
}

export async function adAppStatus(tx: Tx): Promise<AdAppStatus[]> {
  const { rows } = await guard(tx.query('select * from public.platform_ad_app_status()'));
  return rows.map((r) => ({ provider: r.provider, appId: r.app_id, appName: r.app_name, hasDevToken: r.has_dev_token, updatedAt: r.updated_at }));
}

/** Credenciais completas (só no servidor, agindo por uma organização): marketing.manage, integrations.manage ou serviço. */
export async function adAppCredentials(tx: Tx, org: string, provider: AdProvider): Promise<{ appId: string; secret: string; developerToken: string | null } | null> {
  const { rows } = await guard(tx.query('select * from public.platform_ad_app_credentials($1,$2)', [org, provider]));
  const r = rows[0];
  return r ? { appId: r.app_id, secret: r.secret, developerToken: r.developer_token } : null;
}

/** Grava o app depois do teste real na plataforma (quem chama testa antes). Só o administrador da plataforma. */
export async function saveAdApp(tx: Tx, raw: unknown, appName: string | null): Promise<void> {
  const v = adAppInput.parse(raw);
  if (!(await amPlatformAdmin(tx))) throw forbidden('Só o administrador da plataforma ativa o app.');
  await guard(tx.query('select public.platform_ad_app_save($1,$2,$3,$4,$5)', [v.provider, v.appId, v.secret, appName, v.developerToken]));
}

export async function removeAdApp(tx: Tx, raw: unknown): Promise<void> {
  const { provider } = adAppProviderInput.parse(raw);
  if (!(await amPlatformAdmin(tx))) throw forbidden('Só o administrador da plataforma remove o app.');
  await guard(tx.query('select public.platform_ad_app_remove($1)', [provider]));
}
