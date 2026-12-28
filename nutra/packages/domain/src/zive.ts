import type { Tx } from '@nutra/database';
import { z } from 'zod';
import { uuid } from '@nutra/validation';
import { requirePermission } from './access';
import { guard } from './errors';

/** ZiveChatz: conversas só para leitura (ver INTEGRATIONS.md). O acesso fica no Vault; a tela só sabe a situação. */
export interface ZiveConn { id: number; name: string; number: string | null; status: string | null }
export interface ZiveStatus {
  connections: ZiveConn[]; connectionId: number | null; connectionName: string | null; connectionNumber: string | null; sellerId: string | null; sellerName: string | null;
  since: string | null; lastOkAt: Date | null; lastError: string | null; needsLogin: boolean; historyDone: boolean; pending: number; conversations: number;
  /** última mensagem automática do funil: depois dela, quem escreve é a atendente */ funnelEnd: string | null; funnelLast: Date | null;
}
export async function ziveStatus(tx: Tx, org: string): Promise<ZiveStatus | null> {
  const s = (await guard(tx.query<{ s: Record<string, unknown> | null }>('select public.zive_status($1) as s', [org]))).rows[0]!.s;
  if (!s) return null;
  const t = (k: string) => (typeof s[k] === 'string' ? s[k] as string : null);
  return { connections: s.connections as ZiveConn[], connectionId: s.connection_id === null ? null : Number(s.connection_id), connectionName: t('connection_name'), connectionNumber: t('connection_number'),
    sellerId: t('seller_id'), sellerName: t('seller_name'), since: t('since'), lastOkAt: t('last_ok_at') ? new Date(t('last_ok_at')!) : null, lastError: t('last_error'), needsLogin: s.needs_login === true,
    historyDone: s.history_done === true, pending: Number(s.pending), conversations: Number(s.conversations),
    funnelEnd: t('funnel_end'), funnelLast: t('funnel_last') ? new Date(t('funnel_last')!) : null };
}
export async function ziveClientId(tx: Tx, org: string, redirect: string): Promise<string | null> {
  return (await guard(tx.query<{ c: string | null }>('select public.zive_client($1,$2) as c', [org, redirect]))).rows[0]!.c;
}
export async function ziveBegin(tx: Tx, org: string, l: { stateHash: string; verifier: string; clientId: string; redirect: string }): Promise<void> {
  await guard(tx.query('select public.zive_begin($1,$2,$3,$4,$5)', [org, l.stateHash, l.verifier, l.clientId, l.redirect]));
}
export async function ziveTake(tx: Tx, org: string, stateHash: string): Promise<{ verifier: string; clientId: string; redirect: string } | null> {
  const r = (await guard(tx.query('select * from public.zive_take($1,$2)', [org, stateHash]))).rows[0];
  return r ? { verifier: r.verifier, clientId: r.client_id, redirect: r.redirect_uri } : null;
}
export async function ziveStore(tx: Tx, org: string, l: { clientId: string; redirect: string; tokens: unknown; connections: ZiveConn[] }): Promise<void> {
  await guard(tx.query('select public.zive_store($1,$2,$3,$4,$5)', [org, l.clientId, l.redirect, JSON.stringify(l.tokens), JSON.stringify(l.connections)]));
}
const chooseInput = z.object({ connectionId: z.coerce.number().int().positive(), sellerId: uuid, since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'escolha a data') });
export async function ziveChoose(tx: Tx, org: string, raw: unknown): Promise<void> {
  const c = chooseInput.parse(raw);
  await requirePermission(tx, org, 'integrations.manage');
  await guard(tx.query('select public.zive_choose($1,$2,$3,$4)', [org, c.connectionId, c.sellerId, c.since]));
}
/** Troca a última mensagem do funil e refaz as marcas; devolve quantas conversas chegaram ao fim. */
export async function ziveFunnelEnd(tx: Tx, org: string, text: string): Promise<number> {
  await requirePermission(tx, org, 'integrations.manage');
  return Number((await guard(tx.query('select public.zive_funnel_end($1,$2) as n', [org, text.slice(0, 400)]))).rows[0].n);
}
export async function ziveDisconnect(tx: Tx, org: string, erase: boolean): Promise<void> {
  await requirePermission(tx, org, 'integrations.manage');
  await guard(tx.query('select public.zive_disconnect($1,$2)', [org, erase]));
}

// ---------- somente serviço ----------
export interface ZiveJob { org: string; clientId: string; tokens: string; connectionId: number; since: Date; cursorAt: Date | null; page: number; historyDone: boolean }
export async function ziveClaim(tx: Tx, org: string | null = null): Promise<ZiveJob[]> {
  return (await tx.query('select * from public.zive_claim($1)', [org])).rows.map((r) => ({ org: r.organization_id, clientId: r.client_id, tokens: r.tokens, connectionId: Number(r.connection_id),
    since: r.since, cursorAt: r.cursor_at, page: r.backfill_page, historyDone: r.backfill_done }));
}
export async function ziveTokens(tx: Tx, org: string): Promise<{ clientId: string; tokens: string } | null> {
  const r = (await tx.query('select * from public.zive_tokens($1)', [org])).rows[0];
  return r ? { clientId: r.client_id, tokens: r.tokens } : null;
}
export const ziveTokensSave = (tx: Tx, org: string, tokens: unknown) => tx.query('select public.zive_tokens_save($1,$2)', [org, JSON.stringify(tokens)]).then(() => undefined);
export const ziveSeen = (tx: Tx, org: string, list: { id: number; number: string; name: string | null; at: string }[]) => tx.query('select public.zive_seen($1,$2)', [org, JSON.stringify(list)]).then(() => undefined);
export const zivePending = async (tx: Tx, org: string, limit: number) => (await tx.query('select * from public.zive_pending($1,$2)', [org, limit])).rows.map((r) => ({ id: Number(r.ticket_id), seen: r.seen as string }));
export const ziveFailed = (tx: Tx, org: string, ticket: number) => tx.query('select public.zive_failed($1,$2)', [org, ticket]).then(() => undefined);
export async function ziveIngest(tx: Tx, org: string, ticket: number, seen: string, messages: unknown[]): Promise<number> {
  return Number((await tx.query('select public.zive_ingest($1,$2,$3,$4) as n', [org, ticket, seen, JSON.stringify(messages)])).rows[0].n);
}
export async function ziveProgress(tx: Tx, org: string, p: { cursor?: string | null; page?: number | null; /** true: histórico completo; false: refazer; ausente: como está */ done?: boolean; error?: string | null; login?: boolean }): Promise<void> {
  await tx.query('select public.zive_progress($1,$2,$3,$4,$5,$6)', [org, p.cursor ?? null, p.page ?? null, p.done ?? null, p.error ?? null, p.login ?? false]);
}
