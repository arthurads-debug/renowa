import 'server-only';
import { parseDatabaseUrl } from '@nutra/database';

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

/** Credenciais do webhook da WhatsApp Cloud API (Fase 3). Ausentes → endpoint responde "Aguardando credenciais". */
export function whatsappWebhookEnv() {
  return { verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || null, appSecret: process.env.WHATSAPP_APP_SECRET || null };
}

/** Meta Ads / Google Ads (Fase 6). Cada parte é null enquanto faltar a credencial. */
export function adsEnv() {
  const e = process.env;
  return {
    secretsKey: e.NUTRA_SECRETS_KEY || null,
    meta: e.META_APP_ID && e.META_APP_SECRET ? { appId: e.META_APP_ID, appSecret: e.META_APP_SECRET, version: e.META_API_VERSION || null } : null,
    google: e.GOOGLE_ADS_CLIENT_ID && e.GOOGLE_ADS_CLIENT_SECRET
      ? { clientId: e.GOOGLE_ADS_CLIENT_ID, clientSecret: e.GOOGLE_ADS_CLIENT_SECRET, developerToken: e.GOOGLE_ADS_DEVELOPER_TOKEN || null, version: e.GOOGLE_ADS_API_VERSION || null }
      : null,
    cronSecret: e.CRON_SECRET || null,
  };
}

export const isProduction = () => process.env.NODE_ENV === 'production';
