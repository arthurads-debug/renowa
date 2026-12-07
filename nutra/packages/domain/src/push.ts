import type { Tx } from '@nutra/database';
import { checkWebhookUrl, memberWhatsappInput, pushSubscriptionInput, uuid, webhookInput } from '@nutra/validation';
import { DomainError, guard } from './errors';

// =====================================================================
// Notificações no celular (Web Push) e WhatsApp da equipe
// =====================================================================

/** WhatsApp da própria pessoa nesta organização (com DDI, só dígitos). */
export async function myWhatsapp(tx: Tx, org: string): Promise<string | null> {
  const { rows } = await tx.query('select whatsapp from public.memberships where organization_id = $1 and user_id = auth.uid()', [org]);
  return (rows[0]?.whatsapp as string | null) ?? null;
}

/** Grava o WhatsApp da própria pessoa (sem userId) ou de alguém da equipe (exige team.manage, conferido no banco). */
export async function setMemberWhatsapp(tx: Tx, org: string, raw: unknown): Promise<void> {
  const m = memberWhatsappInput.parse(raw);
  await guard(tx.query('select public.member_set_whatsapp($1, coalesce($2::uuid, auth.uid()), $3)', [org, m.userId ?? null, m.whatsapp ?? null]));
}

export async function teamWhatsapp(tx: Tx, org: string): Promise<Map<string, string | null>> {
  const { rows } = await guard(tx.query('select user_id, whatsapp from public.member_whatsapp_list($1)', [org]));
  return new Map(rows.map((r) => [r.user_id as string, r.whatsapp as string | null]));
}

export async function savePushSubscription(tx: Tx, raw: unknown): Promise<void> {
  const s = pushSubscriptionInput.parse(raw);
  await guard(tx.query('select public.push_subscribe($1,$2,$3,$4)', [s.endpoint, s.keys.p256dh, s.keys.auth, s.device ?? null]));
}

export async function removePushSubscription(tx: Tx, endpoint: string): Promise<void> {
  await guard(tx.query('select public.push_unsubscribe($1)', [String(endpoint).slice(0, 1000)]));
}

export interface PushDevice { endpoint: string; device: string | null; createdAt: Date; lastOkAt: Date | null }
export async function myPushDevices(tx: Tx): Promise<PushDevice[]> {
  const { rows } = await tx.query('select endpoint, device, created_at, last_ok_at from public.push_subscriptions where user_id = auth.uid() order by created_at desc');
  return rows.map((r) => ({ endpoint: r.endpoint, device: r.device, createdAt: r.created_at, lastOkAt: r.last_ok_at }));
}

/** Cria uma notificação de teste para a própria pessoa (vai ao sino e ao celular). */
export async function sendTestNotification(tx: Tx, org: string): Promise<void> {
  await guard(tx.query('select public.push_test($1)', [org]));
}

// ---------------------------------------------------------------------
// Serviço (consumidor de eventos)
// ---------------------------------------------------------------------
export interface VapidKeys { publicKey: string; privateKey: string }
export async function webPushKeys(tx: Tx): Promise<VapidKeys | null> {
  const { rows } = await tx.query('select public_key, private_key from public.web_push_keys_get()');
  return rows[0] ? { publicKey: rows[0].public_key, privateKey: rows[0].private_key } : null;
}
/** Grava as chaves geradas se ainda não houver; devolve as que valem (outra instância pode ter gravado antes). */
export async function webPushKeysInit(tx: Tx, k: VapidKeys): Promise<VapidKeys> {
  const { rows } = await tx.query('select public_key, private_key from public.web_push_keys_init($1,$2)', [k.publicKey, k.privateKey]);
  return { publicKey: rows[0]!.public_key, privateKey: rows[0]!.private_key };
}

export interface PushTarget { title: string; body: string | null; link: string | null; kind: string; endpoint: string; p256dh: string; auth: string }
export async function pushTargets(tx: Tx, notificationId: string): Promise<PushTarget[]> {
  uuid.parse(notificationId);
  const { rows } = await tx.query('select * from public.push_targets($1)', [notificationId]);
  return rows as PushTarget[];
}
export async function pushResult(tx: Tx, endpoint: string, ok: boolean, gone: boolean): Promise<void> {
  await tx.query('select public.push_result($1,$2,$3)', [endpoint, ok, gone]);
}

