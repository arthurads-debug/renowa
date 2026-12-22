/** Campanhas, investimento, códigos de anúncio, contas de anúncio e app da agência por organização (fase 6). */
import { z } from 'zod';
import { creativeKey, day, empty, opt } from './common';
import { uuid } from './organizations';
import { brl } from './commercial';

export const CAMPAIGN_PLATFORMS = ['meta', 'google', 'tiktok', 'instagram', 'referral', 'other'] as const;
const adIds = z.preprocess(
  (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[\s,;]+/)).map((s) => String(s).trim()).filter(Boolean),
  z.array(z.string().regex(/^[A-Za-z0-9_.:-]{3,80}$/, 'ID de anúncio inválido')).max(200),
);
const utm = (max: number) => opt(z.string().trim().max(max).regex(/^[A-Za-z0-9_.-]*$/, 'use letras, números, ponto, hífen ou _'));
export const campaignInput = z.object({
  name: z.string().trim().min(2, 'nome muito curto').max(120),
  platform: z.enum(CAMPAIGN_PLATFORMS),
  adIds: adIds.default([]),
  utmSource: utm(80), utmMedium: utm(80), utmCampaign: utm(120),
  notes: opt(z.string().trim().max(2000)),
});
export const campaignUpdateInput = campaignInput.extend({ campaignId: uuid, status: z.enum(['active', 'paused', 'archived']) });
export const adSpendInput = z.object({
  campaignId: uuid, day,
  spendCents: brl.refine((v) => v >= 0, 'valor inválido'),
  impressions: opt(z.coerce.number().int().min(0).max(2_000_000_000)),
  clicks: opt(z.coerce.number().int().min(0).max(2_000_000_000)),
  note: opt(z.string().trim().max(300)),
});
export const marketingFilter = z.object({
  from: opt(day), to: opt(day),
  group: z.preprocess(empty, z.enum(['campaign', 'platform', 'day']).default('campaign')),
  /** Contas de anúncio a mostrar (visualização); vazio/ausente = todas as contas marcadas. */
  accounts: z.array(z.string().uuid()).max(500).nullish(),
});
export const conversationCampaignInput = z.object({ conversationId: uuid, campaignId: opt(uuid) });
export const orderCampaignInput = z.object({ orderId: uuid, campaignId: opt(uuid) });
// Rastreio por criativo: "Conjunto / Criativo", uma linha por criativo
export const adCodesInput = z.object({
  campaignName: z.string().trim().min(2, 'informe o nome da campanha').max(120),
  lines: z.string().max(20000).transform((v, ctx) => {
    const items = v.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const [adset, ...rest] = l.split(/\s*[/|>›]\s*/);
      return { adset: (rest.length ? adset! : 'Conjunto 1').slice(0, 120), ad: (rest.length ? rest.join(' / ') : adset!).slice(0, 120) };
    });
    if (items.length === 0) { ctx.addIssue({ code: 'custom', message: 'escreva ao menos um criativo' }); return z.NEVER; }
    if (items.length > 100) { ctx.addIssue({ code: 'custom', message: 'no máximo 100 criativos por vez' }); return z.NEVER; }
    return items;
  }),
});
export const adCodeDeleteInput = z.object({ adCodeId: uuid });
export const orderAdCodeInput = z.object({ orderId: uuid, origin: z.string().max(4000).default('') });
export const orderCreativeInput = z.object({ orderId: uuid, creative: creativeKey });
/** Envio manual de vendas ao Facebook (conjunto de dados da empresa) */
export const metaDatasetInput = z.object({
  datasetId: z.preprocess((v) => String(v ?? '').replace(/\s/g, ''), z.string().regex(/^\d{5,30}$/, 'só os números do conjunto de dados')),
  token: z.preprocess((v) => String(v ?? '').replace(/\s/g, ''), z.string().min(20, 'cole o código de acesso inteiro').max(1000)),
});
export const manualConversionInput = z.object({ orderId: uuid, valueCents: brl.refine((v) => v > 0, 'informe o valor da conversão') });
export const linkAdInput = z.object({ campaignId: uuid, adId: z.string().trim().regex(/^[A-Za-z0-9_.:-]{3,80}$/, 'ID de anúncio inválido') });

// Fase 6 · Conexão com Meta Ads / Google Ads
export const adAccountToggleInput = z.object({ accountId: uuid, enabled: z.enum(['true', 'false']).transform((v) => v === 'true') });
export const adPlatformLinkInput = z.object({
  platformCampaignId: uuid,
  campaignId: z.union([uuid, z.literal('')]).optional().transform((v) => (v ? v : null)),
});
export const adChooseInput = z.object({
  loginId: uuid,
  accountIds: z.preprocess((v) => (v === undefined || v === null || v === '' ? [] : Array.isArray(v) ? v : [v]), z.array(uuid).max(500)),
});
export const adCampaignsChooseInput = z.object({
  accountId: uuid,
  scope: z.enum(['all', 'chosen']),
  campaignIds: z.preprocess((v) => (v === undefined || v === null || v === '' ? [] : Array.isArray(v) ? v : [v]), z.array(uuid).max(2000)),
}).refine((v) => v.scope === 'all' || v.campaignIds.length > 0, { path: ['campanhas'], message: 'marque pelo menos uma' });
export const adLoginInput = z.object({ loginId: uuid });
export const adSyncInput = z.object({ accountId: uuid });

// "Ativar Facebook / Google": app da agência guardado por organização (chave no Vault)
export const adAppInput = z.object({
  provider: z.enum(['meta', 'google']),
  appId: z.string().trim().min(5, 'cole o ID do app').max(200),
  secret: z.string().trim().min(8, 'cole a chave secreta').max(200),
  developerToken: z.string().trim().max(100).nullish().transform((v) => v || null),
}).superRefine((v, c) => {
  if (v.provider === 'meta' && !/^[0-9]{5,30}$/.test(v.appId)) c.addIssue({ code: 'custom', path: ['appId'], message: 'o ID do app da Meta tem só números' });
  if (v.provider === 'google' && !/\.apps\.googleusercontent\.com$/.test(v.appId)) c.addIssue({ code: 'custom', path: ['appId'], message: 'o ID do cliente do Google termina em .apps.googleusercontent.com' });
});
export const adAppProviderInput = z.object({ provider: z.enum(['meta', 'google']) });
