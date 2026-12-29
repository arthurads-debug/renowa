import type { Tx } from '@nutra/database';
import { EXPECTED_FRUSTRATION, forecast, formatBRL, minutesLabel, PAYMENT_METHOD, waAlert, waParam, type WaAlertKind } from '@nutra/shared';
import { uuid } from '@nutra/validation';
import { z } from 'zod';
import { myPermissions, requirePermission } from './access';
import { attendingNow } from './conversations';
import { guard } from './errors';
import { executiveSummary } from './executive';
import { profitReport } from './profit';
import { toCollect } from './seller-panel';

/** Avisos no WhatsApp da equipe (ver INTEGRATIONS.md). A chave fica no Vault; a tela só sabe a situação. */
export interface WaAlertStatus { display: string | null; name: string | null; phoneStatus: string | null; nameStatus: string | null; templates: Record<string, string>; checkedAt: Date | null; lastError: string | null }
export interface WaAlertRule { id: string; userId: string; name: string; kind: WaAlertKind; hour: number | null; minutes: number | null; phone: string | null }
export interface WaAlertPerson { userId: string; name: string; role: string; phone: string | null }
export interface WaAlertEntry { id: number; name: string; kind: WaAlertKind; template: string; params: string[]; status: string; error: string | null; at: Date }

export async function waAlertStatus(tx: Tx, org: string): Promise<WaAlertStatus | null> {
  const s = (await guard(tx.query<{ s: Record<string, unknown> | null }>('select public.wa_alert_status($1) as s', [org]))).rows[0]!.s;
  if (!s) return null;
  const t = (k: string) => (typeof s[k] === 'string' ? s[k] as string : null);
  return { display: t('display'), name: t('name'), phoneStatus: t('phone_status'), nameStatus: t('name_status'), templates: (s.templates ?? {}) as Record<string, string>, checkedAt: t('checked_at') ? new Date(t('checked_at')!) : null, lastError: t('last_error') };
}
export async function waAlertScreen(tx: Tx, org: string): Promise<{ rules: WaAlertRule[]; people: WaAlertPerson[]; log: WaAlertEntry[] }> {
  await requirePermission(tx, org, 'integrations.manage');
  const people = (await tx.query(`select m.user_id, coalesce(nullif(trim(p.full_name), ''), p.email) as name, m.role_key, m.whatsapp from public.memberships m join public.profiles p on p.id = m.user_id
    where m.organization_id = $1 and m.status = 'active' order by 2`, [org])).rows;
  const who = new Map(people.map((p) => [p.user_id as string, p]));
  const rules = (await tx.query('select id, user_id, kind, hour, minutes from public.wa_alert_rules where organization_id = $1 and active order by created_at', [org])).rows;
  const log = (await tx.query("select id, user_id, kind, template, params, status, error, created_at from public.wa_alert_log where organization_id = $1 and status <> 'skipped' order by created_at desc limit 20", [org])).rows;
  return {
    people: people.map((p) => ({ userId: p.user_id, name: p.name, role: p.role_key, phone: p.whatsapp ?? null })),
    rules: rules.filter((r) => who.has(r.user_id)).map((r) => ({ id: r.id, userId: r.user_id, name: who.get(r.user_id)!.name, kind: r.kind, hour: r.hour, minutes: r.minutes, phone: who.get(r.user_id)!.whatsapp ?? null })),
    log: log.map((l) => ({ id: Number(l.id), name: who.get(l.user_id)?.name ?? 'Ex-membro', kind: l.kind, template: l.template, params: l.params, status: l.status, error: l.error, at: l.created_at })),
  };
}
export async function waAlertConnect(tx: Tx, org: string, c: { token: string; pin: string | null; wabaId: string; phoneId: string; display: string; name: string | null }): Promise<void> {
  await requirePermission(tx, org, 'integrations.manage');
  await guard(tx.query('select public.wa_alert_connect($1,$2,$3,$4,$5,$6,$7)', [org, c.token, c.pin, c.wabaId, c.phoneId, c.display, c.name]));
}
export async function waAlertDisconnect(tx: Tx, org: string): Promise<void> {
  await requirePermission(tx, org, 'integrations.manage');
  await guard(tx.query('select public.wa_alert_disconnect($1)', [org]));
}
const ruleInput = z.object({ userId: uuid, kind: z.enum(['summary', 'collect', 'arrived', 'waiting']), hour: z.coerce.number().int().min(6).max(22).optional(), minutes: z.coerce.number().int().min(15).max(720).optional(),
  agreed: z.literal('on', { message: 'confirme que a pessoa concordou em receber' }) });
