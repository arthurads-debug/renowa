import 'server-only';
import { generateVAPIDKeys, sendNotification, WebPushError } from 'web-push';
import { getDb, withService, type Tx } from '@nutra/database';
import { pushResult, pushTargets, webhookResult, webhookTargets, webPushKeys, webPushKeysInit, type VapidKeys } from '@nutra/domain';
import { webhook } from '@nutra/integrations';
import type { InlineConsumer } from '@nutra/events/outbox';

// Contato exigido pelo VAPID (https: ou mailto:). O README do web-push pede um endereço externo real:
// a Apple recusa "localhost" com 403 BadJwtToken.
const SUBJECT = process.env.NUTRA_PUBLIC_URL || 'https://renowa-theta.vercel.app';
/** Link absoluto de uma tela do Nutra (para o toque na notificação do aplicativo externo). */
export const openUrl = (link: string | null) => `${SUBJECT.replace(/\/$/, '')}/nutra${link && link.startsWith('/') ? link : '/notificacoes'}`;

let cached: VapidKeys | null = null;
/** Chaves VAPID: lidas do banco; na primeira vez o servidor gera e grava (sem chave para ninguém copiar). */
export async function vapidKeys(tx?: Tx): Promise<VapidKeys> {
  if (cached) return cached;
  const load = async (t: Tx) => (await webPushKeys(t)) ?? webPushKeysInit(t, generateVAPIDKeys());
  cached = tx ? await load(tx) : await withService(getDb(), load);
  return cached;
}

/** Chave pública para o navegador assinar a inscrição. */
export async function vapidPublicKey(): Promise<string> {
  return (await vapidKeys()).publicKey;
}

/**
 * Notificação criada → vai para os aparelhos de quem a recebeu. Melhor esforço: falha de envio não trava a fila;
 * aparelho que saiu (404/410, conforme web.dev "Sending messages with web push libraries") é apagado.
 */
export const pushConsumer: InlineConsumer = {
  name: 'web-push',
  handles: (type) => type === 'notification.created',
  handler: async (tx, e) => {
    const id = (e.payload as Record<string, unknown> | null)?.notification_id;
    if (typeof id !== 'string') return;               // eventos antigos, sem o id da notificação
    // webhooks (Pushcut ou outro aplicativo)
    for (const w of await webhookTargets(tx, id)) {
      const r = await webhook.sendWebhook(w.webhookKind, w.url, { title: w.title, body: w.body, link: w.link, kind: w.kind, createdAt: w.createdAt }, openUrl(w.link));
      if (!r.ok) console.error('[webhook]', r.error);
      await webhookResult(tx, w.webhookId, r.ok, r.error);
    }
    const targets = await pushTargets(tx, id);
    if (targets.length === 0) return;
    const keys = await vapidKeys(tx);
    const results = await Promise.allSettled(targets.map((t) => sendNotification(
      { endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } },
      JSON.stringify({ title: t.title, body: t.body ?? '', link: t.link ?? '/notificacoes', tag: id, kind: t.kind }),
      { vapidDetails: { subject: SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey }, TTL: 24 * 3600, urgency: 'high', timeout: 8000 },
    )));
    for (let i = 0; i < targets.length; i++) {
      const r = results[i]!;
      const gone = r.status === 'rejected' && r.reason instanceof WebPushError && (r.reason.statusCode === 404 || r.reason.statusCode === 410);
      if (r.status === 'rejected' && !gone) console.error('[web-push]', (r.reason as Error)?.message);
      await pushResult(tx, targets[i]!.endpoint, r.status === 'fulfilled', gone);
    }
  },
};
