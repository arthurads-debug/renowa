/** Rótulos do multiatendimento (Fase 3). */
export const CONVERSATION_STATUS: Record<string, string> = { open: 'Aberto', pending: 'Aguardando cliente', closed: 'Encerrado' };
export const ASSIGNMENT_MODE: Record<string, string> = {
  manual: 'Manual (fila: alguém assume ou a supervisão atribui)',
  round_robin: 'Rodízio entre atendentes ativos',
  least_load: 'Menor carga (quem tem menos atendimentos abertos)',
};
export const MESSAGE_KIND: Record<string, string> = {
  image: 'Imagem', audio: 'Áudio', video: 'Vídeo', document: 'Documento', sticker: 'Figurinha', location: 'Localização', contacts: 'Contato',
  interactive: 'Resposta de botão', button: 'Botão', reaction: 'Reação', template: 'Modelo', other: 'Mensagem não suportada',
};
export const MESSAGE_STATUS: Record<string, string> = { queued: 'na fila', sent: 'enviada', delivered: 'entregue', read: 'lida', failed: 'falhou', received: 'recebida' };
/** Telefone do WhatsApp (só dígitos, com DDI) → exibição "+55 91 99999-9999" quando brasileiro. */
export function formatWa(waId: string): string {
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(waId);
  return m ? `+55 ${m[1]} ${m[2]}-${m[3]}` : `+${waId}`;
}
