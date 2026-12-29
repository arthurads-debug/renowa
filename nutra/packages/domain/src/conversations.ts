import type { Tx } from '@nutra/database';
import {
  conversationAgentInput, conversationAssignInput, conversationFilter, conversationLinkInput, conversationNoteInput, conversationSettingsInput,
  conversationStatusInput, customerInput, uuid,
} from '@nutra/validation';
import { requirePermission } from './access';
import { DomainError, guard } from './errors';

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

// =====================================================================
// Painel e caixa de entrada
// =====================================================================
export interface ConversationSummary { queue: number; mine: number; mineUnread: number; open: number; pending: number; waitingReply: number; closedToday: number }

export async function conversationSummary(tx: Tx, org: string): Promise<ConversationSummary> {
  await requirePermission(tx, org, 'conversations.read');
  const s = (await guard(tx.query<{ s: Record<string, unknown> }>('select public.conversation_summary($1) as s', [org]))).rows[0]!.s;
  return {
    queue: n(s.queue), mine: n(s.mine), mineUnread: n(s.mine_unread), open: n(s.open), pending: n(s.pending),
    waitingReply: n(s.waiting_reply), closedToday: n(s.closed_today),
  };
}

/** Atendimentos no período (dias no fuso do negócio): conversas com mensagem recebida, novas e encerradas. A RLS limita ao que a pessoa vê. */
export interface ServicePeriod { attended: number; started: number; closed: number; replied: number }
export async function servicePeriod(tx: Tx, org: string, from: string, to: string): Promise<ServicePeriod> {
  await requirePermission(tx, org, 'conversations.read');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new DomainError('invalid', 'Período inválido.');
  const r = (await guard(tx.query(`
    with b as (select ($2::date)::timestamp at time zone 'America/Belem' as s, ($3::date + 1)::timestamp at time zone 'America/Belem' as e)
    select (select count(distinct m.conversation_id) from public.conversation_messages m, b where m.organization_id = $1 and m.direction = 'in' and m.occurred_at >= b.s and m.occurred_at < b.e) as attended,
           (select count(distinct m.conversation_id) from public.conversation_messages m, b where m.organization_id = $1 and m.direction = 'out' and m.occurred_at >= b.s and m.occurred_at < b.e) as replied,
           (select count(*) from public.conversations c, b where c.organization_id = $1 and c.created_at >= b.s and c.created_at < b.e) as started,
           (select count(*) from public.conversations c, b where c.organization_id = $1 and c.closed_at >= b.s and c.closed_at < b.e) as closed`,
    [org, from, to]))).rows[0]!;
  return { attended: n(r.attended), started: n(r.started), closed: n(r.closed), replied: n(r.replied) };
}

export interface ConversationRow {
  id: string; contactName: string | null; waId: string; customerId: string | null; customerName: string | null; status: string;
  assigneeId: string | null; assigneeName: string | null; unread: number; lastMessageAt: Date; lastInboundAt: Date | null; preview: string | null;
  /** 'zivechatz': veio de lá, só para leitura (enquanto o atendimento não for aberto no Nutra). */ source: string | null;
  /** Depois do funil da ZiveChatz, nas últimas 24 h e ainda sem pedido. */ stage: AttendStage | null;
}
/** attending: a atendente já falou com a pessoa; waiting: terminou o funil e ninguém atendeu, tenha escrito ou não. A regra fica no banco (private.zive_stage). */
export type AttendStage = 'attending' | 'waiting';
const STAGE = 'private.zive_stage(c)';

const mapRow = (r: Record<string, unknown>): ConversationRow => ({
  id: r.id as string, contactName: r.contact_name as string | null, waId: r.contact_wa_id as string, customerId: r.customer_id as string | null,
  customerName: r.customer_name as string | null, status: r.status as string, assigneeId: r.assignee_user_id as string | null,
  assigneeName: r.assignee_name as string | null, unread: n(r.unread_count), lastMessageAt: r.last_message_at as Date,
  lastInboundAt: r.last_inbound_at as Date | null, preview: r.last_preview as string | null, source: r.source as string | null, stage: (r.stage as AttendStage | null) ?? null,
});

export interface AttendingRow { id: string; name: string | null; waId: string; stage: 'attending' | 'waiting'; assigneeId: string | null; assigneeName: string | null; /** começo do atendimento, ou fim do funil para quem espera */ since: Date;
  lastMessageAt: Date; /** a última mensagem é do cliente: ele espera resposta */ clientWaits: boolean; /** escreveu depois do fim do funil */ replied: boolean }
