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

// ---------------------------------------------------------------------
// Cadastro incorporado da Meta (botão "Conectar WhatsApp")
// ---------------------------------------------------------------------
export async function platformWhatsappStatus(tx: Tx): Promise<{ appId: string | null; configId: string | null }> {
  const { rows } = await tx.query<{ app_id: string; config_id: string | null }>('select * from public.platform_whatsapp_status()');
  return { appId: rows[0]?.app_id ?? null, configId: rows[0]?.config_id ?? null };
}

export async function savePlatformWhatsappConfig(tx: Tx, configId: string): Promise<void> {
  await guard(tx.query('select public.platform_whatsapp_config_save($1)', [configId.trim()]));
}

export interface EmbeddedConnection { token: string; pin: string | null; phoneNumberId: string; display: string; wabaId: string; businessId: string | null }

export async function connectWhatsappEmbedded(tx: Tx, org: string, c: EmbeddedConnection): Promise<void> {
  await requirePermission(tx, org, 'integrations.manage');
  await guard(tx.query('select public.whatsapp_connect_embedded($1,$2,$3,$4,$5,$6,$7)', [org, c.token, c.pin, c.phoneNumberId, c.display.slice(0, 40), c.wabaId, c.businessId]));
}

// ---------------------------------------------------------------------
// Vários números por empresa (cloud ou coexistência com o app do celular)
// ---------------------------------------------------------------------
export type WhatsappMode = 'cloud' | 'coexistence';
export interface WhatsappNumber {
  id: string; phoneNumberId: string; wabaId: string; display: string; mode: WhatsappMode; status: string; lastError: string | null;
  assigneeUserId: string | null; assigneeName: string | null; onboardedAt: Date; contactsSync: string; historySync: string;
  historyProgress: number; syncError: string | null; syncDeadline: Date | null;
}

export async function whatsappNumbers(tx: Tx, org: string): Promise<WhatsappNumber[]> {
  uuid.parse(org);
  const { rows } = await tx.query(`
    select n.*, p.full_name as assignee_name from public.whatsapp_numbers n left join public.profiles p on p.id = n.assignee_user_id
     where n.organization_id = $1 order by n.created_at, n.id`, [org]);
  return rows.map((r) => ({
    id: r.id, phoneNumberId: r.phone_number_id, wabaId: r.waba_id, display: r.display, mode: r.mode, status: r.status, lastError: r.last_error,
    assigneeUserId: r.assignee_user_id, assigneeName: r.assignee_name ?? null, onboardedAt: r.onboarded_at, contactsSync: r.contacts_sync,
    historySync: r.history_sync, historyProgress: Number(r.history_progress), syncError: r.sync_error,
    // a Meta só aceita o pedido de sincronização nas primeiras 24 h depois do cadastro
    syncDeadline: r.mode === 'coexistence' ? new Date(new Date(r.onboarded_at).getTime() + 24 * 3600_000) : null,
  }));
}

export interface NumberConnection extends EmbeddedConnection { mode: WhatsappMode }

/** Liga (ou religa) um número; o token vai para o cofre. Devolve o id do número. */
export async function connectWhatsappNumber(tx: Tx, org: string, c: NumberConnection): Promise<string> {
  await requirePermission(tx, org, 'integrations.manage');
  const { rows } = await guard(tx.query<{ id: string }>('select public.whatsapp_number_connect($1,$2,$3,$4,$5,$6,$7,$8) as id',
    [org, c.token, c.pin, c.phoneNumberId, c.display.slice(0, 40), c.wabaId, c.businessId, c.mode]));
  return rows[0]!.id;
}

export async function setWhatsappNumberAssignee(tx: Tx, org: string, numberId: string, userId: string | null): Promise<void> {
  uuid.parse(numberId); if (userId) uuid.parse(userId);
  await requirePermission(tx, org, 'integrations.manage');
  await guard(tx.query('select public.whatsapp_number_set_assignee($1,$2,$3)', [org, numberId, userId]));
}

export async function disconnectWhatsappNumber(tx: Tx, org: string, numberId: string): Promise<void> {
  uuid.parse(numberId);
  await requirePermission(tx, org, 'integrations.manage');
  await guard(tx.query('select public.whatsapp_number_disconnect($1,$2)', [org, numberId]));
}

/** Somente serviço: token de um número (no cofre). */
export async function whatsappNumberToken(tx: Tx, phoneNumberId: string): Promise<string | null> {
  const { rows } = await tx.query<{ t: string | null }>('select public.whatsapp_number_token($1) as t', [phoneNumberId]);
  return rows[0]?.t ?? null;
}

export type SyncKind = 'contacts' | 'history';
/** Andamento da sincronização da coexistência (serviço, ou quem administra integrações da empresa do número). */
export async function markWhatsappSync(tx: Tx, phoneNumberId: string, kind: SyncKind, status: string, progress: number | null, error: string | null): Promise<void> {
  await tx.query('select public.whatsapp_number_sync($1,$2,$3,$4,$5)', [phoneNumberId, kind, status, progress, error]);
}

/** Somente serviço: token da empresa (no cofre). */
export async function whatsappOrgToken(tx: Tx, org: string): Promise<string | null> {
  const { rows } = await tx.query<{ t: string | null }>('select public.whatsapp_org_token($1) as t', [org]);
  return rows[0]?.t ?? null;
}

/** Somente serviço: segredo do app da Meta da plataforma (assinatura dos webhooks). */
export async function platformMetaSecret(tx: Tx): Promise<string | null> {
  const { rows } = await tx.query<{ s: string | null }>('select public.platform_meta_secret() as s');
  return rows[0]?.s ?? null;
}
