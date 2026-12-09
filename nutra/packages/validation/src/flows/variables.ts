/**
 * Variáveis dos fluxos: `{{contact.name}}`, com valor padrão `{{contact.name | cliente}}`.
 * Só leitura de caminho em objeto (sem eval, sem expressão, sem JavaScript): o que não existe vira o padrão ou vazio.
 */

export type VarType = 'text' | 'number' | 'boolean' | 'date' | 'money' | 'list' | 'object';
export interface VarDef { path: string; label: string; type: VarType; example: string; group: string }

/** Contexto tipado que o motor monta para cada execução (o simulador monta o mesmo formato). */
export interface FlowContext {
  contact: { name: string; first_name: string; phone: string; wa_id: string; tags: string[]; customer_id: string | null };
  conversation: { id: string | null; status: string; is_new: boolean; assignee_id: string | null; assignee_name: string; window_open: boolean };
  channel: { type: 'whatsapp' | 'internal'; phone_number_id: string; display: string };
  user: { id: string | null; name: string };
  message: { text: string; kind: string; reply_id: string; at: string };
  order: { id: string | null; number: string; total: string; total_cents: number; commercial: string; logistics: string; financial: string; tracking_code: string; carrier: string; items: string };
  payment: { status: string; received: string; to_receive: string; method: string };
  crm: { deal_id: string | null; stage: string; pipeline: string; value: string };
  event: Record<string, unknown> & { type: string };
  system: { now: string; date: string; time: string; weekday: string; hour: number; greeting: string };
  flow: { id: string; name: string; version: number; session_id: string };
  vars: Record<string, unknown>;
  nodes: Record<string, unknown>;
}

const G = { contact: 'Contato', conversation: 'Conversa', channel: 'Canal', user: 'Atendente', message: 'Última mensagem', order: 'Pedido', payment: 'Pagamento', crm: 'CRM', event: 'Evento', system: 'Sistema', flow: 'Fluxo' } as const;
const v = (path: string, label: string, type: VarType, example: string): VarDef => ({ path, label, type, example, group: G[path.split('.')[0] as keyof typeof G] });

/** Catálogo do seletor visual (busca por nome, tipo e exemplo). */
export const FLOW_VARIABLES: readonly VarDef[] = [
  v('contact.name', 'Nome do contato', 'text', 'Maria Souza'), v('contact.first_name', 'Primeiro nome', 'text', 'Maria'),
  v('contact.phone', 'Telefone', 'text', '+55 (91) 98888-7777'), v('contact.wa_id', 'WhatsApp (só números)', 'text', '5591988887777'),
  v('contact.tags', 'Etiquetas', 'list', 'vip, recompra'),
  v('conversation.id', 'Id da conversa', 'text', '7f0c…'), v('conversation.status', 'Situação da conversa', 'text', 'open'),
  v('conversation.is_new', 'Conversa nova?', 'boolean', 'true'), v('conversation.assignee_name', 'Atendente responsável', 'text', 'Ana'),
  v('conversation.window_open', 'Janela de 24 h aberta?', 'boolean', 'true'),
  v('channel.display', 'Número da empresa', 'text', '+55 91 3333-4444'),
  v('user.name', 'Nome do atendente', 'text', 'Ana'),
  v('message.text', 'Texto recebido', 'text', 'quero saber do meu pedido'), v('message.kind', 'Tipo da mensagem', 'text', 'text'),
  v('order.number', 'Número do pedido', 'text', '#1042'), v('order.total', 'Valor do pedido', 'money', 'R$ 297,00'),
  v('order.total_cents', 'Valor em centavos', 'number', '29700'), v('order.commercial', 'Situação comercial', 'text', 'confirmed'),
  v('order.logistics', 'Situação da entrega', 'text', 'in_transit'), v('order.financial', 'Situação financeira', 'text', 'to_receive'),
  v('order.tracking_code', 'Código de rastreio', 'text', 'AA123456789BR'), v('order.carrier', 'Transportadora', 'text', 'Correios'),
  v('order.items', 'Itens', 'text', '2× Kit 3 meses'),
  v('payment.status', 'Situação do pagamento', 'text', 'received'), v('payment.received', 'Valor recebido', 'money', 'R$ 297,00'),
  v('payment.to_receive', 'Falta receber', 'money', 'R$ 0,00'), v('payment.method', 'Forma de pagamento', 'text', 'pix'),
  v('crm.stage', 'Etapa do CRM', 'text', 'Negociação'), v('crm.pipeline', 'Funil do CRM', 'text', 'Vendas'), v('crm.value', 'Valor do negócio', 'money', 'R$ 500,00'),
  v('event.type', 'Tipo do evento', 'text', 'order.logistics_status_changed'),
  v('system.date', 'Data de hoje', 'date', '09/12/2026'), v('system.time', 'Hora atual', 'text', '14:32'),
  v('system.weekday', 'Dia da semana', 'text', 'quarta-feira'), v('system.hour', 'Hora (0–23)', 'number', '14'),
  v('system.greeting', 'Saudação pelo horário', 'text', 'Boa tarde'),
  v('flow.name', 'Nome do fluxo', 'text', 'Triagem'), v('flow.version', 'Versão publicada', 'number', '3'),
];
export const VARIABLE_ROOTS = ['contact', 'conversation', 'channel', 'user', 'message', 'order', 'payment', 'crm', 'event', 'system', 'flow', 'vars', 'nodes'] as const;

const TEMPLATE_RE = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_.-]{0,120})\s*(?:\|\s*([^}]{0,200}))?\}\}/g;

/** Lê `a.b.c` num objeto, sem acessar protótipo. */
export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, k)) return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

export function stringify(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map(stringify).join(', ');
  try { return JSON.stringify(v); } catch { return ''; }
}

const unquote = (s: string) => s.trim().replace(/^"(.*)"$/s, '$1').replace(/^'(.*)'$/s, '$1');

/** Troca as variáveis do texto pelos valores do contexto. */
export function renderTemplate(text: string, ctx: unknown): string {
  return text.replace(TEMPLATE_RE, (_m, path: string, def: string | undefined) => {
    const s = stringify(getPath(ctx, path));
    return s !== '' ? s : def !== undefined ? unquote(def) : '';
  });
}

/** Caminhos usados num texto (para validar antes de publicar). */
export function templatePaths(text: string): string[] {
  return [...text.matchAll(TEMPLATE_RE)].map((m) => m[1]!);
}

/** Converte o valor de uma variável para o tipo pedido. */
export function coerce(value: string, type: 'text' | 'number' | 'boolean'): string | number | boolean {
  if (type === 'number') { const n = Number(value.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; }
  if (type === 'boolean') return /^(1|true|sim|s|yes)$/i.test(value.trim());
  return value;
}
