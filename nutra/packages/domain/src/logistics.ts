import type { Tx } from '@nutra/database';
import {
  incidentFilter, incidentInput, incidentUpdateInput, returnAdvanceInput, returnFilter, returnInput, shipmentFilter, trackingEventInput, trackingInput, uuid,
} from '@nutra/validation';
import { requirePermission } from './access';
import { guard } from './errors';

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const orgTz = async (tx: Tx, org: string) => (await tx.query<{ tz: string }>('select timezone as tz from public.organizations where id = $1', [org])).rows[0]?.tz ?? 'America/Belem';
/** "AAAA-MM-DD" ou "AAAA-MM-DDTHH:MM" no fuso da organização → timestamptz (no banco). */
const localTs = `case when $X::text is null then null when length($X) = 10 then ($X || 'T23:59')::timestamp at time zone $TZ else $X::timestamp at time zone $TZ end`;
const ts = (x: number, tz: number) => localTs.replaceAll('$X', `$${x}`).replaceAll('$TZ', `$${tz}`);

// =====================================================================
// Painel e envios
// =====================================================================
export interface LogisticsSummary {
  byStatus: Record<string, number>; inRoute: number; stalled: number; withoutCode: number; delivered30d: number;
  avgDeliveryDays: number | null; deliveryRate30d: number | null; incidentsOpen: number; incidentsOverdue: number; returnsActive: number; stalledDays: number;
}

export async function logisticsSummary(tx: Tx, org: string): Promise<LogisticsSummary> {
  await requirePermission(tx, org, 'logistics.read');
  const s = (await guard(tx.query<{ s: Record<string, unknown> }>('select public.logistics_summary($1) as s', [org]))).rows[0]!.s;
  const byStatus = Object.fromEntries(Object.entries((s.by_status ?? {}) as Record<string, unknown>).map(([k, v]) => [k, n(v)]));
  return {
    byStatus, inRoute: n(s.in_route), stalled: n(s.stalled), withoutCode: n(s.without_code), delivered30d: n(s.delivered_30d),
    avgDeliveryDays: s.avg_delivery_days === null ? null : Number(s.avg_delivery_days),
    deliveryRate30d: s.delivery_rate_30d === null ? null : Number(s.delivery_rate_30d),
    incidentsOpen: n(s.incidents_open), incidentsOverdue: n(s.incidents_overdue), returnsActive: n(s.returns_active), stalledDays: n(s.stalled_days),
  };
}

export interface ShipmentRow {
  id: string; number: number; customerName: string | null; logistics: string; financial: string; totalCents: number; carrier: string | null; trackingCode: string | null;
  confirmedAt: Date | null; postedAt: Date | null; lastTrackingAt: Date | null; deliveredAt: Date | null; city: string | null; lastEvent: string | null;
}

/** Envios = pedidos confirmados. "active" = ainda não entregues/devolvidos; "stalled" = sem movimento há N dias. */
export async function listShipments(tx: Tx, org: string, raw: unknown = {}): Promise<{ rows: ShipmentRow[]; total: number }> {
  const f = shipmentFilter.parse(raw);
  await requirePermission(tx, org, 'logistics.read');
  const q = f.q ? `%${f.q.toLowerCase()}%` : null;
  const { rows } = await tx.query(`
    select o.id, o.number, c.name as customer_name, o.logistics_status, o.financial_status, o.total_cents, o.carrier, o.tracking_code,
           o.confirmed_at, o.posted_at, o.last_tracking_at, o.delivered_at, o.shipping_address->>'city' as city,
           (select e.description from public.tracking_events e where e.order_id = o.id order by e.occurred_at desc, e.id desc limit 1) as last_event,
           count(*) over() as total
      from public.orders o left join public.customers c on c.id = o.customer_id
     where o.organization_id = $1 and o.commercial_status = 'confirmed'
       and ($2::text is null
            or ($2 = 'active' and o.logistics_status not in ('delivered', 'returned', 'stolen'))
            or ($2 = 'stalled' and o.logistics_status not in ('delivered', 'returned', 'stolen')
                and coalesce(o.last_tracking_at, o.posted_at, o.confirmed_at) < now() - interval '5 days')
            or o.logistics_status = $2)
       and ($3::text is null or o.number::text = $6 or lower(coalesce(o.tracking_code, '')) like $3 or lower(coalesce(c.name, '')) like $3)
     order by case when o.logistics_status in ('incident', 'returning') then 0 when o.logistics_status in ('delivered', 'returned', 'stolen') then 2 else 1 end,
              coalesce(o.last_tracking_at, o.confirmed_at) desc
     limit $4 offset $5`, [org, f.status ?? null, q, f.limit, f.offset, f.q?.replace(/\D/g, '') || null]);
  return {
    total: n(rows[0]?.total),
    rows: rows.map((r) => ({
      id: r.id, number: n(r.number), customerName: r.customer_name, logistics: r.logistics_status, financial: r.financial_status, totalCents: n(r.total_cents),
      carrier: r.carrier, trackingCode: r.tracking_code, confirmedAt: r.confirmed_at, postedAt: r.posted_at, lastTrackingAt: r.last_tracking_at,
      deliveredAt: r.delivered_at, city: r.city, lastEvent: r.last_event,
    })),
  };
}