export interface AttendEvent { at: Date; kind: 'handoff' | 'attendant'; conversationId: string; who: string; attendant: string | null }
export interface Attending { rows: AttendingRow[]; attending: number; clientWaits: number; waiting: number; events: AttendEvent[] }
/** Quem terminou o funil da ZiveChatz: ainda sem atendimento, ou com a atendente. A RLS limita ao que a pessoa vê. */
export async function attendingNow(tx: Tx, org: string, /** só as conversas desta pessoa */ of: string | null = null): Promise<Attending> {
  await requirePermission(tx, org, 'conversations.read');
  const all = (await tx.query(`
    select c.id, coalesce(nullif(trim(cu.name), ''), nullif(trim(c.contact_name), '')) as name, c.contact_wa_id, c.assignee_user_id, c.funnel_ended_at, c.attended_at, c.last_message_at,
           coalesce(c.last_inbound_at >= c.last_message_at, false) as client_waits, coalesce(c.last_inbound_at > c.funnel_ended_at, false) as replied, coalesce(nullif(trim(p.full_name), ''), p.email) as assignee_name, ${STAGE} as stage
      from public.conversations c left join public.customers cu on cu.id = c.customer_id left join public.profiles p on p.id = c.assignee_user_id
     where c.organization_id = $1 and c.funnel_ended_at is not null and c.last_message_at > now() - interval '24 hours'
       and ($2::uuid is null or c.assignee_user_id = $2)`, [org, of])).rows;
  const rows = all.filter((r) => r.stage === 'attending' || r.stage === 'waiting').map((r): AttendingRow => ({ id: r.id, name: r.name, waId: r.contact_wa_id, stage: r.stage, assigneeId: r.assignee_user_id, assigneeName: r.assignee_name,
    since: r.stage === 'waiting' ? r.funnel_ended_at : r.attended_at, lastMessageAt: r.last_message_at, clientWaits: r.client_waits, replied: r.replied }));
  // sem atendimento: primeiro quem escreveu, depois quem acabou de terminar (ainda dá para atender na hora);
  // em atendimento: quem espera resposta há mais tempo, depois as conversas mais recentes
  const rank = (r: AttendingRow) => (r.stage === 'waiting' ? (r.replied ? 0 : 1) : r.clientWaits ? 2 : 3);
  const key = (r: AttendingRow) => (r.stage === 'waiting' ? -r.since.getTime() : r.clientWaits ? r.lastMessageAt.getTime() : -r.lastMessageAt.getTime());
  rows.sort((a, b) => rank(a) - rank(b) || key(a) - key(b));
  const day = Date.now() - 86_400_000; const first = (v: string | null) => v?.trim().split(/\s+/)[0] ?? null;
  const events = all.flatMap((r) => [{ at: r.funnel_ended_at as Date, kind: 'handoff' as const }, ...(r.attended_at ? [{ at: r.attended_at as Date, kind: 'attendant' as const }] : [])]
    .map((e) => ({ ...e, conversationId: r.id as string, who: first(r.name) ?? 'Contato', attendant: first(r.assignee_name) })))
    .filter((e) => e.at.getTime() >= day).sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 30);
  const count = (f: (r: AttendingRow) => boolean) => rows.filter(f).length;
  return { rows, attending: count((r) => r.stage === 'attending'), clientWaits: count((r) => r.stage === 'attending' && r.clientWaits), waiting: count((r) => r.stage === 'waiting'), events };
}

/** Quantas conversas da ZiveChatz a pessoa vê (a RLS limita às dela). */
export async function ziveConversations(tx: Tx, org: string): Promise<number> {
  return n((await tx.query("select count(*) as n from public.conversations where organization_id = $1 and source = 'zivechatz'", [org])).rows[0]!.n);
}
/** Conversa mais recente do cliente que a pessoa pode ver. */
export async function customerConversation(tx: Tx, org: string, customerId: string): Promise<string | null> {
  uuid.parse(customerId);
  return (await tx.query('select id from public.conversations where organization_id = $1 and customer_id = $2 order by last_message_at desc limit 1', [org, customerId])).rows[0]?.id ?? null;
}

