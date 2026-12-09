import { z } from 'zod';
import { COMMERCIAL_STATUS, FINANCIAL_STATUS, LOGISTICS_STATUS } from '@nutra/shared';
import {
  duration, FLOW_LIMITS, flowId, hhmm, newId, option, timezone, tpl, uuidOrNull, varName, varNameOpt, type Duration,
} from './common';
import { condition, conditionList } from './conditions';
import { DISTRIBUTION_MODES } from './settings';
import type { VarType } from './variables';

/**
 * Node Registry: a fonte única de cada tipo de bloco.
 * Cada tipo define nome, categoria, ícone, schema da configuração (zod) e padrão, portas de saída, campos do formulário,
 * validação extra e o que a saída oferece como variáveis. O motor tem um executor por tipo (automation-engine/flows/executors),
 * e a tela desenha o bloco e o formulário a partir destas definições — os dois lados usam o mesmo contrato.
 */

export const FLOW_CATEGORIES = {
  trigger: { label: 'Gatilhos', hint: 'O que inicia o fluxo' },
  message: { label: 'Comunicação', hint: 'Mensagens no WhatsApp' },
  logic: { label: 'Lógica', hint: 'Condições, esperas e variáveis' },
  service: { label: 'Atendimento', hint: 'Transferir, etiquetar, anotar' },
  internal: { label: 'Nutra', hint: 'Clientes, pedidos, CRM e tarefas' },
  external: { label: 'Externas', hint: 'APIs e webhooks' },
  ai: { label: 'IA', hint: 'Agentes e classificação' },
  end: { label: 'Encerramento', hint: 'Pesquisa e fim' },
} as const;
export type FlowCategory = keyof typeof FLOW_CATEGORIES;

export interface PortDef { id: string; label: string; tone?: 'ok' | 'error' | 'muted' | 'branch' }
export type FieldKind =
  | 'text' | 'textarea' | 'number' | 'select' | 'toggle' | 'tags' | 'options' | 'rows' | 'variants' | 'conditions' | 'branches' | 'cases'
  | 'weights' | 'duration' | 'duration_opt' | 'keyvalue' | 'assignments' | 'mappings' | 'extract_fields' | 'categories' | 'weekdays'
  | 'schedule' | 'dates' | 'media' | 'template' | 'agent' | 'credential' | 'webhook' | 'user' | 'department' | 'stage' | 'flow'
  | 'order_items' | 'variable' | 'json';
export interface FieldDef {
  key: string; label: string; kind: FieldKind; required?: boolean; help?: string; placeholder?: string;
  options?: readonly { value: string; label: string }[]; min?: number; max?: number; inline?: boolean;
  showIf?: { key: string; in: readonly (string | boolean)[] };
}
export interface OutputVar { key: string; label: string; type: VarType; example: string }

export interface CheckCtx {
  agents?: ReadonlySet<string>; credentials?: ReadonlySet<string>; webhooks?: ReadonlySet<string>; media?: ReadonlySet<string>;
  departments?: ReadonlySet<string>; users?: ReadonlySet<string>; stages?: ReadonlySet<string>; flows?: ReadonlyMap<string, { published: boolean }>;
  flowId?: string;
}

export interface NodeDef<S extends z.ZodType = z.ZodType> {
  type: string; label: string; category: FlowCategory; icon: string; description: string;
  schema: S; input: boolean; fields: readonly FieldDef[];
  ports: (c: z.infer<S>) => PortDef[];
  outputs?: readonly OutputVar[] | ((c: z.infer<S>) => OutputVar[]);
  /** espera algo (resposta, tempo ou evento) */ waits?: boolean;
  /** não tem continuação (encerra a sessão) */ terminal?: boolean;
  /** precisa de contato/conversa (não roda em fluxo só interno) */ needsContact?: boolean;
  /** efeito fora do Nutra ou que pode falhar: a porta "erro" precisa estar ligada (ou o fluxo tem transferência em falha) */ mustHandleError?: boolean;
  summary?: (c: z.infer<S>) => string;
  check?: (c: z.infer<S>, ctx: CheckCtx) => string[];
  /** variáveis que a configuração cria (para o seletor e a validação) */ declares?: (c: z.infer<S>) => string[];
}
const def = <S extends z.ZodType>(d: NodeDef<S>) => d;

// ---------------------------------------------------------------------
// Portas e campos reutilizados
// ---------------------------------------------------------------------
const P = {
  next: { id: 'next', label: 'Próximo' } as PortDef, error: { id: 'error', label: 'Erro', tone: 'error' } as PortDef,
  timeout: { id: 'timeout', label: 'Sem resposta', tone: 'muted' } as PortDef, invalid: { id: 'invalid', label: 'Resposta inválida', tone: 'muted' } as PortDef,
};
const optPort = (o: { id: string; label: string }): PortDef => ({ id: `opt:${o.id}`, label: o.label || '(sem texto)', tone: 'branch' });
const timeoutDur = duration.nullable().default(null);
const ms = (d: Duration | null) => (d ? `${d.amount}${d.unit}` : '');
const lim = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const typing = z.number().int().min(0).max(FLOW_LIMITS.typingMax).default(2);
const TYPING_FIELD: FieldDef = { key: 'typing', label: '"Digitando…" antes (segundos)', kind: 'number', min: 0, max: FLOW_LIMITS.typingMax };
const exists = (set: ReadonlySet<string> | undefined, id: string | null, msg: string) => (set && id && !set.has(id) ? [msg] : []);
const sel = <T extends Record<string, string>>(m: T) => Object.entries(m).map(([value, label]) => ({ value, label }));
const opts = (labels: string[]) => labels.map((label, i) => ({ id: `o${i + 1}${newId().slice(0, 4)}`, label }));
const DIST = sel(DISTRIBUTION_MODES);

// ---------------------------------------------------------------------
// Gatilhos
// ---------------------------------------------------------------------
const trig = <S extends z.ZodType>(type: string, label: string, icon: string, description: string, schema: S, fields: FieldDef[] = [], extra: Partial<NodeDef<S>> = {}) =>
  def<S>({ type, label, category: 'trigger', icon, description, schema, input: false, fields, ports: () => [P.next], ...extra });

const ORDER_AXES = { any: 'Qualquer mudança', commercial: 'Comercial', logistics: 'Entrega', financial: 'Financeiro' } as const;
const ALL_STATUS = [...Object.entries(COMMERCIAL_STATUS), ...Object.entries(LOGISTICS_STATUS), ...Object.entries(FINANCIAL_STATUS)].map(([value, label]) => ({ value, label }));

