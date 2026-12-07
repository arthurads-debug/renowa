import type { FunnelFlow } from '@nutra/validation';

/** Modelo pronto para começar (o usuário edita os textos). */
export function starterFlow(): FunnelFlow {
  return {
    start: 'boas',
    nodes: [
      { id: 'boas', type: 'text', text: 'Oi, {primeiro_nome}! 👋 Que bom que você chamou. Vou te ajudar rapidinho.', typing: 3, next: 'obj', x: 0, y: 0 },
      {
        id: 'obj', type: 'question', text: 'Para eu te indicar o melhor tratamento, qual é o seu objetivo?',
        options: [{ id: 'o1', label: 'Emagrecer', next: 'info' }, { id: 'o2', label: 'Mais disposição', next: 'info' }, { id: 'o3', label: 'Falar com alguém', next: 'atend' }],
        listButton: 'Ver opções', otherNext: null, timeout: { amount: 1, unit: 'h' }, timeoutNext: 'atend', typing: 2, x: 0, y: 0,
      },
      { id: 'info', type: 'text', text: 'Perfeito! Temos tratamentos de 30, 60 e 90 dias. Uma especialista vai te mostrar as opções e os valores agora mesmo.', typing: 4, next: 'atend', x: 0, y: 0 },
      { id: 'atend', type: 'handoff', note: 'Lead qualificado pelo funil', x: 0, y: 0 },
    ],
  };
}