export async function waAlertRuleSave(tx: Tx, org: string, raw: unknown): Promise<void> {
  const r = ruleInput.parse(raw); await requirePermission(tx, org, 'integrations.manage');
  const w = waAlert(r.kind)!.when;
  await guard(tx.query('select public.wa_alert_rule_save($1,$2,$3,$4,$5)', [org, r.userId, r.kind, w === 'hour' ? r.hour ?? null : null, w === 'minutes' ? r.minutes ?? null : null]));
}
export async function waAlertRuleRemove(tx: Tx, org: string, id: string): Promise<void> {
  await requirePermission(tx, org, 'integrations.manage');
  await guard(tx.query('select public.wa_alert_rule_remove($1,$2)', [org, uuid.parse(id)]));
}

// ---------- texto de cada aviso, montado com as permissões de quem recebe ----------
export interface AlertDraft { dedupe: string; params: string[]; refs: string[] }
const n = (v: number, one: string, many: string) => `${v.toLocaleString('pt-BR')} ${v === 1 ? one : many}`;
const first = (v: string | null) => v?.trim().split(/\s+/)[0] || 'Cliente';
const HIDDEN = 'sem acesso';
export interface AlertDue { kind: WaAlertKind; role: string; name: string; since: Date; day: string; hour: number; minutes: number | null; lastRefs: string[] }

/** Rascunhos do que sai agora para esta pessoa. `null` em avisos de hora marcada: nada a dizer hoje. */
export async function alertDrafts(tx: Tx, org: string, me: string, d: AlertDue, now = new Date()): Promise<AlertDraft[] | null> {
  const perms = await myPermissions(tx, org); const seller = d.role === 'seller';
  // vendedora: só o dela; gestão: de toda a equipe
  const scope = seller || !perms.has('team.read') ? null : 'all' as const;
  if (d.kind === 'summary') {
    const s = await executiveSummary(tx, org, perms, { from: d.day, to: d.day });
    const p = perms.has('finance.read') && perms.has('reports.read') ? await profitReport(tx, org, { from: d.day, to: d.day }) : null;
    const f = p ? forecast({ sold: p.total.sold, net: p.total.net, profit: p.total.profit, open: p.open }, EXPECTED_FRUSTRATION).profit : null;
    return [{ dedupe: d.day, refs: [], params: [`${d.day.slice(8, 10)}/${d.day.slice(5, 7)}`, s.sales ? formatBRL(s.sales.month.cents) : HIDDEN, s.sales ? n(s.sales.month.orders, 'pedido', 'pedidos') : HIDDEN,
      s.finance ? formatBRL(s.finance.receivedMonthCents) : HIDDEN, s.traffic ? formatBRL(s.traffic.monthCents) : HIDDEN, f === null ? HIDDEN : f < 0 ? `prejuízo de ${formatBRL(-f)}` : formatBRL(f),
      s.finance ? (s.finance.toCollectCount ? `${formatBRL(s.finance.toCollectCents)} em ${n(s.finance.toCollectCount, 'pedido', 'pedidos')}` : 'nada pendente') : HIDDEN] }];
  }
  if (d.kind === 'collect' || d.kind === 'arrived') {
    if (!perms.has('orders.read')) return null;
    const c = await toCollect(tx, org, scope);
    if (d.kind === 'collect') {
      if (!c.rows.length) return null;
      const top = c.rows.slice(0, 3).map((r) => `#${r.number} ${first(r.customerName)} (${formatBRL(r.balanceCents)})`); const more = c.rows.length - top.length;
      const list = more ? `${top.join(', ')} e mais ${more}` : top.length > 1 ? `${top.slice(0, -1).join(', ')} e ${top.at(-1)}` : top[0]!;
      return [{ dedupe: d.day, refs: c.rows.map((r) => r.id), params: [d.name, n(c.rows.length, 'pedido', 'pedidos'), formatBRL(c.totalCents), list] }];
    }
    if (d.hour < 8 || d.hour >= 21) return [];
    // só o que chegou depois da regra criada e nas últimas 24 h: ligar o aviso não despeja o passado
    return c.rows.filter((r) => r.deliveredAt && r.deliveredAt > d.since && now.getTime() - r.deliveredAt.getTime() < 86_400_000)
      .map((r) => ({ dedupe: r.id, refs: [r.id], params: [`#${r.number}`, first(r.customerName), formatBRL(r.balanceCents), r.paymentMethod ? PAYMENT_METHOD[r.paymentMethod] ?? 'a combinar' : 'a combinar'] }));
  }
  if (d.hour < 8 || d.hour >= 20 || !perms.has('conversations.read')) return [];
  const limit = (d.minutes ?? 60) * 60_000;
  const rows = (await attendingNow(tx, org, scope === 'all' ? null : me)).rows.filter((r) => r.stage === 'waiting' && r.replied && now.getTime() - r.since.getTime() >= limit)
    .sort((a, b) => a.since.getTime() - b.since.getTime());
  if (!rows.length || rows.every((r) => d.lastRefs.includes(r.id))) return [];
  const m = Math.floor((now.getTime() - rows[0]!.since.getTime()) / 60_000); const ago = m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  return [{ dedupe: `${d.day}T${String(d.hour).padStart(2, '0')}`, refs: rows.map((r) => r.id), params: [n(rows.length, 'cliente', 'clientes'), minutesLabel(d.minutes ?? 60), `${first(rows[0]!.name)}, há ${ago}`] }];
}

