/**
 * Notificações que a Nina avisa (as que pedem ação de alguém). As de rotina — pedido confirmado, saiu para entrega,
 * entregue, recebido, mensagens novas — continuam na aba Notificações, sem a Nina chamar atenção para elas.
 */
export const IMPORTANT_NOTIFICATION_KINDS = [
  'order.incident', 'order.awaiting_pickup', 'order.returning', 'order.returned', 'order.stolen', 'order.canceled', 'logistics.log123', 'order.blocked', 'stock.low', 'task.assigned', 'conversation.assigned', 'award.granted', 'tier.reached',
] as const;
export const isImportantNotification = (kind: string) => (IMPORTANT_NOTIFICATION_KINDS as readonly string[]).includes(kind);
