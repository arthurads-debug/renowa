/** Catálogo de eventos internos (detalhes em EVENT_CATALOG.md). */
export const EVENT_TYPES = [
  'organization.created', 'organization.updated',
  'operation.created', 'operation.updated',
  'membership.created', 'membership.updated', 'membership.deleted',
  'integration.created', 'integration.updated',
] as const;
export type EventType = (typeof EVENT_TYPES)[number] | (string & {});

export interface DomainEvent<P = Record<string, unknown>> {
  id: string;
  organizationId: string | null;
  type: EventType;
  version: number;
  aggregateType: string;
  aggregateId: string;
  payload: P;
  occurredAt: string;
}