export const FLOW_NODES = {
  'trigger.message_received': trig('trigger.message_received', 'Mensagem recebida', 'message-circle', 'Inicia quando o contato manda mensagem (e não há outra automação em andamento).',
    z.object({ match: z.enum(['any', 'keywords', 'exact']).default('any'), keywords: z.array(z.string().trim().min(1).max(60)).max(FLOW_LIMITS.keywords).default([]) }),
    [{ key: 'match', label: 'Quando', kind: 'select', options: [{ value: 'any', label: 'Qualquer mensagem' }, { value: 'keywords', label: 'Contém uma das palavras' }, { value: 'exact', label: 'É exatamente uma das palavras' }], inline: true },
      { key: 'keywords', label: 'Palavras', kind: 'tags', showIf: { key: 'match', in: ['keywords', 'exact'] }, inline: true }],
    { needsContact: true, summary: (c) => (c.match === 'any' ? 'Qualquer mensagem' : `${c.match === 'exact' ? 'Igual a' : 'Contém'}: ${c.keywords.slice(0, 3).join(', ')}`),
      check: (c) => (c.match !== 'any' && !c.keywords.length ? ['escreva pelo menos uma palavra'] : []) }),
  'trigger.conversation_new': trig('trigger.conversation_new', 'Nova conversa', 'message-square-plus', 'Primeira mensagem de um contato (ou conversa reaberta).',
    z.object({ source: z.enum(['any', 'ad', 'organic']).default('any') }),
    [{ key: 'source', label: 'Origem', kind: 'select', options: [{ value: 'any', label: 'Qualquer' }, { value: 'ad', label: 'Veio de anúncio' }, { value: 'organic', label: 'Sem anúncio' }], inline: true }],
    { needsContact: true }),
  'trigger.conversation_closed': trig('trigger.conversation_closed', 'Conversa encerrada', 'message-square-x', 'Quando a equipe encerra o atendimento (ex.: pesquisa de satisfação).', z.object({}), [], { needsContact: true }),
  'trigger.customer_new': trig('trigger.customer_new', 'Novo cliente', 'user-plus', 'Cliente cadastrado no Nutra.', z.object({})),
  'trigger.tag_added': trig('trigger.tag_added', 'Etiqueta adicionada', 'tag', 'Quando o cliente recebe a etiqueta.',
    z.object({ tag: z.string().trim().max(40).default('') }), [{ key: 'tag', label: 'Etiqueta', kind: 'text', required: true, inline: true }], { summary: (c) => c.tag }),
  'trigger.crm_event': trig('trigger.crm_event', 'Evento do CRM', 'kanban', 'Negócio criado ou movido de etapa.',
    z.object({ event: z.enum(['deal_created', 'deal_moved']).default('deal_moved'), stageId: uuidOrNull }),
    [{ key: 'event', label: 'Evento', kind: 'select', options: [{ value: 'deal_created', label: 'Negócio criado' }, { value: 'deal_moved', label: 'Negócio mudou de etapa' }], inline: true },
      { key: 'stageId', label: 'Etapa (opcional)', kind: 'stage' }],
    { check: (c, x) => exists(x.stages, c.stageId, 'etapa do CRM não existe mais') }),
  'trigger.order_created': trig('trigger.order_created', 'Novo pedido', 'shopping-bag', 'Pedido criado (rascunho ou confirmado).', z.object({})),
  'trigger.order_updated': trig('trigger.order_updated', 'Atualização do pedido', 'refresh-cw', 'Mudança de situação comercial, de entrega ou financeira.',
    z.object({ axis: z.enum(['any', 'commercial', 'logistics', 'financial']).default('any'), status: z.string().max(40).default('') }),
    [{ key: 'axis', label: 'Qual situação', kind: 'select', options: sel(ORDER_AXES), inline: true },
      { key: 'status', label: 'Para (opcional)', kind: 'select', options: [{ value: '', label: 'Qualquer' }, ...ALL_STATUS], inline: true }],
    { summary: (c) => `${ORDER_AXES[c.axis]}${c.status ? ` → ${c.status}` : ''}` }),
  'trigger.order_delivered': trig('trigger.order_delivered', 'Entrega confirmada', 'package-check', 'Pedido marcado como entregue.', z.object({})),
  'trigger.payment_confirmed': trig('trigger.payment_confirmed', 'Pagamento confirmado', 'badge-dollar-sign', 'Pedido marcado como recebido no financeiro.', z.object({})),
  'trigger.webhook': trig('trigger.webhook', 'Webhook recebido', 'webhook', 'Outro sistema chama o endereço do fluxo (assinatura HMAC obrigatória).',
    z.object({ webhookId: uuidOrNull, phonePath: z.string().max(120).default('phone'), namePath: z.string().max(120).default('name') }),
    [{ key: 'webhookId', label: 'Endereço do webhook', kind: 'webhook', required: true },
      { key: 'phonePath', label: 'Campo do telefone no JSON', kind: 'text', help: 'Ex.: phone ou cliente.telefone. Sem telefone, o fluxo roda sem conversa.' },
      { key: 'namePath', label: 'Campo do nome no JSON', kind: 'text' }],
    { check: (c, x) => (!c.webhookId ? ['crie o endereço do webhook em Credenciais'] : exists(x.webhooks, c.webhookId, 'webhook apagado: escolha outro')),
      outputs: [{ key: 'body', label: 'Corpo recebido', type: 'object', example: '{"phone":"5591…"}' }] }),
  'trigger.schedule': trig('trigger.schedule', 'Agendamento', 'calendar-clock', 'Roda no horário marcado (sem contato: ações internas e externas).',
    z.object({ every: z.enum(['day', 'weekdays', 'week', 'hour']).default('day'), time: hhmm.default('09:00'), weekday: z.number().int().min(0).max(6).default(1), timezone }),
    [{ key: 'every', label: 'Repetir', kind: 'select', options: [{ value: 'hour', label: 'A cada hora' }, { value: 'day', label: 'Todo dia' }, { value: 'weekdays', label: 'Dias úteis' }, { value: 'week', label: 'Toda semana' }], inline: true },
      { key: 'time', label: 'Horário', kind: 'text', placeholder: '09:00', showIf: { key: 'every', in: ['day', 'weekdays', 'week'] }, inline: true },
      { key: 'weekday', label: 'Dia da semana', kind: 'select', options: ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'].map((l, i) => ({ value: String(i), label: l })), showIf: { key: 'every', in: ['week'] } }]),
  'trigger.manual': trig('trigger.manual', 'Início manual', 'hand', 'A equipe coloca o contato no fluxo pela conversa.', z.object({}), [], { needsContact: true }),

  // -------------------------------------------------------------------
  // Comunicação
  // -------------------------------------------------------------------
  'msg.text': def({ type: 'msg.text', label: 'Texto', category: 'message', icon: 'message-square-text', description: 'Mensagem de texto (dentro da janela de 24 h).',
    schema: z.object({ text: tpl(), typing }), input: true, needsContact: true,
    fields: [{ key: 'text', label: 'Mensagem', kind: 'textarea', required: true, inline: true }, TYPING_FIELD],
    ports: () => [P.next, P.error], summary: (c) => lim(c.text, 90) }),
  ...Object.fromEntries((['image', 'audio', 'video', 'document'] as const).map((k) => {
    const L = { image: ['Imagem', 'image'], audio: ['Áudio', 'mic'], video: ['Vídeo', 'clapperboard'], document: ['Documento', 'file-text'] }[k];
    const type = `msg.${k}`;
    return [type, def({ type, label: L[0]!, category: 'message' as const, icon: L[1]!, description: `${L[0]} da biblioteca de arquivos.`,
      schema: z.object({ mediaId: uuidOrNull, caption: tpl(FLOW_LIMITS.caption), typing }), input: true, needsContact: true,
      fields: [{ key: 'mediaId', label: 'Arquivo', kind: 'media' as const, required: true, inline: true },
        ...(k === 'audio' ? [] : [{ key: 'caption', label: 'Legenda', kind: 'textarea' as const }]), TYPING_FIELD],
      ports: () => [P.next, P.error],
      check: (c: { mediaId: string | null }, x: CheckCtx) => (!c.mediaId ? ['escolha o arquivo'] : exists(x.media, c.mediaId, 'arquivo apagado da biblioteca')) })];
  })) as Record<'msg.image' | 'msg.audio' | 'msg.video' | 'msg.document', NodeDef<z.ZodObject<{ mediaId: z.ZodDefault<z.ZodNullable<z.ZodString>>; caption: z.ZodDefault<z.ZodString>; typing: z.ZodDefault<z.ZodNumber> }>>>,
  'msg.template': def({ type: 'msg.template', label: 'Modelo aprovado', category: 'message', icon: 'badge-check', description: 'Modelo aprovado pela Meta: único tipo aceito fora da janela de 24 h.',
    schema: z.object({ name: z.string().regex(/^[a-z0-9_]{0,512}$/, 'nome do modelo inválido').default(''), lang: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/).default('pt_BR'), params: z.array(tpl(500)).max(10).default([]) }),
    input: true, needsContact: true,
    fields: [{ key: 'name', label: 'Modelo', kind: 'template', required: true, inline: true }],
    ports: () => [P.next, P.error], summary: (c) => (c.name ? `${c.name} (${c.lang})` : '') }),
  'msg.menu': def({ type: 'msg.menu', label: 'Menu numérico', category: 'message', icon: 'list-ordered', description: 'Texto com opções 1, 2, 3… Cada opção tem sua saída.',
    schema: z.object({ text: tpl(), options: z.array(option(60)).max(FLOW_LIMITS.menuOptions).default(() => opts(['Opção 1', 'Opção 2'])), timeout: timeoutDur, typing }),
    input: true, waits: true, needsContact: true,
    fields: [{ key: 'text', label: 'Pergunta', kind: 'textarea', required: true, inline: true }, { key: 'options', label: 'Opções', kind: 'options', max: 60, inline: true },
      { key: 'timeout', label: 'Tempo para responder', kind: 'duration_opt' }, TYPING_FIELD],
    ports: (c) => [...c.options.map(optPort), P.invalid, P.timeout, P.error],
    outputs: [{ key: 'choice', label: 'Opção escolhida', type: 'text', example: 'Comprar' }, { key: 'text', label: 'Texto respondido', type: 'text', example: '1' }],
    check: (c) => (c.options.length < 1 ? ['adicione pelo menos uma opção'] : []), summary: (c) => lim(c.text, 70) }),
  'msg.buttons': def({ type: 'msg.buttons', label: 'Botões', category: 'message', icon: 'rectangle-horizontal', description: 'Até 3 botões oficiais de resposta (título até 20 caracteres).',
    schema: z.object({ text: tpl(1024), buttons: z.array(option(FLOW_LIMITS.buttonTitle)).max(FLOW_LIMITS.buttons, 'no máximo 3 botões').default(() => opts(['Sim', 'Não'])), timeout: timeoutDur, typing }),
    input: true, waits: true, needsContact: true,
    fields: [{ key: 'text', label: 'Texto', kind: 'textarea', required: true, inline: true }, { key: 'buttons', label: 'Botões', kind: 'options', max: FLOW_LIMITS.buttonTitle, inline: true },
      { key: 'timeout', label: 'Tempo para responder', kind: 'duration_opt' }, TYPING_FIELD],
    ports: (c) => [...c.buttons.map(optPort), P.invalid, P.timeout, P.error],
    outputs: [{ key: 'choice', label: 'Botão escolhido', type: 'text', example: 'Sim' }],
    check: (c) => (c.buttons.length < 1 ? ['adicione pelo menos um botão'] : []), summary: (c) => lim(c.text, 70) }),
  'msg.list': def({ type: 'msg.list', label: 'Lista interativa', category: 'message', icon: 'list', description: 'Lista oficial com até 10 opções (título até 24 caracteres).',
    schema: z.object({ text: tpl(4096), button: z.string().trim().max(FLOW_LIMITS.listButton).default('Ver opções'),
      rows: z.array(option(FLOW_LIMITS.listTitle).extend({ description: z.string().max(FLOW_LIMITS.listDescription).default('') })).max(FLOW_LIMITS.listRows, 'no máximo 10 opções')
        .default(() => opts(['Opção 1', 'Opção 2']).map((o) => ({ ...o, description: '' }))), timeout: timeoutDur, typing }),
    input: true, waits: true, needsContact: true,
    fields: [{ key: 'text', label: 'Texto', kind: 'textarea', required: true, inline: true }, { key: 'button', label: 'Texto do botão da lista', kind: 'text', max: FLOW_LIMITS.listButton },
      { key: 'rows', label: 'Opções', kind: 'rows', max: FLOW_LIMITS.listTitle, inline: true }, { key: 'timeout', label: 'Tempo para responder', kind: 'duration_opt' }, TYPING_FIELD],
    ports: (c) => [...c.rows.map(optPort), P.invalid, P.timeout, P.error],
    outputs: [{ key: 'choice', label: 'Opção escolhida', type: 'text', example: 'Rastrear pedido' }],
    check: (c) => (c.rows.length < 1 ? ['adicione pelo menos uma opção'] : !c.button.trim() ? ['escreva o texto do botão'] : []), summary: (c) => lim(c.text, 70) }),
  'msg.random': def({ type: 'msg.random', label: 'Mensagem aleatória', category: 'message', icon: 'shuffle', description: 'Sorteia uma das variações (evita mensagens idênticas).',
    schema: z.object({ variants: z.array(tpl()).max(FLOW_LIMITS.variants).default(['', '']), typing }), input: true, needsContact: true,
    fields: [{ key: 'variants', label: 'Variações', kind: 'variants', inline: true }, TYPING_FIELD], ports: () => [P.next, P.error],
    check: (c) => (c.variants.filter((v) => v.trim()).length < 2 ? ['escreva pelo menos 2 variações'] : []), summary: (c) => `${c.variants.filter((v) => v.trim()).length} variações` }),
  'msg.question': def({ type: 'msg.question', label: 'Pergunta', category: 'message', icon: 'circle-question-mark', description: 'Pergunta e guarda a resposta numa variável, com validação.',
    schema: z.object({ text: tpl(), saveAs: varNameOpt, validation: z.enum(['text', 'number', 'email', 'phone', 'cpf', 'date', 'yesno']).default('text'), timeout: timeoutDur, typing }),
    input: true, waits: true, needsContact: true,
    fields: [{ key: 'text', label: 'Pergunta', kind: 'textarea', required: true, inline: true }, { key: 'saveAs', label: 'Guardar em', kind: 'variable', required: true, inline: true },
      { key: 'validation', label: 'Tipo de resposta', kind: 'select', options: [{ value: 'text', label: 'Texto livre' }, { value: 'number', label: 'Número' }, { value: 'email', label: 'E-mail' }, { value: 'phone', label: 'Telefone' }, { value: 'cpf', label: 'CPF' }, { value: 'date', label: 'Data (DD/MM/AAAA)' }, { value: 'yesno', label: 'Sim ou não' }] },
      { key: 'timeout', label: 'Tempo para responder', kind: 'duration_opt' }, TYPING_FIELD],
    ports: () => [{ id: 'answered', label: 'Respondeu', tone: 'ok' }, P.invalid, P.timeout, P.error], declares: (c) => (c.saveAs ? [c.saveAs] : []),
    outputs: [{ key: 'answer', label: 'Resposta', type: 'text', example: 'maria@exemplo.com' }], summary: (c) => lim(c.text, 70) }),
  'msg.capture': def({ type: 'msg.capture', label: 'Capturar resposta', category: 'message', icon: 'text-cursor-input', description: 'Espera a próxima mensagem do contato e guarda numa variável.',
    schema: z.object({ saveAs: varNameOpt, timeout: timeoutDur }), input: true, waits: true, needsContact: true,
    fields: [{ key: 'saveAs', label: 'Guardar em', kind: 'variable', required: true, inline: true }, { key: 'timeout', label: 'Tempo para responder', kind: 'duration_opt' }],
    ports: () => [{ id: 'answered', label: 'Respondeu', tone: 'ok' }, P.timeout], declares: (c) => (c.saveAs ? [c.saveAs] : []),
    outputs: [{ key: 'answer', label: 'Resposta', type: 'text', example: 'Rua das Flores, 10' }] }),

  // -------------------------------------------------------------------
  // Lógica
  // -------------------------------------------------------------------
  'logic.if': def({ type: 'logic.if', label: 'SE / SENÃO', category: 'logic', icon: 'split', description: 'Segue por "sim" ou "não" conforme uma condição.',
    schema: z.object({ condition: condition.default({ left: 'message.text', op: 'contains', right: '' }) }), input: true,
    fields: [{ key: 'condition', label: 'Condição', kind: 'conditions', inline: true }],
    ports: () => [{ id: 'true', label: 'Sim', tone: 'ok' }, { id: 'false', label: 'Não', tone: 'muted' }],
    summary: (c) => `${c.condition.left} ${c.condition.op} ${c.condition.right}` }),
  'logic.and_or': def({ type: 'logic.and_or', label: 'E / OU', category: 'logic', icon: 'git-merge', description: 'Várias condições combinadas com E (todas) ou OU (qualquer).',
    schema: z.object({ combinator: z.enum(['and', 'or']).default('and'), conditions: z.array(condition).max(FLOW_LIMITS.conditions).default([{ left: 'message.text', op: 'not_empty', right: '' }]) }), input: true,
    fields: [{ key: 'combinator', label: 'Combinar', kind: 'select', options: [{ value: 'and', label: 'Todas (E)' }, { value: 'or', label: 'Qualquer uma (OU)' }], inline: true }, { key: 'conditions', label: 'Condições', kind: 'conditions', inline: true }],
    ports: () => [{ id: 'true', label: 'Verdadeiro', tone: 'ok' }, { id: 'false', label: 'Falso', tone: 'muted' }],
    check: (c) => (conditionList.safeParse(c.conditions).success ? [] : ['complete as condições']) }),
  'logic.multi': def({ type: 'logic.multi', label: 'Múltiplas condições', category: 'logic', icon: 'git-fork', description: 'Testa os caminhos em ordem; o primeiro verdadeiro vence.',
    schema: z.object({ branches: z.array(z.object({ id: flowId, label: z.string().trim().max(40).default(''), combinator: z.enum(['and', 'or']).default('and'), conditions: z.array(condition).max(FLOW_LIMITS.conditions).default([]) }))
      .max(FLOW_LIMITS.branches).default(() => [{ id: newId('b'), label: 'Caminho 1', combinator: 'and' as const, conditions: [{ left: 'message.text', op: 'contains' as const, right: '' }] }]) }), input: true,
    fields: [{ key: 'branches', label: 'Caminhos', kind: 'branches', inline: true }],
    ports: (c) => [...c.branches.map((b) => ({ id: `opt:${b.id}`, label: b.label || 'Caminho', tone: 'branch' as const })), { id: 'else', label: 'Nenhum', tone: 'muted' }],
    check: (c) => (c.branches.some((b) => !b.conditions.length) ? ['cada caminho precisa de pelo menos uma condição'] : []) }),
  'logic.switch': def({ type: 'logic.switch', label: 'Escolha (switch)', category: 'logic', icon: 'list-tree', description: 'Compara um valor com uma lista de casos.',
    schema: z.object({ value: tpl(300).default('{{message.text}}'), cases: z.array(z.object({ id: flowId, value: z.string().trim().max(100).default('') })).max(FLOW_LIMITS.cases).default(() => [{ id: newId('c'), value: '' }]) }), input: true,
    fields: [{ key: 'value', label: 'Valor', kind: 'text', required: true, inline: true }, { key: 'cases', label: 'Casos', kind: 'cases', inline: true }],
    ports: (c) => [...c.cases.map((k) => ({ id: `opt:${k.id}`, label: k.value || '(vazio)', tone: 'branch' as const })), { id: 'default', label: 'Outro valor', tone: 'muted' }] }),
  'logic.wait': def({ type: 'logic.wait', label: 'Aguardar intervalo', category: 'logic', icon: 'timer', description: 'Pausa e continua depois (sobrevive a reinícios do servidor).',
    schema: z.object({ delay: duration.default({ amount: 10, unit: 'm' }) }), input: true, waits: true,
    fields: [{ key: 'delay', label: 'Esperar', kind: 'duration', inline: true }], ports: () => [P.next], summary: (c) => ms(c.delay) }),
  'logic.wait_reply': def({ type: 'logic.wait_reply', label: 'Aguardar resposta', category: 'logic', icon: 'hourglass', description: 'Espera o contato escrever (com prazo).',
    schema: z.object({ saveAs: varNameOpt, timeout: duration.default({ amount: 1, unit: 'h' }) }), input: true, waits: true, needsContact: true,
    fields: [{ key: 'timeout', label: 'Prazo', kind: 'duration', inline: true }, { key: 'saveAs', label: 'Guardar em (opcional)', kind: 'variable' }],
    ports: () => [{ id: 'replied', label: 'Respondeu', tone: 'ok' }, P.timeout], declares: (c) => (c.saveAs ? [c.saveAs] : []) }),
  'logic.wait_event': def({ type: 'logic.wait_event', label: 'Aguardar evento', category: 'logic', icon: 'radio', description: 'Espera algo acontecer no Nutra (ex.: pedido entregue).',
    schema: z.object({ event: z.enum(['order_delivered', 'payment_confirmed', 'order_updated', 'deal_moved', 'tag_added', 'webhook']).default('order_delivered'), timeout: duration.default({ amount: 7, unit: 'd' }) }), input: true, waits: true,
    fields: [{ key: 'event', label: 'Evento', kind: 'select', options: [{ value: 'order_delivered', label: 'Pedido entregue' }, { value: 'payment_confirmed', label: 'Pagamento confirmado' }, { value: 'order_updated', label: 'Pedido atualizado' }, { value: 'deal_moved', label: 'Negócio mudou de etapa' }, { value: 'tag_added', label: 'Etiqueta adicionada' }, { value: 'webhook', label: 'Webhook do fluxo' }], inline: true },
      { key: 'timeout', label: 'Prazo', kind: 'duration', inline: true }],
    ports: () => [{ id: 'event', label: 'Aconteceu', tone: 'ok' }, P.timeout] }),
  'logic.set_var': def({ type: 'logic.set_var', label: 'Definir variável', category: 'logic', icon: 'variable', description: 'Guarda valores para usar depois ({{vars.nome}}).',
    schema: z.object({ assignments: z.array(z.object({ name: varName, value: tpl(1000), type: z.enum(['text', 'number', 'boolean']).default('text') })).max(FLOW_LIMITS.assignments).default([]) }), input: true,
    fields: [{ key: 'assignments', label: 'Variáveis', kind: 'assignments', inline: true }], ports: () => [P.next],
    declares: (c) => c.assignments.map((a) => a.name), check: (c) => (!c.assignments.length ? ['adicione uma variável'] : []) }),
  'logic.ab_test': def({ type: 'logic.ab_test', label: 'Teste A/B', category: 'logic', icon: 'flask-conical', description: 'Divide os contatos entre caminhos por peso (sorteio fixo por execução).',
    schema: z.object({ variants: z.array(z.object({ id: flowId, label: z.string().trim().max(30).default(''), weight: z.number().int().min(0).max(100).default(50) })).min(2).max(FLOW_LIMITS.variants)
      .default(() => [{ id: newId('a'), label: 'A', weight: 50 }, { id: newId('b'), label: 'B', weight: 50 }]) }), input: true,
    fields: [{ key: 'variants', label: 'Caminhos e pesos', kind: 'weights', inline: true }],
    ports: (c) => c.variants.map((v) => ({ id: `opt:${v.id}`, label: `${v.label || '?'} (${v.weight}%)`, tone: 'branch' as const })),
    check: (c) => (c.variants.reduce((s, v) => s + v.weight, 0) <= 0 ? ['os pesos somam zero'] : []) }),
  'logic.weekdays': def({ type: 'logic.weekdays', label: 'Dias da semana', category: 'logic', icon: 'calendar-days', description: 'Segue por "sim" nos dias marcados.',
    schema: z.object({ days: z.array(z.number().int().min(0).max(6)).max(7).default([1, 2, 3, 4, 5]), timezone }), input: true,
    fields: [{ key: 'days', label: 'Dias', kind: 'weekdays', inline: true }],
    ports: () => [{ id: 'match', label: 'Dia marcado', tone: 'ok' }, { id: 'else', label: 'Outro dia', tone: 'muted' }] }),
  'logic.business_hours': def({ type: 'logic.business_hours', label: 'Horário de funcionamento', category: 'logic', icon: 'clock', description: 'Dentro ou fora do expediente (com feriados).',
    schema: z.object({ timezone, schedule: z.array(z.object({ day: z.number().int().min(0).max(6), start: hhmm, end: hhmm })).max(21)
      .default([1, 2, 3, 4, 5].map((day) => ({ day, start: '08:00', end: '18:00' }))), holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(60).default([]) }), input: true,
    fields: [{ key: 'schedule', label: 'Expediente', kind: 'schedule', inline: true }, { key: 'holidays', label: 'Feriados (AAAA-MM-DD)', kind: 'dates' }],
    ports: () => [{ id: 'open', label: 'Aberto', tone: 'ok' }, { id: 'closed', label: 'Fechado', tone: 'muted' }],
    check: (c) => (c.schedule.some((s) => s.start >= s.end) ? ['o fim do expediente precisa ser depois do início'] : []) }),
  'logic.subflow': def({ type: 'logic.subflow', label: 'Subfluxo', category: 'logic', icon: 'workflow', description: 'Executa outro fluxo publicado e volta quando ele termina.',
    schema: z.object({ flowId: uuidOrNull }), input: true, waits: true,
    fields: [{ key: 'flowId', label: 'Fluxo', kind: 'flow', required: true, inline: true }],
    ports: () => [{ id: 'done', label: 'Concluiu', tone: 'ok' }, { id: 'failed', label: 'Não concluiu', tone: 'error' }],
    check: (c, x) => (!c.flowId ? ['escolha o fluxo'] : c.flowId === x.flowId ? ['um fluxo não pode chamar a si mesmo'] : x.flows && !x.flows.get(c.flowId)?.published ? ['o subfluxo precisa estar publicado'] : []) }),

  // -------------------------------------------------------------------
  // Atendimento
  // -------------------------------------------------------------------
  'svc.transfer': def({ type: 'svc.transfer', label: 'Transferir', category: 'service', icon: 'user-round-check', description: 'Passa para um atendente ou setor; o robô para de responder.',
    schema: z.object({ target: z.enum(['department', 'user', 'auto']).default('auto'), departmentId: uuidOrNull, userId: uuidOrNull,
      mode: z.enum(['sequential', 'least_load', 'random', 'weighted']).default('least_load'), preferOwner: z.boolean().default(true), note: tpl(500) }),
    input: true, needsContact: true,
    fields: [{ key: 'target', label: 'Para', kind: 'select', options: [{ value: 'auto', label: 'Equipe (distribuição padrão)' }, { value: 'department', label: 'Setor' }, { value: 'user', label: 'Atendente' }], inline: true },
      { key: 'departmentId', label: 'Setor', kind: 'department', showIf: { key: 'target', in: ['department'] }, inline: true },
      { key: 'userId', label: 'Atendente', kind: 'user', showIf: { key: 'target', in: ['user'] }, inline: true },
      { key: 'mode', label: 'Distribuição', kind: 'select', options: DIST, showIf: { key: 'target', in: ['department', 'auto'] } },
      { key: 'preferOwner', label: 'Priorizar o responsável do cliente', kind: 'toggle' }, { key: 'note', label: 'Anotação para a equipe', kind: 'textarea' }],
    ports: () => [{ id: 'unavailable', label: 'Ninguém disponível', tone: 'error' }], terminal: true,
    check: (c, x) => (c.target === 'department' && !c.departmentId ? ['escolha o setor'] : c.target === 'user' && !c.userId ? ['escolha o atendente']
      : [...exists(x.departments, c.target === 'department' ? c.departmentId : null, 'setor apagado'), ...exists(x.users, c.target === 'user' ? c.userId : null, 'atendente não está mais na equipe')]) }),
  'svc.note': def({ type: 'svc.note', label: 'Anotação', category: 'service', icon: 'sticky-note', description: 'Nota interna na conversa (o cliente não vê).',
    schema: z.object({ text: tpl(2000) }), input: true, needsContact: true, fields: [{ key: 'text', label: 'Nota', kind: 'textarea', required: true, inline: true }], ports: () => [P.next], summary: (c) => lim(c.text, 70) }),
  'svc.tag_add': def({ type: 'svc.tag_add', label: 'Adicionar etiqueta', category: 'service', icon: 'tag', description: 'Etiqueta no cadastro do cliente (cria o cliente se preciso).',
    schema: z.object({ tag: z.string().trim().max(40).default('') }), input: true, needsContact: true,
    fields: [{ key: 'tag', label: 'Etiqueta', kind: 'text', required: true, inline: true }], ports: () => [P.next, P.error], summary: (c) => c.tag }),
  'svc.tag_remove': def({ type: 'svc.tag_remove', label: 'Remover etiqueta', category: 'service', icon: 'tag', description: 'Tira a etiqueta do cliente.',
    schema: z.object({ tag: z.string().trim().max(40).default('') }), input: true, needsContact: true,
    fields: [{ key: 'tag', label: 'Etiqueta', kind: 'text', required: true, inline: true }], ports: () => [P.next, P.error], summary: (c) => c.tag }),
  'svc.close': def({ type: 'svc.close', label: 'Finalizar atendimento', category: 'service', icon: 'circle-check-big', description: 'Encerra a conversa (com mensagem opcional).',
    schema: z.object({ message: tpl(1000) }), input: true, needsContact: true, terminal: true,
    fields: [{ key: 'message', label: 'Mensagem de despedida (opcional)', kind: 'textarea', inline: true }], ports: () => [] }),

  // -------------------------------------------------------------------
  // Nutra (ações internas, com as permissões de quem publicou)
  // -------------------------------------------------------------------
  'int.customer_get': def({ type: 'int.customer_get', label: 'Consultar cliente', category: 'internal', icon: 'contact', description: 'Carrega o cadastro do cliente da conversa.',
    schema: z.object({}), input: true, needsContact: true, fields: [],
    ports: () => [{ id: 'found', label: 'Encontrado', tone: 'ok' }, { id: 'not_found', label: 'Sem cadastro', tone: 'muted' }],
    outputs: [{ key: 'id', label: 'Id do cliente', type: 'text', example: '9a1…' }, { key: 'name', label: 'Nome', type: 'text', example: 'Maria' }, { key: 'email', label: 'E-mail', type: 'text', example: 'maria@…' }, { key: 'tags', label: 'Etiquetas', type: 'list', example: 'vip' }, { key: 'orders', label: 'Pedidos', type: 'number', example: '3' }] }),
  'int.customer_update': def({ type: 'int.customer_update', label: 'Atualizar cliente', category: 'internal', icon: 'user-pen', description: 'Atualiza nome, e-mail ou acrescenta observação (cria o cadastro se não existir).',
    schema: z.object({ name: tpl(160), email: tpl(200), appendNote: tpl(1000) }), input: true, needsContact: true, mustHandleError: true,
    fields: [{ key: 'name', label: 'Nome', kind: 'text', inline: true }, { key: 'email', label: 'E-mail', kind: 'text' }, { key: 'appendNote', label: 'Acrescentar observação', kind: 'textarea' }],
    ports: () => [P.next, P.error], check: (c) => (!c.name && !c.email && !c.appendNote ? ['preencha pelo menos um campo'] : []) }),
  'int.order_get': def({ type: 'int.order_get', label: 'Consultar pedido', category: 'internal', icon: 'receipt', description: 'Último pedido do cliente ou pelo número.',
    schema: z.object({ which: z.enum(['latest', 'number']).default('latest'), number: tpl(40) }), input: true,
    fields: [{ key: 'which', label: 'Qual', kind: 'select', options: [{ value: 'latest', label: 'Último do cliente' }, { value: 'number', label: 'Pelo número' }], inline: true },
      { key: 'number', label: 'Número', kind: 'text', placeholder: '{{vars.numero_pedido}}', showIf: { key: 'which', in: ['number'] } }],
    ports: () => [{ id: 'found', label: 'Encontrado', tone: 'ok' }, { id: 'not_found', label: 'Não encontrado', tone: 'muted' }],
    outputs: [{ key: 'number', label: 'Número', type: 'text', example: '#1042' }, { key: 'total', label: 'Valor', type: 'money', example: 'R$ 297,00' }, { key: 'logistics', label: 'Entrega', type: 'text', example: 'in_transit' }, { key: 'tracking_code', label: 'Rastreio', type: 'text', example: 'AA…BR' }] }),
  'int.order_create': def({ type: 'int.order_create', label: 'Criar pedido', category: 'internal', icon: 'file-plus', description: 'Cria pedido para o cliente (precisa estar autorizado nas configurações do fluxo).',
    schema: z.object({ items: z.array(z.object({ productId: uuidOrNull, kitId: uuidOrNull, quantity: z.number().int().min(1).max(100).default(1) })).max(20).default([]), confirm: z.boolean().default(false), note: tpl(500) }),
    input: true, needsContact: true, mustHandleError: true,
    fields: [{ key: 'items', label: 'Itens', kind: 'order_items', inline: true }, { key: 'confirm', label: 'Já confirmar a venda', kind: 'toggle' }, { key: 'note', label: 'Observação', kind: 'textarea' }],
    ports: () => [{ id: 'created', label: 'Criado', tone: 'ok' }, P.error], outputs: [{ key: 'number', label: 'Número', type: 'text', example: '#1043' }],
    check: (c) => (!c.items.length || c.items.some((i) => !i.productId && !i.kitId) ? ['escolha os itens do pedido'] : []) }),
  'int.order_update': def({ type: 'int.order_update', label: 'Atualizar pedido', category: 'internal', icon: 'file-pen', description: 'Muda a situação do pedido da execução (só transições permitidas).',
    schema: z.object({ axis: z.enum(['commercial', 'logistics']).default('commercial'), to: z.string().max(40).default(''), note: tpl(300) }), input: true, mustHandleError: true,
    fields: [{ key: 'axis', label: 'Situação', kind: 'select', options: [{ value: 'commercial', label: 'Comercial' }, { value: 'logistics', label: 'Entrega' }], inline: true },
      { key: 'to', label: 'Para', kind: 'select', options: ALL_STATUS, required: true, inline: true }, { key: 'note', label: 'Observação', kind: 'text' }],
    ports: () => [P.next, P.error] }),
  'int.payment_get': def({ type: 'int.payment_get', label: 'Consultar pagamento', category: 'internal', icon: 'wallet', description: 'Situação financeira do pedido da execução.',
    schema: z.object({}), input: true, fields: [],
    ports: () => [{ id: 'found', label: 'Encontrado', tone: 'ok' }, { id: 'not_found', label: 'Sem pedido', tone: 'muted' }],
    outputs: [{ key: 'status', label: 'Situação', type: 'text', example: 'to_receive' }, { key: 'received', label: 'Recebido', type: 'money', example: 'R$ 0,00' }, { key: 'to_receive', label: 'A receber', type: 'money', example: 'R$ 297,00' }] }),
  'int.logistics_get': def({ type: 'int.logistics_get', label: 'Consultar entrega', category: 'internal', icon: 'truck', description: 'Rastreio e situação da entrega do pedido.',
    schema: z.object({}), input: true, fields: [],
    ports: () => [{ id: 'found', label: 'Encontrado', tone: 'ok' }, { id: 'not_found', label: 'Sem pedido', tone: 'muted' }],
    outputs: [{ key: 'status', label: 'Situação', type: 'text', example: 'in_transit' }, { key: 'tracking_code', label: 'Rastreio', type: 'text', example: 'AA…BR' }, { key: 'carrier', label: 'Transportadora', type: 'text', example: 'Correios' }] }),
  'int.crm_stage': def({ type: 'int.crm_stage', label: 'Etapa do CRM', category: 'internal', icon: 'kanban', description: 'Move o negócio do cliente para a etapa (ou cria o negócio).',
    schema: z.object({ stageId: uuidOrNull, title: tpl(160).default('{{contact.name}}'), create: z.boolean().default(true) }), input: true, needsContact: true, mustHandleError: true,
    fields: [{ key: 'stageId', label: 'Etapa', kind: 'stage', required: true, inline: true }, { key: 'create', label: 'Criar negócio se não existir', kind: 'toggle' }, { key: 'title', label: 'Título do negócio', kind: 'text' }],
    ports: () => [P.next, P.error], check: (c, x) => (!c.stageId ? ['escolha a etapa'] : exists(x.stages, c.stageId, 'etapa apagada')) }),
  'int.task_create': def({ type: 'int.task_create', label: 'Criar tarefa', category: 'internal', icon: 'list-checks', description: 'Tarefa para o responsável da conversa ou uma pessoa.',
    schema: z.object({ title: tpl(160), description: tpl(1000), assignee: z.enum(['owner', 'user']).default('owner'), userId: uuidOrNull, dueHours: z.number().int().min(0).max(720).default(24), priority: z.enum(['low', 'normal', 'high']).default('normal') }),
    input: true, mustHandleError: true,
    fields: [{ key: 'title', label: 'Título', kind: 'text', required: true, inline: true }, { key: 'assignee', label: 'Para', kind: 'select', options: [{ value: 'owner', label: 'Responsável da conversa' }, { value: 'user', label: 'Pessoa' }] },
      { key: 'userId', label: 'Pessoa', kind: 'user', showIf: { key: 'assignee', in: ['user'] } }, { key: 'dueHours', label: 'Prazo (horas)', kind: 'number', min: 0, max: 720 },
      { key: 'priority', label: 'Prioridade', kind: 'select', options: [{ value: 'low', label: 'Baixa' }, { value: 'normal', label: 'Normal' }, { value: 'high', label: 'Alta' }] }, { key: 'description', label: 'Descrição', kind: 'textarea' }],
    ports: () => [P.next, P.error], summary: (c) => lim(c.title, 60) }),
  'int.notify_user': def({ type: 'int.notify_user', label: 'Notificar usuário', category: 'internal', icon: 'bell', description: 'Aviso no Nutra (e no celular, se a pessoa ativou).',
    schema: z.object({ target: z.enum(['owner', 'user']).default('owner'), userId: uuidOrNull, title: tpl(120), body: tpl(500) }), input: true,
    fields: [{ key: 'target', label: 'Para', kind: 'select', options: [{ value: 'owner', label: 'Responsável da conversa' }, { value: 'user', label: 'Pessoa' }], inline: true },
      { key: 'userId', label: 'Pessoa', kind: 'user', showIf: { key: 'target', in: ['user'] } }, { key: 'title', label: 'Título', kind: 'text', required: true, inline: true }, { key: 'body', label: 'Texto', kind: 'textarea' }],
    ports: () => [P.next, P.error], summary: (c) => lim(c.title, 60) }),

  // -------------------------------------------------------------------
  // Externas
  // -------------------------------------------------------------------
  'ext.http': def({ type: 'ext.http', label: 'Requisição HTTP', category: 'external', icon: 'globe', description: 'Chama uma API (só endereços públicos HTTPS; rede interna bloqueada).',
    schema: z.object({ method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'), url: tpl(2000), headers: z.array(z.object({ key: z.string().trim().max(100), value: tpl(1000) })).max(FLOW_LIMITS.headers).default([]),
      body: tpl(FLOW_LIMITS.httpBodyMax), credentialId: uuidOrNull, timeoutMs: z.number().int().min(1000).max(FLOW_LIMITS.httpTimeoutMs).default(8000), saveAs: varNameOpt }),
    input: true, mustHandleError: true,
    fields: [{ key: 'method', label: 'Método', kind: 'select', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({ value: m, label: m })), inline: true },
      { key: 'url', label: 'Endereço (https://…)', kind: 'text', required: true, inline: true }, { key: 'credentialId', label: 'Credencial (opcional)', kind: 'credential' },
      { key: 'headers', label: 'Cabeçalhos', kind: 'keyvalue' }, { key: 'body', label: 'Corpo (JSON com variáveis)', kind: 'json', showIf: { key: 'method', in: ['POST', 'PUT', 'PATCH', 'DELETE'] } },
      { key: 'timeoutMs', label: 'Tempo limite (ms)', kind: 'number', min: 1000, max: FLOW_LIMITS.httpTimeoutMs }, { key: 'saveAs', label: 'Guardar resposta em', kind: 'variable' }],
    ports: () => [{ id: 'success', label: 'Sucesso (2xx)', tone: 'ok' }, P.error, { id: 'timeout', label: 'Tempo esgotado', tone: 'error' }],
    declares: (c) => (c.saveAs ? [c.saveAs] : []),
    outputs: [{ key: 'status', label: 'Código HTTP', type: 'number', example: '200' }, { key: 'body', label: 'Resposta', type: 'object', example: '{"ok":true}' }],
    check: (c, x) => [...(!/^https:\/\//i.test(c.url.trim()) && !c.url.trim().startsWith('{{') ? ['o endereço precisa começar com https://'] : []), ...exists(x.credentials, c.credentialId, 'credencial apagada: integração sem credencial')],
    summary: (c) => `${c.method} ${lim(c.url, 50)}` }),
  'ext.webhook_send': def({ type: 'ext.webhook_send', label: 'Enviar webhook', category: 'external', icon: 'send', description: 'POST JSON assinado (HMAC-SHA256) para outro sistema.',
    schema: z.object({ url: tpl(2000), payload: tpl(FLOW_LIMITS.httpBodyMax).default('{\n  "contato": "{{contact.wa_id}}",\n  "nome": "{{contact.name}}"\n}'), credentialId: uuidOrNull, timeoutMs: z.number().int().min(1000).max(FLOW_LIMITS.httpTimeoutMs).default(8000) }),
    input: true, mustHandleError: true,
    fields: [{ key: 'url', label: 'Endereço (https://…)', kind: 'text', required: true, inline: true }, { key: 'credentialId', label: 'Segredo da assinatura', kind: 'credential', required: true },
      { key: 'payload', label: 'JSON', kind: 'json' }, { key: 'timeoutMs', label: 'Tempo limite (ms)', kind: 'number', min: 1000, max: FLOW_LIMITS.httpTimeoutMs }],
    ports: () => [{ id: 'success', label: 'Entregue', tone: 'ok' }, P.error, { id: 'timeout', label: 'Tempo esgotado', tone: 'error' }],
    check: (c, x) => [...(!/^https:\/\//i.test(c.url.trim()) ? ['o endereço precisa começar com https://'] : []), ...(!c.credentialId ? ['integração sem credencial: escolha o segredo'] : exists(x.credentials, c.credentialId, 'credencial apagada'))] }),
  'ext.json_map': def({ type: 'ext.json_map', label: 'Mapear JSON', category: 'external', icon: 'braces', description: 'Copia campos de uma resposta para variáveis.',
    schema: z.object({ source: z.string().trim().max(200).default(''), mappings: z.array(z.object({ path: z.string().trim().max(200), saveAs: varName })).max(FLOW_LIMITS.fields).default([]) }), input: true,
    fields: [{ key: 'source', label: 'Origem (ex.: vars.resposta ou nodes.<id>.body)', kind: 'text', required: true, inline: true }, { key: 'mappings', label: 'Campos', kind: 'mappings', inline: true }],
    ports: () => [P.next], declares: (c) => c.mappings.map((m) => m.saveAs), check: (c) => (!c.mappings.length ? ['adicione um campo'] : []) }),

  // -------------------------------------------------------------------
  // IA
  // -------------------------------------------------------------------
  'ai.agent': def({ type: 'ai.agent', label: 'Agente de IA', category: 'ai', icon: 'bot', description: 'Conversa com o cliente usando o agente cadastrado, com limite e transbordo.',
    schema: z.object({ agentId: uuidOrNull, opening: tpl(1000), maxTurns: z.number().int().min(1).max(30).default(6), inactivity: duration.default({ amount: 30, unit: 'm' }) }),
    input: true, waits: true, needsContact: true, mustHandleError: true,
    fields: [{ key: 'agentId', label: 'Agente', kind: 'agent', required: true, inline: true }, { key: 'opening', label: 'Mensagem inicial (opcional)', kind: 'textarea' },
      { key: 'maxTurns', label: 'Máximo de respostas da IA', kind: 'number', min: 1, max: 30 }, { key: 'inactivity', label: 'Inatividade', kind: 'duration' }],
    ports: () => [{ id: 'resolved', label: 'Resolvido', tone: 'ok' }, { id: 'human', label: 'Pediu humano', tone: 'branch' }, { id: 'limit', label: 'Limite', tone: 'muted' }, { id: 'inactivity', label: 'Inatividade', tone: 'muted' }, P.error],
    check: (c, x) => (!c.agentId ? ['escolha o agente'] : exists(x.agents, c.agentId, 'agente inexistente ou desligado')) }),
  'ai.classify': def({ type: 'ai.classify', label: 'Classificar intenção', category: 'ai', icon: 'tags', description: 'A IA escolhe uma das categorias para a mensagem.',
    schema: z.object({ input: tpl(2000).default('{{message.text}}'), categories: z.array(z.object({ id: flowId, label: z.string().trim().max(40).default(''), description: z.string().max(200).default('') })).max(FLOW_LIMITS.categories)
      .default(() => [{ id: newId('k'), label: 'Comprar', description: 'quer comprar ou saber preço' }, { id: newId('k'), label: 'Suporte', description: 'dúvida sobre pedido já feito' }]) }),
    input: true, mustHandleError: true,
    fields: [{ key: 'input', label: 'Texto a classificar', kind: 'text', inline: true }, { key: 'categories', label: 'Categorias', kind: 'categories', inline: true }],
    ports: (c) => [...c.categories.map((k) => ({ id: `opt:${k.id}`, label: k.label || '?', tone: 'branch' as const })), { id: 'other', label: 'Nenhuma', tone: 'muted' }, P.error],
    outputs: [{ key: 'category', label: 'Categoria', type: 'text', example: 'Suporte' }],
    check: (c) => (c.categories.length < 2 ? ['adicione pelo menos 2 categorias'] : c.categories.some((k) => !k.label) ? ['dê nome a todas as categorias'] : []) }),
  'ai.summarize': def({ type: 'ai.summarize', label: 'Resumir conversa', category: 'ai', icon: 'scroll-text', description: 'Resumo curto da conversa para a equipe.',
    schema: z.object({ saveAs: varNameOpt, addNote: z.boolean().default(true) }), input: true, needsContact: true, mustHandleError: true,
    fields: [{ key: 'addNote', label: 'Gravar como anotação na conversa', kind: 'toggle', inline: true }, { key: 'saveAs', label: 'Guardar em', kind: 'variable' }],
    ports: () => [P.next, P.error], declares: (c) => (c.saveAs ? [c.saveAs] : []), outputs: [{ key: 'summary', label: 'Resumo', type: 'text', example: 'Cliente quer trocar o endereço…' }] }),
  'ai.extract': def({ type: 'ai.extract', label: 'Extrair dados', category: 'ai', icon: 'scan-text', description: 'Tira campos estruturados do texto (ex.: CEP, nome, produto).',
    schema: z.object({ input: tpl(4000).default('{{message.text}}'), fields: z.array(z.object({ name: varName, type: z.enum(['text', 'number', 'boolean', 'date']).default('text'), description: z.string().max(200).default('') })).max(FLOW_LIMITS.fields).default([]) }),
    input: true, mustHandleError: true,
    fields: [{ key: 'input', label: 'Texto', kind: 'text', inline: true }, { key: 'fields', label: 'Campos', kind: 'extract_fields', inline: true }],
    ports: () => [P.next, P.error], declares: (c) => c.fields.map((f) => f.name), check: (c) => (!c.fields.length ? ['adicione pelo menos um campo'] : []) }),
  'ai.knowledge': def({ type: 'ai.knowledge', label: 'Base de conhecimento', category: 'ai', icon: 'book-open', description: 'Responde a pergunta usando só a base do agente.',
    schema: z.object({ agentId: uuidOrNull, question: tpl(2000).default('{{message.text}}'), saveAs: varNameOpt, send: z.boolean().default(true) }), input: true, mustHandleError: true,
    fields: [{ key: 'agentId', label: 'Agente (base)', kind: 'agent', required: true, inline: true }, { key: 'question', label: 'Pergunta', kind: 'text' },
      { key: 'send', label: 'Enviar a resposta ao cliente', kind: 'toggle' }, { key: 'saveAs', label: 'Guardar em', kind: 'variable' }],
    ports: () => [{ id: 'answered', label: 'Respondeu', tone: 'ok' }, { id: 'unknown', label: 'Não sabe', tone: 'muted' }, P.error], declares: (c) => (c.saveAs ? [c.saveAs] : []),
    check: (c, x) => (!c.agentId ? ['escolha o agente'] : exists(x.agents, c.agentId, 'agente inexistente ou desligado')) }),
  'ai.handoff': def({ type: 'ai.handoff', label: 'Encaminhar para humano', category: 'ai', icon: 'users', description: 'Resume a conversa com IA e transfere com a anotação.',
    schema: z.object({ departmentId: uuidOrNull, mode: z.enum(['sequential', 'least_load', 'random', 'weighted']).default('least_load') }), input: true, needsContact: true, terminal: true,
    fields: [{ key: 'departmentId', label: 'Setor (opcional)', kind: 'department', inline: true }, { key: 'mode', label: 'Distribuição', kind: 'select', options: DIST }],
    ports: () => [{ id: 'unavailable', label: 'Ninguém disponível', tone: 'error' }], check: (c, x) => exists(x.departments, c.departmentId, 'setor apagado') }),

  // -------------------------------------------------------------------
  // Encerramento
  // -------------------------------------------------------------------
  'end.csat': def({ type: 'end.csat', label: 'Pesquisa de satisfação', category: 'end', icon: 'star', description: 'Nota de 1 a 5 (lista oficial). Guarda em {{vars.csat}}.',
    schema: z.object({ text: tpl(1024).default('Como você avalia nosso atendimento?'), thanks: tpl(1000).default('Obrigado pela avaliação! 💚'), timeout: duration.default({ amount: 24, unit: 'h' }) }),
    input: true, waits: true, needsContact: true,
    fields: [{ key: 'text', label: 'Pergunta', kind: 'textarea', inline: true }, { key: 'thanks', label: 'Agradecimento', kind: 'textarea' }, { key: 'timeout', label: 'Prazo', kind: 'duration' }],
    ports: () => [{ id: 'answered', label: 'Avaliou', tone: 'ok' }, P.timeout], declares: () => ['csat'], outputs: [{ key: 'score', label: 'Nota', type: 'number', example: '5' }] }),
  'end.finish': def({ type: 'end.finish', label: 'Finalizar fluxo', category: 'end', icon: 'flag', description: 'Conclui a execução (a conversa continua aberta).',
    schema: z.object({ message: tpl(1000) }), input: true, terminal: true, fields: [{ key: 'message', label: 'Mensagem final (opcional)', kind: 'textarea', inline: true }], ports: () => [] }),
  'end.pause': def({ type: 'end.pause', label: 'Pausar', category: 'end', icon: 'pause', description: 'Pausa a execução até alguém retomar em Histórico.',
    schema: z.object({ reason: z.string().max(200).default('') }), input: true, waits: true, fields: [{ key: 'reason', label: 'Motivo', kind: 'text', inline: true }], ports: () => [{ id: 'next', label: 'Ao retomar' }] }),
  'end.cancel': def({ type: 'end.cancel', label: 'Cancelar', category: 'end', icon: 'circle-x', description: 'Cancela a execução sem mensagem.',
    schema: z.object({ reason: z.string().max(200).default('') }), input: true, terminal: true, fields: [{ key: 'reason', label: 'Motivo', kind: 'text', inline: true }], ports: () => [] }),
} as const;

export type FlowNodeType = keyof typeof FLOW_NODES;
export const FLOW_NODE_TYPES = Object.keys(FLOW_NODES) as FlowNodeType[];
export type NodeConfig<T extends FlowNodeType> = z.infer<(typeof FLOW_NODES)[T]['schema']>;
export const isFlowNodeType = (t: string): t is FlowNodeType => Object.prototype.hasOwnProperty.call(FLOW_NODES, t);
/** Definição sem o tipo exato (para código genérico: tela, validação, motor). */
export const nodeDef = (t: FlowNodeType): NodeDef => FLOW_NODES[t] as unknown as NodeDef;
export const isTrigger = (t: string) => t.startsWith('trigger.');
export const defaultConfig = (t: FlowNodeType): Record<string, unknown> => nodeDef(t).schema.parse({}) as Record<string, unknown>;
/** Configuração lida de um rascunho: o que não parsear volta ao padrão (o validador aponta o problema). */
export function readConfig(t: FlowNodeType, raw: unknown): { config: Record<string, unknown>; ok: boolean; issues: { path: string; message: string }[] } {
  const r = nodeDef(t).schema.safeParse(raw ?? {});
  if (r.success) return { config: r.data as Record<string, unknown>, ok: true, issues: [] };
  return { config: { ...defaultConfig(t), ...(typeof raw === 'object' && raw ? raw as Record<string, unknown> : {}) }, ok: false,
    issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
}
export function portsOf(t: FlowNodeType, config: unknown): PortDef[] {
  const r = nodeDef(t).schema.safeParse(config ?? {});
  return nodeDef(t).ports((r.success ? r.data : defaultConfig(t)) as never);
}
export function outputsOf(t: FlowNodeType, config: unknown): OutputVar[] {
  const o = nodeDef(t).outputs;
  if (!o) return [];
  if (typeof o === 'function') { const r = nodeDef(t).schema.safeParse(config ?? {}); return r.success ? o(r.data as never) : []; }
  return [...o];
}
export const ICONS: ReadonlySet<string> = new Set(Object.values(FLOW_NODES).map((d) => (d as unknown as NodeDef).icon));