export interface TrackingEventRow { id: number; description: string; location: string | null; source: string; occurredAt: Date; author: string | null }

export async function listTrackingEvents(tx: Tx, org: string, orderId: string): Promise<TrackingEventRow[]> {
  uuid.parse(orderId);
  const { rows } = await tx.query(`select e.id, e.description, e.location, e.source, e.occurred_at, coalesce(p.full_name, p.email) as author
      from public.tracking_events e left join public.profiles p on p.id = e.created_by
     where e.organization_id = $1 and e.order_id = $2 order by e.occurred_at desc, e.id desc`, [org, orderId]);
  return rows.map((r) => ({ id: n(r.id), description: r.description, location: r.location, source: r.source, occurredAt: r.occurred_at, author: r.author }));
}

export async function setTracking(tx: Tx, org: string, raw: unknown): Promise<void> {
  const t = trackingInput.parse(raw);
  await requirePermission(tx, org, 'logistics.manage');
  await guard(tx.query('select public.set_tracking($1,$2,$3,$4)', [org, t.orderId, t.carrier ?? null, t.code ?? null]));
}

export async function addTrackingEvent(tx: Tx, org: string, raw: unknown): Promise<void> {
  const e = trackingEventInput.parse(raw);
  await requirePermission(tx, org, 'logistics.manage');
  const tz = await orgTz(tx, org);
  await guard(tx.query(`select public.add_tracking_event($1,$2,$3,$4, ${ts(5, 6)})`, [org, e.orderId, e.description, e.location ?? null, e.occurredAt ?? null, tz]));
}

// =====================================================================
// Ocorrências
// =====================================================================
export interface IncidentRow {
  id: string; orderId: string; orderNumber: number; customerName: string | null; kind: string; status: string; description: string; resolution: string | null;
  assigneeUserId: string | null; assigneeName: string | null; dueAt: Date | null; openedAt: Date; resolvedAt: Date | null; logistics: string;
}

export async function listIncidents(tx: Tx, org: string, raw: unknown = {}): Promise<IncidentRow[]> {
  const f = incidentFilter.parse(raw);
  await requirePermission(tx, org, 'logistics.read');
  const { rows } = await tx.query(`
    select i.*, o.number, o.logistics_status, c.name as customer_name, coalesce(p.full_name, p.email) as assignee_name
      from public.logistics_incidents i join public.orders o on o.id = i.order_id
      left join public.customers c on c.id = o.customer_id left join public.profiles p on p.id = i.assignee_user_id
     where i.organization_id = $1
       and ($2 = 'all' or ($2 = 'active' and i.status in ('open', 'in_progress')) or i.status = $2)
     order by case when i.status in ('open', 'in_progress') then 0 else 1 end, i.due_at nulls last, i.opened_at desc
     limit 200`, [org, f.status]);
  return rows.map((r) => ({
    id: r.id, orderId: r.order_id, orderNumber: n(r.number), customerName: r.customer_name, kind: r.kind, status: r.status, description: r.description,
    resolution: r.resolution, assigneeUserId: r.assignee_user_id, assigneeName: r.assignee_name, dueAt: r.due_at, openedAt: r.opened_at, resolvedAt: r.resolved_at,
    logistics: r.logistics_status,
  }));
}

