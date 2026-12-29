/**
 * Avisos no WhatsApp da equipe. Fora de uma conversa aberta o WhatsApp só aceita modelo aprovado pela Meta:
 * texto fixo com lacunas {{1}}, {{2}}… (sem quebra de linha dentro da lacuna, nunca no começo nem no fim do texto).
 * Mudou o texto? Troque o nome do modelo (…_v2): a Meta aprova cada versão.
 */
export type WaAlertKind = 'summary' | 'collect' | 'arrived' | 'waiting';
export interface WaAlertDef { kind: WaAlertKind; template: string; title: string; about: string; when: 'hour' | 'now' | 'minutes'; start: number; text: string; sample: string[] }
export const WA_ALERT_LANG = 'pt_BR';
export const WA_ALERTS: WaAlertDef[] = [
  { kind: 'summary', template: 'nutra_resumo_dia_v1', title: 'Resumo do dia', about: 'Vendas, recebido, anúncios e lucro previsto do dia, até a hora do envio.', when: 'hour', start: 19,
    text: 'Resumo do dia {{1}}:\n\n*Vendido:* {{2}} em {{3}}\n*Recebido:* {{4}}\n*Anúncios:* {{5}}\n*Lucro previsto:* {{6}}\n\n*Para cobrar:* {{7}}\n\nOs detalhes estão no painel do Nutra.',
    sample: ['28/12', 'R$ 2.840,00', '5 pedidos', 'R$ 1.364,00', 'R$ 1.310,40', 'R$ 612,30', 'R$ 3.040,00 em 5 pedidos'] },
  { kind: 'collect', template: 'nutra_cobrancas_dia_v1', title: 'Cobranças do dia', about: 'Pedidos que já chegaram e falta receber, na ordem de chegada. Sem cobrança, não envia.', when: 'hour', start: 8,
    text: 'Bom dia, {{1}}! Você tem {{2}} para cobrar, somando {{3}}.\n\n*Comece por:* {{4}}\n\nA lista completa está na sua tela inicial do Nutra, na ordem de chegada.',
    sample: ['Clarissa', '5 pedidos', 'R$ 3.040,00', '#951 Antônio (R$ 688,00), #949 José (R$ 488,00), #953 Maria (R$ 688,00) e mais 2'] },
  { kind: 'arrived', template: 'nutra_pedido_chegou_v1', title: 'Pedido chegou, hora de cobrar', about: 'Assim que a entrega é confirmada, entre 8h e 21h. O que chegar fora desse horário sai às 8h.', when: 'now', start: 0,
    text: 'O pedido {{1}} chegou na casa de {{2}}.\n\n*Falta receber:* {{3}}\n*Forma de pagamento:* {{4}}\n\nJá pode fazer a cobrança. O pedido está na sua tela inicial do Nutra.',
    sample: ['#951', 'Antônio', 'R$ 688,00', 'Pix'] },
  { kind: 'waiting', template: 'nutra_sem_atendimento_v1', title: 'Cliente sem atendimento', about: 'Quem terminou o funil, escreveu e ninguém respondeu. No máximo um aviso por hora, das 8h às 20h, só quando há cliente novo na espera.', when: 'minutes', start: 60,
    text: 'Atenção: {{1}} sem atendimento há mais de {{2}}.\n\n*Espera há mais tempo:* {{3}}\n\nAbra Atendimentos no Nutra para responder.',
    sample: ['3 clientes', '1 hora', 'Pedro, há 2 h 10 min'] },
];
export const waAlert = (k: string) => WA_ALERTS.find((a) => a.kind === k);
/** Lacuna: uma linha só, sem espaços repetidos e nunca vazia (a Meta recusa). */
export const waParam = (v: string) => v.replace(/\s+/g, ' ').trim().slice(0, 300) || '-';
export const waRender = (text: string, params: string[]) => text.replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] ?? '-');
export const minutesLabel = (m: number) => (m < 60 ? `${m} minutos` : m === 60 ? '1 hora' : m % 60 === 0 ? `${m / 60} horas` : `${Math.floor(m / 60)} h ${m % 60} min`);
