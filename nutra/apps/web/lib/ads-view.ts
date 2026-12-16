import 'server-only';
import { cookies } from 'next/headers';
import { listAdAccounts, listAdLogins } from '@nutra/domain';
import type { Tx } from '@nutra/database';

/**
 * Visualização dos painéis por perfil/conta de anúncio. A escolha fica num cookie deste navegador
 * ("<organização>:<contas>"), vale para Início e Tráfego e não muda o que é importado.
 */
export const ADS_VIEW_COOKIE = 'nutra_ads_view';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AdsViewProfile { id: string; label: string; provider: string; accounts: { id: string; name: string; currency: string | null }[] }
export interface AdsView {
  profiles: AdsViewProfile[];
  /** null = todas as contas marcadas */
  selected: string[] | null;
}

export function encodeAdsView(org: string, ids: string[]): string {
  return `${org}:${ids.filter((i) => UUID.test(i)).slice(0, 200).join(',')}`;
}

export function decodeAdsView(org: string, raw: string | undefined): string[] {
  if (!raw) return [];
  const [o, list] = raw.split(':');
  if (o !== org || !list) return [];
  return list.split(',').filter((i) => UUID.test(i));
}

/** Perfis conectados com as contas marcadas no relatório, e a escolha atual (só contas que ainda valem). */
export async function adsView(tx: Tx, org: string): Promise<AdsView> {
  const logins = await listAdLogins(tx, org);
  const accounts = (await listAdAccounts(tx, org)).filter((a) => a.enabled && a.available && a.loginId);
  const profiles = logins.map((l) => ({
    id: l.id, label: l.label, provider: l.provider,
    accounts: accounts.filter((a) => a.loginId === l.id).map((a) => ({ id: a.id, name: a.name, currency: a.currency })),
  })).filter((p) => p.accounts.length);
  const valid = new Set(accounts.map((a) => a.id));
  const wanted = decodeAdsView(org, (await cookies()).get(ADS_VIEW_COOKIE)?.value).filter((id) => valid.has(id));
  const selected = wanted.length && wanted.length < valid.size ? wanted : null;
  return { profiles, selected };
}
