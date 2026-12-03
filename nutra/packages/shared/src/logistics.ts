/** Rótulos da Fase 5 (os valores espelham os checks das tabelas logistics_incidents e order_returns). */
export const INCIDENT_KIND: Record<string, string> = {
  address_issue: 'Endereço com problema', recipient_absent: 'Destinatário ausente', refused: 'Recusado', damaged: 'Avariado',
  lost: 'Extraviado', delayed: 'Atrasado', other: 'Outro',
};
export const INCIDENT_STATUS: Record<string, string> = { open: 'Aberta', in_progress: 'Em tratamento', resolved: 'Resolvida', canceled: 'Cancelada' };
export const RETURN_REASON: Record<string, string> = {
  refused: 'Recusado na entrega', not_found: 'Destinatário não encontrado', customer_request: 'Pedido do cliente',
  damaged: 'Produto avariado', wrong_item: 'Item errado', other: 'Outro',
};
export const RETURN_STATUS: Record<string, string> = {
  requested: 'Solicitada', in_transit: 'Voltando', received: 'Recebida', closed: 'Concluída', canceled: 'Cancelada',
};
export const RETURN_OUTCOME: Record<string, string> = {
  restocked: 'Voltou ao estoque', discarded: 'Descartado', resent: 'Reenviado', refunded: 'Reembolsado',
};
export const CARRIERS = ['Correios', 'Jadlog', 'Loggi', 'Total Express', 'Transportadora própria'] as const;

export function incidentTone(s: string): 'ok' | 'warn' | 'bad' | 'muted' | 'info' {
  return s === 'resolved' ? 'ok' : s === 'open' ? 'bad' : s === 'in_progress' ? 'warn' : 'muted';
}
export function returnTone(s: string): 'ok' | 'warn' | 'bad' | 'muted' | 'info' {
  return s === 'closed' ? 'ok' : s === 'received' ? 'info' : s === 'canceled' ? 'muted' : 'warn';
}