// ---------------------------------------------------------------------
// Webhooks de notificação (Pushcut ou outro aplicativo), por pessoa
// ---------------------------------------------------------------------
export interface MyWebhook { id: string; kind: 'pushcut' | 'generic'; label: string | null; urlMasked: string; createdAt: Date; lastOkAt: Date | null; lastError: string | null; lastErrorAt: Date | null; failures: number }

export async function myWebhooks(tx: Tx): Promise<MyWebhook[]> {
  const { rows } = await tx.query('select * from public.my_webhooks()');
  return rows.map((r) => ({ id: r.id, kind: r.kind, label: r.label, urlMasked: r.url_masked, createdAt: r.created_at, lastOkAt: r.last_ok_at, lastError: r.last_error, lastErrorAt: r.last_error_at, failures: Number(r.failures) }));
}

export async function addWebhook(tx: Tx, raw: unknown): Promise<string> {
  const w = webhookInput.parse(raw);
  const c = checkWebhookUrl(w.url);
  if (!c.ok) throw new DomainError('invalid', c.error);
  const { rows } = await guard(tx.query<{ id: string }>('select public.webhook_add($1,$2,$3) as id', [c.kind, c.url, w.label ?? null]));
  return rows[0]!.id;
}

export async function removeWebhook(tx: Tx, id: unknown): Promise<void> {
  await guard(tx.query('select public.webhook_remove($1)', [uuid.parse(id)]));
}

/** Endereço completo de um webhook da própria pessoa (só para o servidor testar). */
export async function ownWebhookUrl(tx: Tx, id: unknown): Promise<{ kind: 'pushcut' | 'generic'; url: string } | null> {
  const { rows } = await tx.query('select kind, url from public.webhook_own_url($1)', [uuid.parse(id)]);
  return rows[0] ? { kind: rows[0].kind, url: rows[0].url } : null;
}

export async function webhookResult(tx: Tx, id: string, ok: boolean, error: string | null): Promise<void> {
  await tx.query('select public.webhook_result($1,$2,$3)', [id, ok, error]);
}

export interface WebhookTarget { webhookId: string; webhookKind: 'pushcut' | 'generic'; url: string; title: string; body: string | null; link: string | null; kind: string; createdAt: Date }
export async function webhookTargets(tx: Tx, notificationId: string): Promise<WebhookTarget[]> {
  uuid.parse(notificationId);
  const { rows } = await tx.query('select * from public.webhook_targets($1)', [notificationId]);
  return rows.map((r) => ({ webhookId: r.webhook_id, webhookKind: r.webhook_kind, url: r.url, title: r.title, body: r.body, link: r.link, kind: r.kind, createdAt: r.created_at }));
}

/** Para o teste: onde a notificação chegou (ou falhou) desde um instante. */
export async function deliverySince(tx: Tx, since: Date): Promise<{ channel: 'push' | 'webhook'; name: string; ok: boolean; error: string | null }[]> {
  const { rows } = await tx.query('select * from public.notification_delivery_since($1)', [since]);
  return rows.map((r) => ({ channel: r.channel, name: r.name, ok: r.ok === true, error: r.error }));
}

// ---------------------------------------------------------------------
// Simulação da jornada de um pedido (só notificações para a própria pessoa)
// ---------------------------------------------------------------------
export const SIMULATION_STEPS = [
  { key: 'order.confirmed', label: 'Venda fechada (pedido agendado)', received: 0, diff: 0 },
  { key: 'order.posted', label: 'Pedido enviado', received: 0, diff: 0 },
  { key: 'order.out_for_delivery', label: 'Saiu para entrega', received: 0, diff: 0 },
  { key: 'order.delivered', label: 'Pedido entregue', received: 0, diff: 0 },
  { key: 'order.received', label: 'Dinheiro recebido', received: 1, diff: 1 },
] as const;
export type SimulationStep = (typeof SIMULATION_STEPS)[number]['key'];

export async function simulateNotification(tx: Tx, org: string, step: SimulationStep, number: number, totalCents: number, seller: string | null): Promise<void> {
  const s = SIMULATION_STEPS.find((x) => x.key === step);
  if (!s) throw new DomainError('invalid', 'Passo inválido.');
  const received = s.received ? totalCents : 0;
  await guard(tx.query('select public.notification_simulate($1,$2,$3,$4,$5,$6,$7,$8)',
    [org, step, number, totalCents, received, s.diff ? totalCents : 0, 'Maria Souza (simulação)', seller]));
}
