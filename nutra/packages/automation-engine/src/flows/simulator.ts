/**
 * Simulador: roda o MESMO intérprete e os MESMOS executores do motor, com um `io` de teste.
 * Nada sai do servidor: mensagens viram balões na tela, pedidos/tarefas/HTTP são só registrados, a IA é uma imitação local
 * (claramente marcada) e o relógio é virtual (dá para "avançar o tempo" e ver esperas de 24 h vencendo).
 * O estado vai e volta com a tela (memória do navegador, sem localStorage): o servidor não guarda nada.
 */
import { defaultFlowSettings, flowSettings, isTrigger, norm, orgFlowSettingsInput, type FlowGraph } from '@nutra/validation';
import { advance, wakeAtOf } from './interpreter';
import { FlowError, LIVE, type Counters, type FlowAi, type FlowIo, type FlowSession, type Inbound, type OutMessage, type StepRecord } from './types';

export interface SimContact { name: string; phone: string; tags: string[]; windowOpen: boolean; orderNumber: string; orderLogistics: string; orderFinancial: string; orderTotal: string }
export interface SimBubble { from: 'bot' | 'contact' | 'system'; text: string; options?: string[]; at: number }
export interface SimStep { nodeId: string; nodeType: string; status: StepRecord['status']; port: string | null; input: unknown; output: unknown; error: string | null; at: number; durationMs: number }
export interface SimState {
  session: Omit<FlowSession, 'graph' | 'settings'>;
  clock: number; contact: SimContact; transcript: SimBubble[]; steps: SimStep[]; path: string[]; forceFail: string[]; effects: string[];
}
export type SimAction =
  | { type: 'reply'; text: string; replyId?: string | null; kind?: string }
  | { type: 'event'; event: string; data?: Record<string, unknown> }
  | { type: 'advance'; ms: number }
  | { type: 'resume' }
  | { type: 'vars'; vars: Record<string, string> }
  | { type: 'force'; nodeIds: string[] };

const MAX_TRANSCRIPT = 200;
const counters = (): Counters => ({ steps: 0, messages: 0, invalid: 0, visits: {}, aiTurns: {} });

export const defaultSimContact = (): SimContact => ({ name: 'Cliente teste', phone: '5591900000000', tags: [], windowOpen: true, orderNumber: '', orderLogistics: '', orderFinancial: '', orderTotal: '' });

/** IA de imitação para o simulador (não chama a Anthropic): regras simples e previsíveis. */
export const simAi: FlowAi = {
  async agent(a) {
    const last = a.history.filter((h) => h.role === 'user').at(-1)?.text ?? '';
    const n = norm(last);
    if (/(humano|atendente|pessoa)/.test(n)) return { reply: '(simulação) Vou chamar alguém da equipe.', outcome: 'human', usage: { tokensIn: 0, tokensOut: 0, costMicros: 0 } };
    if (/(obrigad|resolvid|era isso)/.test(n)) return { reply: '(simulação) Que bom que ajudei!', outcome: 'resolved', usage: { tokensIn: 0, tokensOut: 0, costMicros: 0 } };
    if (/pedido/.test(n) && a.agent.tools.includes('consultar_pedido')) {
      const r = await a.runTool('consultar_pedido', {});
      return { reply: `(simulação) Consultei: ${r}`, outcome: 'continue', usage: { tokensIn: 0, tokensOut: 0, costMicros: 0 } };
    }
    return { reply: `(simulação) Resposta do agente "${a.agent.name}" para: ${last.slice(0, 120)}`, outcome: 'continue', usage: { tokensIn: 0, tokensOut: 0, costMicros: 0 } };
  },
  async classify(a) {
    const t = norm(a.text);
    const hit = a.categories.find((c) => [c.label, ...c.description.split(/[,;]| ou /)].map(norm).some((w) => w.length >= 3 && t.includes(w)));
    return { id: hit?.id ?? null, usage: { tokensIn: 0, tokensOut: 0, costMicros: 0 } };
  },
  async summarize(a) { return { text: `(simulação) ${a.lines.slice(-3).map((l) => `${l.who}: ${l.text}`).join(' | ').slice(0, 300)}`, usage: { tokensIn: 0, tokensOut: 0, costMicros: 0 } }; },
  async extract(a) {
    const values: Record<string, unknown> = {};
    for (const f of a.fields) {
      if (f.type === 'number') values[f.name] = a.text.match(/-?\d+(?:[.,]\d+)?/)?.[0]?.replace(',', '.') ?? null;
      else if (/mail/.test(f.name)) values[f.name] = a.text.match(/[^\s@]+@[^\s@]+\.[^\s@]+/)?.[0] ?? null;
      else if (/cep/.test(f.name)) values[f.name] = a.text.match(/\d{5}-?\d{3}/)?.[0] ?? null;
      else values[f.name] = null;
    }
    return { values, usage: { tokensIn: 0, tokensOut: 0, costMicros: 0 } };
  },
  async knowledge(a) {
    const words = norm(a.question).split(' ').filter((w) => w.length >= 4);
    const doc = a.knowledge.find((d) => words.some((w) => norm(d.content).includes(w)));
    return { answer: doc ? `(simulação, de "${doc.title}") ${doc.content.slice(0, 200)}` : null, usage: { tokensIn: 0, tokensOut: 0, costMicros: 0 } };
  },
};