/** A RLS já restringe: sem "ver toda a equipe", só aparecem a fila e os atendimentos da própria pessoa. */
export async function listConversations(tx: Tx, org: string, raw: unknown = {}): Promise<{ rows: ConversationRow[]; total: number }> {
  const f = conversationFilter.parse(raw);
  await requirePermission(tx, org, 'conversations.read');
  const q = f.q ? `%${f.q.toLowerCase()}%` : null;
  const qd = f.q ? f.q.replace(/\D/g, '') : '';
  const { rows } = await tx.query(`
    select c.id, c.contact_name, c.contact_wa_id, c.customer_id, cu.name as customer_name, c.status, c.assignee_user_id,
           coalesce(nullif(trim(p.full_name), ''), p.email) as assignee_name, c.unread_count, c.last_message_at, c.last_inbound_at, c.last_preview, c.source, ${STAGE} as stage,
           count(*) over() as total
      from public.conversations c
      left join public.customers cu on cu.id = c.customer_id
      left join public.profiles p on p.id = c.assignee_user_id
     where c.organization_id = $1
       and case $2
             when 'mine' then c.status <> 'closed' and c.assignee_user_id = auth.uid()
             when 'queue' then c.status <> 'closed' and c.assignee_user_id is null
             when 'open' then c.status = 'open'
             when 'pending' then c.status = 'pending'
             when 'closed' then c.status = 'closed' and c.source is null
             when 'zivechatz' then c.source = 'zivechatz'
             when 'attending' then ${STAGE} = 'attending'
             when 'waiting' then ${STAGE} = 'waiting'
             else true end
       and ($3::uuid is null or c.assignee_user_id = $3)
       and ($4::text is null or lower(coalesce(c.contact_name, '')) like $4 or lower(coalesce(cu.name, '')) like $4
            or ($5 <> '' and c.contact_wa_id like '%' || $5 || '%'))
     order by case when c.status <> 'closed' and c.unread_count > 0 then 0 else 1 end, c.last_message_at desc
     limit $6 offset $7`, [org, f.box, f.assignee ?? null, q, qd, f.limit, f.offset]);
  return { total: n(rows[0]?.total), rows: rows.map(mapRow) };
}

export interface ConversationMessage {
  id: number; direction: 'in' | 'out' | 'internal'; kind: string; body: string | null; status: string | null; error: string | null;
  authorName: string | null; at: Date;
}
export interface ConversationOrder { id: string; number: number; totalCents: number; commercial: string; logistics: string; financial: string; createdAt: Date }

export async function getConversation(tx: Tx, org: string, id: string) {
  uuid.parse(id);
  await requirePermission(tx, org, 'conversations.read');
  const { rows } = await tx.query(`
    select c.*, ${STAGE} as stage, cu.name as customer_name, cu.phone as customer_phone, coalesce(nullif(trim(p.full_name), ''), p.email) as assignee_name,
           cp.name as campaign_name, cp.code as campaign_code
      from public.conversations c left join public.customers cu on cu.id = c.customer_id left join public.profiles p on p.id = c.assignee_user_id
      left join public.campaigns cp on cp.id = c.campaign_id
     where c.organization_id = $1 and c.id = $2`, [org, id]);
  if (!rows[0]) throw new DomainError('not_found', 'Atendimento não encontrado.');
  const msgs = (await tx.query(`
    select * from (
      select m.id, m.direction, m.kind, m.body, m.status, m.error, m.occurred_at, coalesce(nullif(trim(p.full_name), ''), p.email) as author
        from public.conversation_messages m left join public.profiles p on p.id = m.author_user_id
       where m.organization_id = $1 and m.conversation_id = $2 order by m.occurred_at desc, m.id desc limit 300) x
     order by occurred_at, id`, [org, id])).rows;
  return {
    conversation: { ...mapRow(rows[0]), customerPhone: rows[0].customer_phone as string | null, createdAt: rows[0].created_at as Date, closedAt: rows[0].closed_at as Date | null,
      origin: {
        campaignId: rows[0].campaign_id as string | null, campaignName: rows[0].campaign_name as string | null, campaignCode: rows[0].campaign_code as string | null,
        attribution: rows[0].attribution as string | null, adSourceId: rows[0].ad_source_id as string | null, adHeadline: rows[0].ad_headline as string | null,
      } },
    messages: msgs.map((m) => ({ id: n(m.id), direction: m.direction, kind: m.kind, body: m.body, status: m.status, error: m.error, authorName: m.author, at: m.occurred_at })) as ConversationMessage[],
  };
}

