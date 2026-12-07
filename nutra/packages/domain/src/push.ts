import type { Tx } from '@nutra/database';
import { memberWhatsappInput, pushSubscriptionInput, uuid } from '@nutra/validation';
import { guard } from './errors';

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