export interface SimLookups {
  agent?: (id: string) => Promise<Awaited<ReturnType<FlowIo['agentGet']>>>;
  knowledge?: (ids: string[]) => Promise<{ title: string; content: string }[]>;
}

function simIo(st: SimState, lookups: SimLookups): FlowIo {
  const bubble = (from: SimBubble['from'], text: string, options?: string[]) => {
    st.transcript.push({ from, text, options, at: st.clock });
    if (st.transcript.length > MAX_TRANSCRIPT) st.transcript.splice(0, st.transcript.length - MAX_TRANSCRIPT);
  };
  const forced = (key: string) => st.forceFail.some((n) => key.startsWith(`${n}:`));
  const fail = (key: string) => { if (forced(key)) throw new FlowError('permanent', 'Falha forçada no simulador.'); };
  const order = () => (st.contact.orderNumber ? { id: 'sim-order', number: st.contact.orderNumber, total: st.contact.orderTotal, total_cents: 0, commercial: 'confirmed',
    logistics: st.contact.orderLogistics, financial: st.contact.orderFinancial, tracking_code: '', carrier: '', items: '', received: '', to_receive: '', method: '' } : null);
  let currentKey = '';
  const io: FlowIo = {
    simulated: true,
    now: () => st.clock,
    random: Math.random,
    sleep: async (ms) => { st.clock += ms; },
    async context() {
      const o = order();
      return {
        contact: { name: st.contact.name, first_name: st.contact.name.split(/\s+/)[0] ?? '', phone: `+${st.contact.phone}`, wa_id: st.contact.phone, tags: st.contact.tags, customer_id: 'sim-customer' },
        conversation: { id: 'sim-conversation', status: 'open', is_new: true, assignee_id: null, assignee_name: '', window_open: st.contact.windowOpen },
        channel: { type: 'whatsapp', phone_number_id: 'sim', display: 'Simulador' }, user: { id: null, name: '' },
        order: o ? { id: o.id, number: o.number, total: o.total, total_cents: 0, commercial: o.commercial, logistics: o.logistics, financial: o.financial, tracking_code: '', carrier: '', items: '' }
          : { id: null, number: '', total: '', total_cents: 0, commercial: '', logistics: '', financial: '', tracking_code: '', carrier: '', items: '' },
        payment: { status: st.contact.orderFinancial, received: '', to_receive: '', method: '' },
        crm: { deal_id: null, stage: '', pipeline: '', value: '' },
        ownerId: null, windowOpen: st.contact.windowOpen, lastInboundAt: st.transcript.filter((b) => b.from === 'contact').at(-1)?.at ?? null,
      };
    },
    orgSettings: async () => orgFlowSettingsInput.parse({}),
    async effect(_s, key, kind, run) { currentKey = key; fail(key); const r = await run(async () => undefined); st.effects.push(`${kind}:${key}`); return r; },
    async send(_s, key, m: OutMessage) {
      fail(key);
      if (m.kind === 'text') bubble('bot', m.text);
      else if (m.kind === 'media') bubble('bot', `[${m.media}] ${m.caption}`.trim());
      else if (m.kind === 'template') bubble('bot', `[modelo aprovado: ${m.name}] ${m.params.join(' · ')}`.trim());
      else if (m.kind === 'buttons') bubble('bot', m.text, m.buttons.map((b) => b.title));
      else bubble('bot', m.text, m.rows.map((r) => r.title));
    },
    suppressed: async () => false, suppress: async () => { bubble('system', 'Contato pediu opt-out (simulado).'); },
    sentToday: async () => 0,
    async transfer(_s, t) { fail(currentKey); bubble('system', `Transferido (simulado) para ${t.target === 'user' ? 'atendente' : t.target === 'department' ? 'setor' : 'equipe'}${t.note ? ` — ${t.note}` : ''}`); return 'sim-user'; },
    async note(_s, text) { bubble('system', `Anotação interna: ${text}`); },
    async tag(_s, tag, add) { const t = st.contact.tags; if (add && !t.includes(tag)) t.push(tag); if (!add) st.contact.tags = t.filter((x) => x !== tag); bubble('system', `${add ? 'Etiqueta adicionada' : 'Etiqueta removida'}: ${tag}`); },
    async closeConversation() { bubble('system', 'Atendimento encerrado (simulado).'); },
    async customerGet() { return { id: 'sim-customer', name: st.contact.name, email: '', tags: st.contact.tags, orders: st.contact.orderNumber ? 1 : 0 }; },
    async customerUpdate(_s, p) { if (p.name.trim()) st.contact.name = p.name.trim(); bubble('system', `Cadastro atualizado (simulado)${p.email ? `: ${p.email}` : ''}`); },
    async orderGet() { return order(); },
    async orderCreate(_s, key) { fail(key); bubble('system', 'Pedido criado (simulado — nenhum pedido real).'); return { id: 'sim-order-new', number: '#SIM' }; },
    async orderUpdate(_s, axis, to) { bubble('system', `Pedido: ${axis} → ${to} (simulado)`); },
    async crmStage() { bubble('system', 'Negócio movido no CRM (simulado).'); },
    async taskCreate(_s, key, t) { fail(key); bubble('system', `Tarefa criada (simulado): ${t.title}`); },
    async notifyUser(_s, _u, title) { bubble('system', `Aviso para a equipe (simulado): ${title}`); },
    async http(_s, key, r) { fail(key); bubble('system', `${r.method} ${r.url} (não enviado: simulador responde 200)`); return { status: 200, body: { simulado: true } }; },
    async conversationText() { return st.transcript.filter((b) => b.from !== 'system').map((b) => ({ who: b.from === 'contact' ? 'cliente' : 'empresa', text: b.text })); },
    agentGet: async (_s, id) => (lookups.agent ? lookups.agent(id) : null),
    knowledge: async (_s, ids) => (lookups.knowledge ? lookups.knowledge(ids) : []),
    async subflowStart() { bubble('system', 'Subfluxo: no simulador é considerado concluído.'); return 'sim-child'; },
    discardPending: async () => undefined,
    ai: simAi,
  };
  // a chave do bloco atual (para falhas forçadas em transferir etc.)
  const wrap = <K extends keyof FlowIo>(k: K) => {
    const orig = io[k] as unknown as (...a: unknown[]) => unknown;
    (io as unknown as Record<string, unknown>)[k] = (...a: unknown[]) => { if (typeof a[1] === 'string') currentKey = a[1]; return orig(...a); };
  };
  (['send', 'orderCreate', 'taskCreate', 'http'] as const).forEach(wrap);
  return io;
}