/** Pedidos aparecem só para quem pode ver pedidos (RLS). Sem a permissão, a lista vem vazia. */
export async function conversationOrders(tx: Tx, org: string, conversationId: string, customerId: string | null): Promise<ConversationOrder[]> {
  uuid.parse(conversationId);
  const { rows } = await tx.query(`select id, number, total_cents, commercial_status, logistics_status, financial_status, created_at
      from public.orders where organization_id = $1 and (conversation_id = $2 or ($3::uuid is not null and customer_id = $3))
      order by (conversation_id is not distinct from $2) desc, created_at desc limit 10`, [org, conversationId, customerId]);
  return rows.map((o) => ({ id: o.id, number: n(o.number), totalCents: n(o.total_cents), commercial: o.commercial_status, logistics: o.logistics_status,
    financial: o.financial_status, createdAt: o.created_at }));
}

// =====================================================================
// Ações
// =====================================================================
export async function assignConversation(tx: Tx, org: string, raw: unknown): Promise<void> {
  const a = conversationAssignInput.parse(raw);
  await requirePermission(tx, org, 'conversations.assign');
  await guard(tx.query('select public.conversation_assign($1,$2,$3,$4)', [org, a.conversationId, a.userId ?? null, a.note ?? null]));
}

export async function claimConversation(tx: Tx, org: string, conversationId: string): Promise<void> {
  uuid.parse(conversationId);
  await requirePermission(tx, org, 'conversations.reply');
  await guard(tx.query('select public.conversation_claim($1,$2)', [org, conversationId]));
}

export async function setConversationStatus(tx: Tx, org: string, raw: unknown): Promise<void> {
  const s = conversationStatusInput.parse(raw);
  await guard(tx.query('select public.conversation_set_status($1,$2,$3)', [org, s.conversationId, s.status]));
}

export async function addConversationNote(tx: Tx, org: string, raw: unknown): Promise<void> {
  const s = conversationNoteInput.parse(raw);
  await guard(tx.query('select public.conversation_add_note($1,$2,$3)', [org, s.conversationId, s.body]));
}

export async function markConversationRead(tx: Tx, org: string, conversationId: string): Promise<void> {
  uuid.parse(conversationId);
  await tx.query('select public.conversation_mark_read($1,$2)', [org, conversationId]);
}

export async function linkConversationCustomer(tx: Tx, org: string, raw: unknown): Promise<void> {
  const s = conversationLinkInput.parse(raw);
  await guard(tx.query('select public.conversation_link_customer($1,$2,$3)', [org, s.conversationId, s.customerId ?? null]));
}

/** Cadastra o contato como cliente (telefone do WhatsApp) e já vincula ao atendimento, na mesma transação. */
export async function createCustomerFromConversation(tx: Tx, org: string, conversationId: string, raw: unknown): Promise<string> {
  uuid.parse(conversationId);
  const c = customerInput.parse(raw);
  await requirePermission(tx, org, 'customers.manage');
  const { rows } = await guard(tx.query<{ id: string }>(
    'insert into public.customers (organization_id, name, phone, email, notes, tags, owner_user_id) values ($1,$2,$3,$4,$5,$6,auth.uid()) returning id',
    [org, c.name, c.phone ?? null, c.email ?? null, c.notes ?? null, c.tags]));
  await guard(tx.query('select public.conversation_link_customer($1,$2,$3)', [org, conversationId, rows[0]!.id]));
  return rows[0]!.id;
}

// =====================================================================
// Distribuição e atendentes
// =====================================================================
export interface ConversationAgent { userId: string; name: string; role: string; active: boolean; maxOpen: number; openNow: number; configured: boolean }

export async function conversationSettings(tx: Tx, org: string) {
  await requirePermission(tx, org, 'conversations.read');
  const s = (await tx.query('select assignment_mode, keep_previous_agent from public.conversation_settings where organization_id = $1', [org])).rows[0];
  const agents = (await tx.query(`
    select m.user_id, coalesce(nullif(trim(p.full_name), ''), p.email) as name, m.role_key, a.active, a.max_open,
           (select count(*) from public.conversations c where c.organization_id = $1 and c.assignee_user_id = m.user_id and c.status <> 'closed') as open_now
      from public.memberships m join public.profiles p on p.id = m.user_id
      join public.role_permissions rp on rp.role_key = m.role_key and rp.permission_key = 'conversations.reply'
      left join public.conversation_agents a on a.organization_id = m.organization_id and a.user_id = m.user_id
     where m.organization_id = $1 and m.status = 'active' order by name`, [org])).rows;
  return {
    mode: (s?.assignment_mode ?? 'manual') as 'manual' | 'round_robin' | 'least_load',
    keepPrevious: s?.keep_previous_agent ?? true,
    agents: agents.map((a) => ({ userId: a.user_id, name: a.name, role: a.role_key, active: a.active === true, maxOpen: a.max_open ?? 40,
      openNow: n(a.open_now), configured: a.active !== null })) as ConversationAgent[],
  };
}

