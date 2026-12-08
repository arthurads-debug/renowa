import 'server-only';
import { getDb, withService } from '@nutra/database';
import { platformMetaSecret, whatsappNumberToken, whatsappOrgToken } from '@nutra/domain';
import { whatsapp } from '@nutra/integrations';
import { webhookVerifyToken, whatsappEnv, whatsappWebhookEnv } from './env';

/** Token antigo da Vercel (WHATSAPP_ACCESS_TOKEN): só como reserva enquanto a empresa não conecta pelo botão. */
export function waConfig(): whatsapp.WaConfig | null {
  const e = whatsappEnv();
  return e ? { token: e.token, version: whatsapp.WA_VERSION(e.version), appId: e.appId, appSecret: e.appSecret } : null;
}

/**
 * Configuração da empresa: o token do número (quando informado), senão o da empresa (Supabase Vault) e, sem eles,
 * o token antigo do servidor. Lido pelo serviço (o banco recusa outros papéis); o token nunca vai para a tela.
 */
export async function waConfigFor(org: string, phoneNumberId?: string | null): Promise<whatsapp.WaConfig | null> {
  const token = await withService(getDb(), async (tx) =>
    (phoneNumberId ? await whatsappNumberToken(tx, phoneNumberId) : null) ?? whatsappOrgToken(tx, org)).catch(() => null);
  if (token) return { token, version: whatsapp.WA_VERSION(process.env.WHATSAPP_API_VERSION || null) };
  return waConfig();
}

/** Há como enviar pelo WhatsApp por esta empresa? */
export const waReady = async (org: string) => (await waConfigFor(org)) !== null;

/**
 * Segredo do app da Meta (assina os webhooks) e o token de verificação do endereço de retorno.
 * Variável da Vercel se existir; senão, o app da plataforma guardado no cofre (Marketing › Conexões).
 */
export async function waWebhookSecrets(): Promise<{ appSecret: string | null; verifyToken: string | null }> {
  const env = whatsappWebhookEnv();
  if (env.appSecret) return env;
  const appSecret = await withService(getDb(), (tx) => platformMetaSecret(tx)).catch(() => null);
  return { appSecret, verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || (appSecret ? webhookVerifyToken(appSecret) : null) };
}
