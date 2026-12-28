import 'server-only';
import { createHmac } from 'node:crypto';
import { parseDatabaseUrl } from '@nutra/database';
import { cleanApiKey } from './api-key';

/** Variáveis exigidas pela Fase 1 (lidas só no servidor; nada vai para o bundle do navegador). */
export const REQUIRED = ['NUTRA_SUPABASE_URL', 'NUTRA_SUPABASE_ANON_KEY', 'DATABASE_URL'] as const;

/** Variáveis ausentes ou inválidas (DATABASE_URL é validada; a senha nunca aparece). */
export function missingConfig(): string[] {
  return REQUIRED.filter((k) => (k === 'DATABASE_URL' ? !parseDatabaseUrl(process.env[k]).ok : !process.env[k]));
}

/** Motivo legível de a DATABASE_URL ser recusada, ou null se está válida. */
export function databaseUrlProblem(): string | null {
  const r = parseDatabaseUrl(process.env.DATABASE_URL);
  return r.ok ? null : r.reason;
}

export function supabaseEnv() {
  const url = process.env.NUTRA_SUPABASE_URL; const key = process.env.NUTRA_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return { url, key };
}

/** Origem pública do site (sem /nutra). Em produção vem de NUTRA_PUBLIC_URL (não secreta), pois o
 *  Nutra é servido por um rewrite e o host interno não é o que o usuário vê. */
export function publicOrigin(h: { get(name: string): string | null }): string {
  if (process.env.NUTRA_PUBLIC_URL) return process.env.NUTRA_PUBLIC_URL.replace(/\/+$/, '');
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:5300';
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https');
  return `${proto}://${host}`;
}

/** Só caminhos internos (evita redirecionamento aberto). */
export function safeNext(v: string | null | undefined, fallback = '/'): string {
  return v && /^\/(?!\/)[A-Za-z0-9/_\-?=&%.]*$/.test(v) ? v : fallback;
}

/**
 * WhatsApp Cloud API. O app é o mesmo da Meta usado nos anúncios (META_APP_ID/META_APP_SECRET);
 * WHATSAPP_APP_SECRET só é necessário se o WhatsApp estiver em outro app. O token de verificação do
 * webhook é derivado do segredo do app (ou WHATSAPP_VERIFY_TOKEN, se definido): ninguém precisa inventar um.
 */
export function whatsappWebhookEnv() {
  const appSecret = process.env.WHATSAPP_APP_SECRET || process.env.META_APP_SECRET || null;
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN || (appSecret ? webhookVerifyToken(appSecret) : null);
  return { verifyToken, appSecret };
}

/** Token de verificação do webhook derivado do segredo do app (não revela o segredo). */
export const webhookVerifyToken = (appSecret: string) => createHmac('sha256', appSecret).update('nutra-whatsapp-webhook').digest('hex').slice(0, 32);

/** Envio pela Cloud API: token permanente de usuário do sistema (WHATSAPP_ACCESS_TOKEN). */
export function whatsappEnv() {
  const e = process.env;
  if (!e.WHATSAPP_ACCESS_TOKEN) return null;
  return { token: e.WHATSAPP_ACCESS_TOKEN, version: e.WHATSAPP_API_VERSION || null, appId: e.META_APP_ID || null, appSecret: e.WHATSAPP_APP_SECRET || e.META_APP_SECRET || null };
}

/** IA (Claude, da Anthropic). Sem ANTHROPIC_API_KEY, os botões de IA ficam desativados com as instruções. */
export function aiEnv() {
  const apiKey = cleanApiKey(process.env.ANTHROPIC_API_KEY);
  return apiKey ? { apiKey, model: process.env.NUTRA_AI_MODEL || 'claude-opus-5-5' } : null;
}

/** Aponta erros claros de chave (de outro serviço ou de outro tipo), sem revelar a chave. null = nada evidente. */
export function aiKeyProblem(): string | null {
  const k = aiEnv()?.apiKey;
  if (!k) return null;
  if (/^sk-ant-admin/.test(k)) return 'é uma chave de administrador (sk-ant-admin…); crie uma chave de API comum em Settings › API keys';
  if (/^sk-ant-oat/.test(k)) return 'é um token de login do Claude (sk-ant-oat…), não uma chave de API';
  if (/^sk-(proj-)?[A-Za-z0-9]/.test(k) && !k.startsWith('sk-ant')) return 'parece ser uma chave da OpenAI (ChatGPT), não da Anthropic';
  // o formato das chaves da Anthropic muda com o tempo: fora desses casos claros, só a própria API diz se vale
  return null;
}

/** Segredo de assinatura dos webhooks v2 da Paylog. */
export const paylogSecret = () => process.env.PAYLOG_WEBHOOK_SECRET || null;

/** Variáveis configuradas (só sim/não; nunca o valor). */
export const hasEnv = (k: string) => Boolean(process.env[k]);

/** Meta Ads / Google Ads (Fase 6). Cada parte é null enquanto faltar a credencial. */
export function adsEnv() {
  const e = process.env;
  return {
    meta: e.META_APP_ID && e.META_APP_SECRET ? { appId: e.META_APP_ID, appSecret: e.META_APP_SECRET, version: e.META_API_VERSION || null } : null,
    google: e.GOOGLE_ADS_CLIENT_ID && e.GOOGLE_ADS_CLIENT_SECRET
      ? { clientId: e.GOOGLE_ADS_CLIENT_ID, clientSecret: e.GOOGLE_ADS_CLIENT_SECRET, developerToken: e.GOOGLE_ADS_DEVELOPER_TOKEN || null, version: e.GOOGLE_ADS_API_VERSION || null }
      : null,
    cronSecret: e.CRON_SECRET || null,
  };
}

/** ZiveChatz: outro endereço só nos testes locais (servidor de imitação nesta máquina). */
export function ziveBase(): string | undefined {
  const v = process.env.NUTRA_ZIVE_BASE;
  return v && /^http:\/\/127\.0\.0\.1:\d+$/.test(v) ? v : undefined;
}

export const isProduction = () => process.env.NODE_ENV === 'production';