export async function configureConversations(tx: Tx, org: string, raw: unknown): Promise<void> {
  const s = conversationSettingsInput.parse(raw);
  await requirePermission(tx, org, 'conversations.assign');
  await guard(tx.query('select public.conversation_configure($1,$2,$3)', [org, s.mode, s.keepPrevious]));
}

export async function setConversationAgent(tx: Tx, org: string, raw: unknown): Promise<void> {
  const s = conversationAgentInput.parse(raw);
  await requirePermission(tx, org, 'conversations.assign');
  await guard(tx.query('select public.conversation_set_agent($1,$2,$3,$4)', [org, s.userId, s.active, s.maxOpen]));
}

// =====================================================================
// Entrada pelo webhook (somente com transação de serviço)
// =====================================================================
export interface InboundMessage { waId: string; name: string | null; externalId: string; kind: string; body: string | null; at: Date | null }
export interface StatusUpdate { externalId: string; status: string; error: string | null }

/** Organização dona do número (tabela de números; reserva: conexão antiga da integração). */
export async function orgForPhoneNumber(tx: Tx, phoneNumberId: string): Promise<string | null> {
  const n = await tx.query<{ id: string }>('select organization_id as id from public.whatsapp_numbers where phone_number_id = $1', [phoneNumberId]);
  if (n.rows.length === 1) return n.rows[0]!.id;
  const { rows } = await tx.query<{ id: string }>(
    `select organization_id as id from public.integration_connections where provider = 'whatsapp_cloud' and config->>'phone_number_id' = $1`, [phoneNumberId]);
  return rows.length === 1 ? rows[0]!.id : null;
}

const idOrNull = (rows: { id: string | null }[]) => (rows[0]?.id === null || rows[0]?.id === undefined ? null : Number(rows[0].id));

export async function ingestInbound(tx: Tx, org: string, m: InboundMessage, phoneNumberId: string | null = null): Promise<number | null> {
  const { rows } = await tx.query<{ id: string | null }>('select public.conversation_ingest($1,$2,$3,$4,$5,$6,$7,$8) as id',
    [org, m.waId, m.name, m.externalId, m.kind, m.body, m.at, phoneNumberId]);
  return idOrNull(rows);
}

/** Coexistência: mensagem enviada pelo app WhatsApp Business do celular. */
export interface EchoMessage { waId: string; externalId: string; kind: string; body: string | null; at: Date | null }
export async function ingestEcho(tx: Tx, org: string, phoneNumberId: string, m: EchoMessage): Promise<number | null> {
  const { rows } = await tx.query<{ id: string | null }>('select public.conversation_ingest_echo($1,$2,$3,$4,$5,$6,$7) as id',
    [org, phoneNumberId, m.waId, m.externalId, m.kind, m.body, m.at]);
  return idOrNull(rows);
}

/** Coexistência: mensagem antiga do histórico do celular (sem automação nem atribuição). */
export interface HistoryMessage { waId: string; name: string | null; externalId: string; direction: 'in' | 'out'; kind: string; body: string | null; at: Date; status: string | null }
export async function ingestHistory(tx: Tx, org: string, phoneNumberId: string, m: HistoryMessage): Promise<number | null> {
  const { rows } = await tx.query<{ id: string | null }>('select public.conversation_ingest_history($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as id',
    [org, phoneNumberId, m.waId, m.name, m.externalId, m.direction, m.kind, m.body, m.at, m.status]);
  return idOrNull(rows);
}

/** Coexistência: contato salvo (ou removido) no app do celular. */
export async function syncContact(tx: Tx, org: string, c: { waId: string; name: string | null; remove: boolean }): Promise<void> {
  await tx.query('select public.whatsapp_contact_sync($1,$2,$3,$4)', [org, c.waId, c.name, c.remove]);
}

export async function ingestStatus(tx: Tx, org: string, s: StatusUpdate): Promise<void> {
  await tx.query('select public.conversation_message_status($1,$2,$3,$4)', [org, s.externalId, s.status, s.error]);
}
