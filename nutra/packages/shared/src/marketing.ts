/** Rótulos do marketing (Fase 6). */
export const CAMPAIGN_PLATFORM: Record<string, string> = {
  meta: 'Meta Ads', google: 'Google Ads', tiktok: 'TikTok Ads', instagram: 'Instagram orgânico', referral: 'Indicação', other: 'Outra origem',
};
export const CAMPAIGN_STATUS: Record<string, string> = { active: 'Ativa', paused: 'Pausada', archived: 'Arquivada' };
export const ATTRIBUTION: Record<string, string> = {
  seller: 'Campanha ligada à vendedora',
  ad_referral: 'Anúncio Click-to-WhatsApp', code: 'Código na mensagem', manual: 'Informada pela equipe', conversation: 'Herdada do atendimento',
  none: 'Sem origem',
};

/** Situação da campanha na plataforma de anúncios (Meta effective_status). NOT_LISTED: saiu da lista da conta. */
const AD_STATUS: Record<string, string> = {
  ACTIVE: 'Ativa',
  PAUSED: 'Pausada',
  CAMPAIGN_PAUSED: 'Pausada',
  ADSET_PAUSED: 'Conjuntos pausados',
  IN_PROCESS: 'Em processamento',
  WITH_ISSUES: 'Com problemas',
  PENDING_REVIEW: 'Em análise',
  DISAPPROVED: 'Reprovada',
  PENDING_BILLING_INFO: 'Pagamento pendente',
  ARCHIVED: 'Arquivada',
  DELETED: 'Excluída',
  NOT_LISTED: 'Excluída ou arquivada',
};
export const adStatusLabel = (s: string | null | undefined): string => (s ? AD_STATUS[s] ?? s : 'Sem status');
