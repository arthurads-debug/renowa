/** Tipos comuns da importação de anúncios (Meta Ads e Google Ads). */
export interface AdAccountInfo { id: string; name: string; currency: string | null; status: string | null; managerId?: string | null }
/** Linha dia × campanha, dinheiro em centavos da moeda da conta. */
export interface AdDailyRow { day: string; campaignId: string; campaignName: string; spendCents: number; impressions: number; clicks: number;
  /** Meta: conversas por mensagem iniciadas (Click-to-WhatsApp) que a Meta atribui ao anúncio naquele dia */
  conversations?: number;
  /** Meta: cliques no link (inline_link_clicks) */
  linkClicks?: number;
  /** Meta: anúncio (criativo) e conjunto; Google importa só por campanha */
  adId?: string | null; adName?: string | null; adsetId?: string | null; adsetName?: string | null }
export interface AdCampaignStatus { id: string; name: string; status: string | null }
export interface AdDailyResult { currency: string | null; rows: AdDailyRow[];
  /** Meta: status de cada campanha da conta (effective_status) */
  campaigns?: AdCampaignStatus[];
  /** Importação vazia: o que a plataforma mostra da conta (para dizer à pessoa por que não veio gasto) */
  emptyReason?: string | null }

/** "5339.5" → 533950 sem erro de ponto flutuante (Meta devolve spend como texto decimal). */
export function decimalToCents(v: unknown): number {
  const s = String(v ?? '0').trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return 0;
  const frac = (m[2] ?? '').padEnd(3, '0');
  const cents = Number(m[1]) * 100 + Number(frac.slice(0, 2));
  return Number(frac[2]) >= 5 ? cents + 1 : cents;
}

/** Google Ads: cost_micros (int64 em texto) → centavos (1 unidade = 1.000.000 micros; 1 centavo = 10.000). */
export function microsToCents(v: unknown): number {
  const s = String(v ?? '0').trim();
  if (!/^\d+$/.test(s)) return 0;
  const micros = BigInt(s);
  return Number((micros + 5000n) / 10000n);
}

export const toInt = (v: unknown) => { const n = Number(v ?? 0); return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0; };

export class AdsApiError extends Error {
  constructor(public readonly provider: 'meta' | 'google', message: string, public readonly status: number, public readonly detail: string) { super(message); }
}