function full(graph: FlowGraph, settingsRaw: unknown, st: SimState): FlowSession {
  return { ...st.session, graph, settings: flowSettings.safeParse(settingsRaw ?? {}).data ?? defaultFlowSettings() } as FlowSession;
}
function strip(s: FlowSession): SimState['session'] { const rest: Partial<FlowSession> = { ...s }; delete rest.graph; delete rest.settings; return rest as SimState['session']; }

async function run(graph: FlowGraph, settings: unknown, st: SimState, inbound: Inbound | null, lookups: SimLookups): Promise<SimState> {
  const s = full(graph, settings, st);
  const io = simIo(st, lookups);
  await advance(s, io, inbound, {
    budgetMs: Number.MAX_SAFE_INTEGER,
    persist: async (cur, step) => {
      if (step) {
        st.steps.push({ nodeId: step.nodeId, nodeType: step.nodeType, status: step.status, port: step.port, input: step.input, output: step.output, error: step.error, at: st.clock, durationMs: step.durationMs });
        if (st.path.at(-1) !== step.nodeId) st.path.push(step.nodeId);
        if (st.steps.length > 400) st.steps.splice(0, st.steps.length - 400);
      }
      st.session = strip(cur);
    },
  });
  st.session = strip(s);
  // subfluxo: no simulador, considerado concluído na hora
  if (s.status === 'waiting_event' && s.wait?.kind === 'subflow') return run(graph, settings, st, { kind: 'subflow', ok: true, vars: {} }, lookups);
  if (!LIVE.has(s.status)) st.transcript.push({ from: 'system', text: `Execução ${STATUS_PT[s.status] ?? s.status}: ${s.detail ?? ''}`.trim(), at: st.clock });
  return st;
}
const STATUS_PT: Record<string, string> = { completed: 'concluída', transferred: 'transferida', cancelled: 'cancelada', failed: 'com falha' };

