import type { Tx } from '@nutra/database';
import { uuid } from '@nutra/validation';
import { requirePermission } from './access';
import { DomainError, guard } from './errors';

/**
 * AfterPay (afterpaylog.com): webhook de saída + API v1 (docs oficiais lidas em 08/12/2026, ver INTEGRATIONS.md).
 * Segredo e token ficam no Supabase Vault; a tela só sabe se existem.
 */

export interface AfterpayStatus {
  hasSecret: boolean; hasToken: boolean; account: string | null;
  historyDoneAt: Date | null; lastSyncAt: Date | null; lastWebhookAt: Date | null; lastError: string | null;
  orders: number; events24h: number;
  recent: { event: string; order: string | null; result: string | null; at: Date }[];
}

const date = (v: unknown) => (typeof v === 'string' ? new Date(v) : null);

export async function afterpayStatus(tx: Tx, orgId: string): Promise<AfterpayStatus> {
  await requirePermission(tx, orgId, 'integrations.read');
  const { rows } = await guard(tx.query<{ s: Record<string, unknown> }>('select public.afterpay_status($1) as s', [orgId]));
  const s = rows[0]?.s ?? {};
  const recent = Array.isArray(s.recent) ? (s.recent as Record<string, unknown>[]) : [];
  return {
    hasSecret: s.has_secret === true, hasToken: s.has_token === true, account: typeof s.account === 'string' ? s.account : null,
    historyDoneAt: date(s.history_done_at), lastSyncAt: date(s.last_sync_at), lastWebhookAt: date(s.last_webhook_at),
    lastError: typeof s.last_error === 'string' ? s.last_error : null,
    orders: Number(s.orders ?? 0), events24h: Number(s.events_24h ?? 0),
    recent: recent.map((r) => ({ event: String(r.event ?? ''), order: typeof r.order === 'string' ? r.order : null,
      result: typeof r.result === 'string' ? r.result : null, at: new Date(String(r.at)) })),
  };
}

export type AfterpayKind = 'webhook_secret' | 'api_token';

export async function afterpaySave(tx: Tx, orgId: string, kind: AfterpayKind, value: string): Promise<void> {
  await requirePermission(tx, orgId, 'integrations.manage');
  const v = value.trim();
  if (v.length < 16 || v.length > 500 || /\s/.test(v)) throw new DomainError('invalid', 'Valor inválido: copie de novo da AfterPay.');
  await guard(tx.query('select public.afterpay_save($1,$2,$3)', [orgId, kind, v]));
}

export async function afterpayDisconnect(tx: Tx, orgId: string): Promise<void> {
  await requirePermission(tx, orgId, 'integrations.manage');
  await guard(tx.query('select public.afterpay_disconnect($1)', [orgId]));
}

export interface AfterpayPerson { code: string; role: string | null; userId: string | null; orders: number; firstSeenAt: Date }

export async function listAfterpayPeople(tx: Tx, orgId: string): Promise<AfterpayPerson[]> {
  await requirePermission(tx, orgId, 'integrations.read');
  const { rows } = await tx.query('select code, role, user_id, orders, first_seen_at from public.afterpay_people where organization_id = $1 order by orders desc, code', [orgId]);
  return rows.map((r) => ({ code: r.code, role: r.role, userId: r.user_id, orders: Number(r.orders), firstSeenAt: r.first_seen_at }));
}

/** Liga (ou desliga, com userId vazio) uma pessoa da AfterPay a um membro; devolve quantos pedidos mudaram de vendedor. */
export async function linkAfterpayPerson(tx: Tx, orgId: string, code: string, userId: string | null): Promise<number> {
  await requirePermission(tx, orgId, 'integrations.manage');
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{2,40}$/.test(code)) throw new DomainError('invalid', 'Código inválido.');
  const user = userId ? uuid.parse(userId) : null;
  const { rows } = await guard(tx.query<{ n: number }>('select public.afterpay_person_link($1,$2,$3) as n', [orgId, code, user]));
  return Number(rows[0]?.n ?? 0);
}

// ---------------------------------------------------------------------
// Somente serviço (rotina e webhook): o banco recusa outros papéis.
// ---------------------------------------------------------------------

export async function afterpayCredentials(tx: Tx, orgId: string): Promise<{ webhookSecret: string | null; apiToken: string | null } | null> {
  const { rows } = await tx.query<{ webhook_secret: string | null; api_token: string | null }>('select * from public.afterpay_credentials($1)', [orgId]);
  const r = rows[0];
  return r ? { webhookSecret: r.webhook_secret, apiToken: r.api_token } : null;
}

export interface AfterpaySyncTarget { orgId: string; cursor: Date | null; page: number; history: boolean }

export async function afterpaySyncTargets(tx: Tx): Promise<AfterpaySyncTarget[]> {
  const { rows } = await tx.query('select * from public.afterpay_sync_targets()');
  return rows.map((r) => ({ orgId: r.organization_id, cursor: r.cursor_at, page: Number(r.page), history: r.history === true }));
}

export async function afterpaySyncSave(tx: Tx, orgId: string, s: { cursor: Date | null; page: number; done: boolean; account: string | null; error: string | null }): Promise<void> {
  await tx.query('select public.afterpay_sync_save($1,$2,$3,$4,$5,$6)', [orgId, s.cursor, s.page, s.done, s.account, s.error]);
}

export interface AfterpayApplyInput {
  key: string | null; status: string; order: Record<string, unknown>;
  extra: { tracking_code?: string | null; carrier?: string | null; payment_status?: string | null; created_at?: string | null; label?: string | null };
  at: Date | null; quiet: boolean;
}

export async function afterpayApply(tx: Tx, orgId: string, i: AfterpayApplyInput): Promise<string> {
  const { rows } = await tx.query<{ r: string }>('select public.afterpay_apply($1,$2,$3,$4,$5,$6,$7) as r',
    [orgId, i.key, i.status, JSON.stringify(i.order), JSON.stringify(i.extra), i.at, i.quiet]);
  // O aviso (webhook) não traz a data da venda; a listagem traz: corrige pedido gravado com a hora do aviso.
  const created = i.extra.created_at && !Number.isNaN(Date.parse(i.extra.created_at)) ? new Date(i.extra.created_at) : null;
  const code = typeof i.order.code === 'string' ? i.order.code : null;
  if (created && code) await tx.query('select public.afterpay_set_created($1,$2,$3)', [orgId, code, created]);
  return rows[0]?.r ?? '';
}
