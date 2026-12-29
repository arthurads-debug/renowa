/**
 * Avisos no WhatsApp da equipe. Fora de uma conversa aberta o WhatsApp só aceita modelo aprovado pela Meta:
 * texto fixo com lacunas {{1}}, {{2}}… (sem quebra de linha dentro da lacuna, nunca no começo nem no fim do texto).
 * Aqui o texto usa campos pelo nome ({vendido}); `waCompile` numera para a Meta. O texto padrão é a versão 1 e NÃO pode mudar:
 * já foi enviado à Meta. As edições feitas na tela são versões novas em `wa_alert_texts`.
 */
export type WaAlertKind = 'summary' | 'collect' | 'arrived' | 'waiting';
export interface WaField { key: string; label: string; sample: string }
interface Base { kind: WaAlertKind; template: string; title: string; about: string; when: 'hour' | 'now' | 'minutes'; start: number; text: string; fields: WaField[] }
export const WA_ALERT_LANG = 'pt_BR';
const f = (key: string, label: string, sample: string): WaField => ({ key, label, sample });
const DAY = [f('data', 'Data', '28/12'), f('vendido', 'Vendido no dia', 'R$ 2.840,00'), f('pedidos', 'Pedidos do dia', '5 pedidos'), f('recebido', 'Recebido no dia', 'R$ 1.364,00'),
  f('anuncios', 'Investido em anúncios', 'R$ 1.310,40'), f('lucro', 'Lucro previsto', 'R$ 612,30'), f('cobrar', 'Total para cobrar', 'R$ 3.040,00 em 5 pedidos')];
const NAME = f('nome', 'Nome de quem recebe', 'Clarissa');
const LIST = f('lista', 'Primeiros da lista de cobrança', '#951 Antônio (R$ 688,00), #949 José (R$ 488,00), #953 Maria (R$ 688,00) e mais 2');
export const WA_ALERTS: Base[] = [
  { kind: 'summary', template: 'nutra_resumo_dia_v1', title: 'Resumo do dia', about: 'Vendas, recebido, anúncios e lucro previsto do dia, até a hora do envio.', when: 'hour', start: 19, fields: [...DAY, NAME],
    text: 'Resumo do dia {data}:\n\n*Vendido:* {vendido} em {pedidos}\n*Recebido:* {recebido}\n*Anúncios:* {anuncios}\n*Lucro previsto:* {lucro}\n\n*Para cobrar:* {cobrar}\n\nOs detalhes estão no painel do Nutra.' },
  { kind: 'collect', template: 'nutra_cobrancas_dia_v1', title: 'Cobranças do dia', about: 'Pedidos que já chegaram e falta receber, na ordem de chegada. Sem cobrança, não envia.', when: 'hour', start: 8,
    fields: [NAME, f('cobrancas', 'Quantos pedidos cobrar', '5 pedidos'), f('total', 'Valor total a cobrar', 'R$ 3.040,00'), LIST],
    text: 'Bom dia, {nome}! Você tem {cobrancas} para cobrar, somando {total}.\n\n*Comece por:* {lista}\n\nA lista completa está na sua tela inicial do Nutra, na ordem de chegada.' },
  { kind: 'arrived', template: 'nutra_pedido_chegou_v1', title: 'Pedido chegou, hora de cobrar', about: 'Assim que a entrega é confirmada, entre 8h e 21h. O que chegar fora desse horário sai às 8h.', when: 'now', start: 0,
    fields: [f('pedido', 'Número do pedido', '#951'), f('cliente', 'Primeiro nome do cliente', 'Antônio'), f('falta', 'Falta receber', 'R$ 688,00'), f('pagamento', 'Forma de pagamento', 'Pix'), NAME],
    text: 'O pedido {pedido} chegou na casa de {cliente}.\n\n*Falta receber:* {falta}\n*Forma de pagamento:* {pagamento}\n\nJá pode fazer a cobrança. O pedido está na sua tela inicial do Nutra.' },
  { kind: 'waiting', template: 'nutra_sem_atendimento_v1', title: 'Cliente sem atendimento', about: 'Quem terminou o funil, escreveu e ninguém respondeu. No máximo um aviso por hora, das 8h às 20h, só quando há cliente novo na espera.', when: 'minutes', start: 60,
    fields: [f('clientes', 'Quantos clientes', '3 clientes'), f('espera', 'Limite de espera', '1 hora'), f('primeiro', 'Quem espera há mais tempo', 'Pedro, há 2 h 10 min'), NAME],
    text: 'Atenção: {clientes} sem atendimento há mais de {espera}.\n\n*Espera há mais tempo:* {primeiro}\n\nAbra Atendimentos no Nutra para responder.' },
];
/** Campos de um aviso criado pela empresa (sai todo dia na hora escolhida). */
export const WA_CUSTOM_FIELDS: WaField[] = [NAME, ...DAY, { ...LIST, sample: LIST.sample }, f('sem_atendimento', 'Clientes esperando há mais de 1 hora', '3 clientes')];