export async function openIncident(tx: Tx, org: string, raw: unknown): Promise<string> {
  const i = incidentInput.parse(raw);
  await requirePermission(tx, org, 'logistics.manage');
  const tz = await orgTz(tx, org);
  const { rows } = await guard(tx.query<{ id: string }>(`select public.open_incident($1,$2,$3,$4,$5, ${ts(6, 8)}, $7) as id`,
    [org, i.orderId, i.kind, i.description, i.assigneeId ?? null, i.dueAt ?? null, i.markOrder, tz]));
  return rows[0]!.id;
}

export async function updateIncident(tx: Tx, org: string, raw: unknown): Promise<void> {
  const u = incidentUpdateInput.parse(raw);
  await requirePermission(tx, org, 'logistics.manage');
  await guard(tx.query('select public.update_incident($1,$2,$3,$4,$5)', [org, u.incidentId, u.status, u.resolution ?? null, u.assigneeId ?? null]));
}

// =====================================================================
// Devoluções
// =====================================================================
export interface ReturnRow {
  id: string; orderId: string; orderNumber: number; customerName: string | null; reason: string; status: string; outcome: string | null;
  notes: string | null; totalCents: number; createdAt: Date; receivedAt: Date | null; closedAt: Date | null; logistics: string;
}

export async function listReturns(tx: Tx, org: string, raw: unknown = {}): Promise<ReturnRow[]> {
  const f = returnFilter.parse(raw);
  await requirePermission(tx, org, 'logistics.read');
  const { rows } = await tx.query(`
    select r.*, o.number, o.total_cents, o.logistics_status, c.name as customer_name
      from public.order_returns r join public.orders o on o.id = r.order_id left join public.customers c on c.id = o.customer_id
     where r.organization_id = $1
       and ($2 = 'all' or ($2 = 'active' and r.status not in ('closed', 'canceled')) or ($2 = 'closed' and r.status in ('closed', 'canceled')))
     order by case when r.status in ('closed', 'canceled') then 1 else 0 end, r.created_at desc
     limit 200`, [org, f.status]);
  return rows.map((r) => ({
    id: r.id, orderId: r.order_id, orderNumber: n(r.number), customerName: r.customer_name, reason: r.reason, status: r.status, outcome: r.outcome,
    notes: r.notes, totalCents: n(r.total_cents), createdAt: r.created_at, receivedAt: r.received_at, closedAt: r.closed_at, logistics: r.logistics_status,
  }));
}

export async function openReturn(tx: Tx, org: string, raw: unknown): Promise<string> {
  const r = returnInput.parse(raw);
  await requirePermission(tx, org, 'logistics.manage');
  const { rows } = await guard(tx.query<{ id: string }>('select public.open_return($1,$2,$3,$4) as id', [org, r.orderId, r.reason, r.notes ?? null]));
  return rows[0]!.id;
}

export async function advanceReturn(tx: Tx, org: string, raw: unknown): Promise<void> {
  const a = returnAdvanceInput.parse(raw);
  await requirePermission(tx, org, 'logistics.manage');
  await guard(tx.query('select public.advance_return($1,$2,$3,$4,$5)', [org, a.returnId, a.to, a.outcome ?? null, a.note ?? null]));
}

/** Ocorrência e devolução em andamento de um pedido (para a tela do pedido). */
export async function orderLogistics(tx: Tx, org: string, orderId: string) {
  uuid.parse(orderId);
  const { rows } = await tx.query('select carrier, tracking_code, posted_at, last_tracking_at from public.orders where organization_id = $1 and id = $2', [org, orderId]);
  const o = rows[0];
  const canRead = (await tx.query<{ ok: boolean }>('select private.has_permission($1, $2) as ok', [org, 'logistics.read'])).rows[0]?.ok === true;
  const incident = canRead ? (await tx.query(`select id, kind, status, description from public.logistics_incidents
      where order_id = $1 and status in ('open', 'in_progress') limit 1`, [orderId])).rows[0] ?? null : null;
  const ret = canRead ? (await tx.query(`select id, reason, status from public.order_returns
      where order_id = $1 and status not in ('closed', 'canceled') limit 1`, [orderId])).rows[0] ?? null : null;
  return {
    carrier: (o?.carrier ?? null) as string | null, trackingCode: (o?.tracking_code ?? null) as string | null,
    postedAt: (o?.posted_at ?? null) as Date | null, lastTrackingAt: (o?.last_tracking_at ?? null) as Date | null,
    events: await listTrackingEvents(tx, org, orderId),
    incident: incident as { id: string; kind: string; status: string; description: string } | null,
    activeReturn: ret as { id: string; reason: string; status: string } | null,
  };
}
