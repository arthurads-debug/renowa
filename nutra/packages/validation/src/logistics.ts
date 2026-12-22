/** Envios, rastreamento, ocorrências e devoluções (fase 5). */
import { z } from 'zod';
import { datetimeLocal, opt } from './common';
import { uuid } from './organizations';

export const INCIDENT_KINDS = ['address_issue', 'recipient_absent', 'refused', 'damaged', 'lost', 'delayed', 'other'] as const;
export const RETURN_REASONS = ['refused', 'not_found', 'customer_request', 'damaged', 'wrong_item', 'other'] as const;
export const RETURN_OUTCOMES = ['restocked', 'discarded', 'resent', 'refunded'] as const;

export const shipmentFilter = z.object({
  q: opt(z.string().trim().max(60)),
  status: opt(z.enum(['awaiting_shipment', 'posted', 'in_transit', 'out_for_delivery', 'delivered', 'awaiting_pickup', 'returning', 'returned', 'incident', 'stolen', 'active', 'stalled'])),
  limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0),
});
export const trackingInput = z.object({
  orderId: uuid,
  carrier: opt(z.string().trim().min(2).max(60)),
  code: opt(z.string().trim().regex(/^[A-Za-z0-9-]{4,40}$/, 'código com 4 a 40 letras, números ou hífen')),
});
export const trackingEventInput = z.object({
  orderId: uuid, description: z.string().trim().min(2).max(300), location: opt(z.string().trim().max(120)), occurredAt: opt(datetimeLocal),
});
export const incidentInput = z.object({
  orderId: uuid, kind: z.enum(INCIDENT_KINDS), description: z.string().trim().min(2).max(2000),
  assigneeId: opt(uuid), dueAt: opt(datetimeLocal),
  markOrder: z.preprocess((v) => v === undefined || v === true || v === 'on' || v === 'true', z.boolean()),
});
export const incidentUpdateInput = z.object({
  incidentId: uuid, status: z.enum(['open', 'in_progress', 'resolved', 'canceled']),
  resolution: opt(z.string().trim().max(2000)), assigneeId: opt(uuid),
});
export const incidentFilter = z.object({ status: z.enum(['active', 'resolved', 'canceled', 'all']).default('active') });
export const returnInput = z.object({ orderId: uuid, reason: z.enum(RETURN_REASONS), notes: opt(z.string().trim().max(2000)) });
export const returnAdvanceInput = z.object({
  returnId: uuid, to: z.enum(['in_transit', 'received', 'closed', 'canceled']),
  outcome: opt(z.enum(RETURN_OUTCOMES)), note: opt(z.string().trim().max(1000)),
});
export const returnFilter = z.object({ status: z.enum(['active', 'closed', 'all']).default('active') });