// ---------- somente serviço ----------
export interface AlertConn { org: string; token: string; pin: string | null; wabaId: string; phoneId: string; phoneStatus: string | null; templates: Record<string, string>; checkedAt: Date | null }
export const alertConns = async (tx: Tx, org: string | null = null): Promise<AlertConn[]> => (await tx.query('select * from public.wa_alert_conns($1)', [org])).rows.map((r) => ({
  org: r.organization_id, token: r.token, pin: r.pin, wabaId: r.waba_id, phoneId: r.phone_id, phoneStatus: r.phone_status, templates: r.templates ?? {}, checkedAt: r.checked_at }));
export const alertChecked = (tx: Tx, org: string, c: { phone: string | null; name: string | null; templates: Record<string, string> | null; error: string | null }) =>
  tx.query('select public.wa_alert_checked($1,$2,$3,$4,$5)', [org, c.phone, c.name, c.templates ? JSON.stringify(c.templates) : null, c.error]).then(() => undefined);
export const alertRulesDue = async (tx: Tx): Promise<(AlertDue & { org: string; userId: string })[]> => (await tx.query('select *, to_char(local_day, \'YYYY-MM-DD\') as day_text from public.wa_alert_rules_due()')).rows.map((r) => ({
  org: r.organization_id, userId: r.user_id, kind: r.kind, role: r.role_key, name: r.name, since: r.since, day: r.day_text, hour: r.local_hour, minutes: r.minutes, lastRefs: r.last_refs ?? [] }));
export const alertEnqueue = async (tx: Tx, org: string, user: string, kind: string, d: AlertDraft, skip = false): Promise<number | null> => {
  const id = (await tx.query('select public.wa_alert_enqueue($1,$2,$3,$4,$5,$6,$7,$8) as id', [org, user, kind, d.dedupe, waAlert(kind)!.template, d.params.map(waParam), d.refs, skip])).rows[0].id; return id === null ? null : Number(id);
};
export const alertTake = async (tx: Tx, org: string, limit: number, only: number | null = null) => (await tx.query('select * from public.wa_alert_take($1,$2,$3)', [org, limit, only])).rows.map((r) => ({ id: Number(r.id), phone: r.phone as string, template: r.template as string, params: r.params as string[] }));
export const alertDone = (tx: Tx, id: number, external: string | null, error: string | null, retry = false) => tx.query('select public.wa_alert_done($1,$2,$3,$4)', [id, external, error, retry]).then(() => undefined);
/** Entregue, lida ou recusada, avisado pela Meta. */
export const alertReceipt = (tx: Tx, external: string, status: string, error: string | null) => tx.query('select public.wa_alert_receipt($1,$2,$3)', [external, status, error]).then(() => undefined);
