import type { Tx } from '@nutra/database';
import { uuid, waConnectInput, waSendInput } from '@nutra/validation';
import { requirePermission } from './access';
import { guard } from './errors';

/** Conexão do WhatsApp da organização (dados não sensíveis: id do número, exibição, conta). */
export interface WhatsappConnection { status: string; phoneNumberId: string | null; display: string | null; wabaId: string | null; lastError: string | null; lastTestedAt: Date | null }

export async function whatsappConnection(tx: Tx, org: string): Promise<WhatsappConnection> {
  const { rows } = await tx.query(`select status, config, last_error, last_tested_at from public.integration_connections where organization_id = $1 and provider = 'whatsapp_cloud'`, [org]);
  const r = rows[0];
  const c = (r?.config ?? {}) as Record<string, string>;
  return { status: r?.status ?? 'awaiting_credentials', phoneNumberId: c.phone_number_id ?? null, display: c.display ?? null, wabaId: c.waba_id ?? null, lastError: r?.last_error ?? null, lastTestedAt: r?.last_tested_at ?? null };
}

export async function connectWhatsapp(tx: Tx, org: string, raw: unknown): Promise<void> {
  const i = waConnectInput.parse(raw);
  await requirePermission(tx, org, 'integrations.manage');
  await guard(tx.query('select public.whatsapp_connect($1,$2,$3,$4)', [org, i.phoneNumberId, i.display, i.wabaId]));
}

export async function disconnectWhatsapp(tx: Tx, org: string): Promise<void> {
  await requirePermission(tx, org, 'integrations.manage');
  await guard(tx.query('select public.whatsapp_disconnect($1)', [org]));
}

export async function integrationFailed(tx: Tx, org: string, provider: string, error: string): Promise<void> {
  await guard(tx.query('select public.integration_failed($1,$2,$3)', [org, provider, error]));
}

export interface SendTicket { messageId: number; waId: string; phoneNumberId: string; windowOpen: boolean }

/** Grava a mensagem na fila (pessoa: precisa poder responder; serviço: automações). */
export async function sendBegin(tx: Tx, org: string, raw: unknown, kind: 'text' | 'template' = 'text'): Promise<SendTicket> {
  const i = waSendInput.parse(raw);
  const { rows } = await guard(tx.query('select * from public.conversation_send_begin($1,$2,$3,$4)', [org, i.conversationId, i.body, kind]));
  const r = rows[0]!;
  return { messageId: Number(r.message_id), waId: r.wa_id, phoneNumberId: r.phone_number_id, windowOpen: r.window_open === true };
}

export async function sendFinish(tx: Tx, org: string, messageId: number, externalId: string | null, error: string | null): Promise<void> {
  await guard(tx.query('select public.conversation_send_finish($1,$2,$3,$4)', [org, messageId, externalId, error]));
}

/** Texto recente da conversa (usado pela IA para resumir e sugerir respostas). */
export async function conversationText(tx: Tx, org: string, conversationId: string, limit = 60): Promise<{ who: string; text: string }[]> {
  uuid.parse(conversationId);
  await requirePermission(tx, org, 'conversations.read');
  const { rows } = await tx.query(`
    select direction, kind, body from (
      select m.direction, m.kind, m.body, m.occurred_at, m.id from public.conversation_messages m
       where m.organization_id = $1 and m.conversation_id = $2 and m.body is not null and m.kind <> 'system'
       order by m.occurred_at desc, m.id desc limit $3) x order by occurred_at, id`, [org, conversationId, limit]);
  return rows.map((r) => ({ who: r.direction === 'in' ? 'Cliente' : r.direction === 'out' ? 'Atendente' : 'Nota interna', text: String(r.body) }));
}
