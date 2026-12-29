/** Notificações no celular, WhatsApp da equipe e webhooks de aviso (Pushcut ou outro). */
import { z } from 'zod';
import { opt } from './common';
import { uuid } from './organizations';

export const memberWhatsappInput = z.object({
  userId: opt(uuid),
  whatsapp: z.preprocess((v) => (typeof v === 'string' ? (v.replace(/\D/g, '') || undefined) : v),
    z.string().regex(/^(\d{10,11}|\d{12,15})$/, 'WhatsApp com DDD + número').optional()),
});
/** Perfil da própria pessoa. O WhatsApp segue a regra de memberWhatsappInput. */
export const profileInput = z.object({ name: z.string().trim().min(2).max(120), whatsapp: z.unknown() });
export const pushSubscriptionInput = z.object({
  endpoint: z.string().url().startsWith('https://').max(1000),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
  device: opt(z.string().trim().max(120)),
});
// Webhook de notificação (Pushcut ou outro aplicativo)
const PRIVATE_HOST = /^(localhost|.*\.local|.*\.localhost|.*\.internal|.*\.test|metadata\.google\.internal)$/i;
const IP_LITERAL = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/i;

/** Só https, porta padrão, sem usuário/senha e sem IP ou nome de rede interna (o servidor não chama a própria rede). */
export function checkWebhookUrl(raw: string): { ok: true; url: string; kind: 'pushcut' | 'generic' } | { ok: false; error: string } {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return { ok: false, error: 'Endereço inválido: cole o link completo, começando com https://' }; }
  if (u.protocol !== 'https:') return { ok: false, error: 'O endereço precisa começar com https://' };
  if (u.username || u.password) return { ok: false, error: 'O endereço não pode ter usuário e senha.' };
  if (u.port && u.port !== '443') return { ok: false, error: 'Use um endereço na porta padrão (443).' };
  if (IP_LITERAL.test(u.hostname) || PRIVATE_HOST.test(u.hostname) || !u.hostname.includes('.')) return { ok: false, error: 'Use o endereço público do aplicativo (não um IP ou rede interna).' };
  if (u.toString().length > 1000) return { ok: false, error: 'Endereço longo demais.' };
  const kind: 'pushcut' | 'generic' = u.hostname === 'api.pushcut.io' ? 'pushcut' : 'generic';
  if (kind === 'pushcut' && !/^\/[^/]+\/notifications\/[^/]+\/?$/.test(u.pathname)) {
    return { ok: false, error: 'No Pushcut, copie o "Webhook URL" da notificação: https://api.pushcut.io/…/notifications/Nome' };
  }
  return { ok: true, url: u.toString(), kind };
}

export const webhookInput = z.object({
  url: z.string().trim().min(8, 'cole o endereço').max(1000),
  label: opt(z.string().trim().max(60)),
});
