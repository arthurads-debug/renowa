/** Estados dos pedidos Pay After (espelho de public.order_transitions; um teste compara). */
export type OrderAxis = 'commercial' | 'logistics' | 'financial';

export const COMMERCIAL_STATUS = { draft: 'Rascunho', confirmed: 'Confirmado', canceled: 'Cancelado' } as const;
export const LOGISTICS_STATUS = {
  awaiting_shipment: 'Aguardando envio', posted: 'Postado', in_transit: 'Em trânsito', out_for_delivery: 'Saiu para entrega',
  delivered: 'Entregue', awaiting_pickup: 'Aguardando retirada', returning: 'Devolvendo', returned: 'Devolvido', incident: 'Ocorrência',
  stolen: 'Roubado ou extraviado',
} as const;
export const FINANCIAL_STATUS = {
  to_receive: 'A receber', partially_received: 'Parcialmente recebido', received: 'Recebido', frustrated: 'Frustrado', refunded: 'Estornado',
} as const;
export const AXIS_LABEL: Record<OrderAxis, string> = { commercial: 'Comercial', logistics: 'Logística', financial: 'Financeiro' };
export const STATUS_LABELS: Record<OrderAxis, Record<string, string>> = { commercial: COMMERCIAL_STATUS, logistics: LOGISTICS_STATUS, financial: FINANCIAL_STATUS };

type T = readonly [OrderAxis, string, string, string];
export const ORDER_TRANSITIONS: readonly T[] = [
  ['commercial', 'draft', 'confirmed', 'orders.create'],
  ['commercial', 'draft', 'canceled', 'orders.manage'],
  ['commercial', 'confirmed', 'canceled', 'orders.manage'],
  ...(([
    ['awaiting_shipment', ['posted', 'awaiting_pickup', 'incident']],
    ['posted', ['in_transit', 'incident', 'returning', 'returned', 'stolen']],
    ['in_transit', ['out_for_delivery', 'delivered', 'awaiting_pickup', 'incident', 'returning', 'returned', 'stolen']],
    ['out_for_delivery', ['delivered', 'awaiting_pickup', 'incident', 'returning', 'returned', 'stolen']],
    ['awaiting_pickup', ['delivered', 'incident', 'returning', 'returned', 'stolen']],
    ['incident', ['in_transit', 'out_for_delivery', 'awaiting_pickup', 'delivered', 'returning', 'returned', 'stolen']],
    ['returning', ['returned', 'incident', 'stolen']],
    ['stolen', ['in_transit', 'delivered', 'returning']],
  ] as const).flatMap(([from, tos]) => tos.map((to) => ['logistics', from, to, 'logistics.manage'] as const))),
  ['financial', 'to_receive', 'frustrated', 'finance.manage'],
  ['financial', 'partially_received', 'frustrated', 'finance.manage'],
  ['financial', 'received', 'refunded', 'finance.manage'],
];

export function nextStatuses(axis: OrderAxis, from: string): { to: string; permission: string }[] {
  return ORDER_TRANSITIONS.filter((t) => t[0] === axis && t[1] === from).map((t) => ({ to: t[2], permission: t[3] }));
}

/** Tom visual de cada estado (usado pelos selos na interface). */
export function statusTone(axis: OrderAxis, s: string): 'ok' | 'warn' | 'bad' | 'muted' | 'info' {
  if (axis === 'commercial') return s === 'confirmed' ? 'ok' : s === 'canceled' ? 'bad' : 'muted';
  if (axis === 'logistics') return s === 'delivered' ? 'ok' : s === 'incident' || s === 'returned' || s === 'stolen' ? 'bad' : s === 'returning' ? 'warn' : 'info';
  return s === 'received' ? 'ok' : s === 'frustrated' || s === 'refunded' ? 'bad' : s === 'partially_received' ? 'warn' : 'info';
}

export const GOAL_METRICS = {
  orders_confirmed_count: { label: 'Pedidos confirmados', money: false },
  orders_confirmed_cents: { label: 'Valor em pedidos confirmados', money: true },
  orders_delivered_count: { label: 'Pedidos entregues', money: false },
  orders_received_cents: { label: 'Valor recebido', money: true },
} as const;
export type GoalMetric = keyof typeof GOAL_METRICS;