export interface WaTextRow { kind: string; title: string | null; body: string; version: number; template: string }
export interface WaTextVersion { version: number; template: string; body: string; status: string | null }
export interface WaAlertItem { kind: string; custom: boolean; title: string; about: string; when: Base['when']; start: number; fields: WaField[]; latest: WaTextVersion; /** aprovada mais nova: a que sai */ live: WaTextVersion | null }
export const isCustomAlert = (kind: string) => /^c_[0-9a-f]{8}$/.test(kind);
/** Junta os avisos padrão com as versões salvas e a situação de cada modelo na Meta. */
export function waAlertItems(rows: WaTextRow[], templates: Record<string, string>): WaAlertItem[] {
  const v = (r: { version: number; template: string; body: string }): WaTextVersion => ({ version: r.version, template: r.template, body: r.body, status: templates[r.template] ?? null });
  const pick = (all: WaTextVersion[]) => { const s = [...all].sort((a, b) => b.version - a.version); return { latest: s[0]!, live: s.find((x) => x.status === 'APPROVED') ?? null }; };
  const own = [...new Set(rows.map((r) => r.kind))].filter(isCustomAlert);
  return [
    ...WA_ALERTS.map((a) => ({ kind: a.kind, custom: false, title: a.title, about: a.about, when: a.when, start: a.start, fields: a.fields, ...pick([v({ version: 1, template: a.template, body: a.text }), ...rows.filter((r) => r.kind === a.kind).map(v)]) })),
    ...own.map((kind) => { const mine = rows.filter((r) => r.kind === kind).sort((a, b) => b.version - a.version);
      return { kind, custom: true, title: mine[0]!.title ?? 'Aviso', about: 'Aviso criado por você. Sai uma vez por dia, na hora escolhida para cada pessoa.', when: 'hour' as const, start: 9, fields: WA_CUSTOM_FIELDS, ...pick(mine.map(v)) }; }),
  ];
}

/** Lacuna: uma linha só, sem espaços repetidos e nunca vazia (a Meta recusa). */
export const waParam = (v: string) => v.replace(/\s+/g, ' ').trim().slice(0, 300) || '-';
const FIELD = /\{([a-z_]+)\}/g;
/** Texto numerado para a Meta e o campo de cada lacuna, em ordem. */
export function waCompile(body: string): { text: string; keys: string[] } {
  const keys: string[] = []; const text = body.replace(FIELD, (_, k: string) => `{{${keys.push(k)}}}`); return { text, keys };
}
export const waShow = (body: string, values: Record<string, string>) => body.replace(FIELD, (all, k: string) => values[k] ?? all);
export const waSamples = (fields: WaField[]) => Object.fromEntries(fields.map((x) => [x.key, x.sample]));
/** Arruma o que a Meta recusaria sem mudar o que a pessoa escreveu. */
export const waTidy = (body: string) => body.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
/** O que impede o envio à Meta, em linguagem simples. Vazio = pode enviar. */
export function waProblems(raw: string, fields: WaField[]): string[] {
  const body = waTidy(raw); const out: string[] = []; const { keys } = waCompile(body);
  if (body.length < 20) out.push('Escreva pelo menos 20 letras.');
  if (waCompile(body).text.length > 1024 || body.length > 1024) out.push('O texto passou de 1.024 letras.');
  const bad = keys.filter((k) => !fields.some((x) => x.key === k)); if (bad.length) out.push(`Campo que não existe neste aviso: {${bad[0]}}.`);
  if (/[{}]/.test(body.replace(FIELD, ''))) out.push('Use as chaves { } só nos campos dos botões.');
  if (/^[\s*_~]*\{[a-z_]+\}/.test(body)) out.push('Comece com uma palavra, não com um campo.');
  if (/\{[a-z_]+\}[\s*_~.,;:!?]*$/.test(body)) out.push('Termine com uma palavra, não com um campo.');
  if (/\{[a-z_]+\}\s*\{[a-z_]+\}/.test(body)) out.push('Coloque alguma palavra entre dois campos.');
  const words = body.replace(FIELD, ' ').split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w)).length;
  if (keys.length && words < keys.length * 2 + 1) out.push('Há campos demais para pouco texto. Escreva mais algumas palavras.');
  return out;
}
export const minutesLabel = (m: number) => (m < 60 ? `${m} minutos` : m === 60 ? '1 hora' : m % 60 === 0 ? `${m / 60} horas` : `${Math.floor(m / 60)} h ${m % 60} min`);