/** Começa a simulação pelo gatilho escolhido (ou o primeiro do fluxo). */
export async function simStart(graph: FlowGraph, settings: unknown, opts: { triggerId?: string; text?: string; contact?: Partial<SimContact>; now?: number; forceFail?: string[] }, lookups: SimLookups = {}): Promise<SimState> {
  const trig = graph.nodes.find((n) => n.id === opts.triggerId && isTrigger(n.type)) ?? graph.nodes.find((n) => isTrigger(n.type));
  if (!trig) throw new FlowError('permanent', 'O fluxo não tem gatilho.');
  const now = opts.now ?? Date.now();
  const contact = { ...defaultSimContact(), ...opts.contact };
  const text = (opts.text ?? '').slice(0, 1000);
  const st: SimState = {
    clock: now, contact, transcript: [], steps: [], path: [], forceFail: opts.forceFail ?? [], effects: [],
    session: {
      id: 'simulacao', org: 'simulacao', flowId: 'simulacao', flowName: 'Simulação', versionId: 'rascunho', version: 0, status: 'active', node: trig.id, wait: null,
      vars: {}, outputs: {}, counters: counters(), startedAt: now, attempts: 0, depth: 0, triggerKind: trig.type, detail: null, error: null,
      event: trig.type === 'trigger.message_received' || trig.type === 'trigger.conversation_new'
        ? { type: 'conversation.message_received', text, kind: 'text', replyId: null, at: new Date(now).toISOString(), new_conversation: trig.type === 'trigger.conversation_new' }
        : { type: trig.type.replace('trigger.', '') },
      conversationId: 'sim-conversation', customerId: 'sim-customer', orderId: contact.orderNumber ? 'sim-order' : null, waId: contact.phone, parentSessionId: null, parentNode: null,
    },
  };
  if (text) st.transcript.push({ from: 'contact', text, at: now });
  return run(graph, settings, st, null, lookups);
}

/** Uma ação na simulação: responder, disparar evento, avançar o relógio, retomar, editar variáveis, forçar falhas. */
export async function simAct(graph: FlowGraph, settings: unknown, st: SimState, action: SimAction, lookups: SimLookups = {}): Promise<SimState> {
  const s = st.session;
  switch (action.type) {
    case 'reply': {
      const text = action.text.slice(0, 1000);
      st.clock += 1000;
      st.transcript.push({ from: 'contact', text, at: st.clock });
      if (!LIVE.has(s.status)) return st;
      return run(graph, settings, st, { kind: 'reply', id: st.clock, text, replyId: action.replyId ?? null, msgKind: action.kind ?? 'text', at: st.clock }, lookups);
    }
    case 'event': {
      st.transcript.push({ from: 'system', text: `Evento simulado: ${action.event}`, at: st.clock });
      if (s.status !== 'waiting_event') return st;
      const want = s.wait?.event; const list = Array.isArray(want) ? want : [want];
      if (!list.includes(action.event)) { st.transcript.push({ from: 'system', text: 'Este evento não é o que o bloco espera.', at: st.clock }); return st; }
      return run(graph, settings, st, { kind: 'event', event: action.event, data: action.data ?? {} }, lookups);
    }
    case 'advance': {
      st.clock += Math.max(0, Math.min(action.ms, 31 * 86_400_000));
      if (!LIVE.has(s.status) || s.status === 'paused') return st;
      const wake = wakeAtOf(full(graph, settings, st));
      if (wake !== null && wake <= st.clock) return run(graph, settings, st, s.status === 'active' ? null : { kind: 'timeout' }, lookups);
      return st;
    }
    case 'resume': {
      if (s.status !== 'paused') return st;
      return run(graph, settings, st, { kind: 'resume' }, lookups);
    }
    case 'vars': {
      for (const [k, v] of Object.entries(action.vars)) if (/^[a-z][a-z0-9_]{0,39}$/.test(k)) s.vars[k] = String(v).slice(0, 1000);
      return st;
    }
    case 'force': st.forceFail = action.nodeIds.slice(0, 50); return st;
  }
}
