import type { FlowContext, FlowGraph, FlowNode, FlowSettings, OrgFlowSettings } from '@nutra/validation';

export type SessionStatus = 'active' | 'waiting_reply' | 'waiting_event' | 'waiting_time' | 'paused' | 'transferred' | 'completed' | 'cancelled' | 'failed';
export const LIVE = new Set<SessionStatus>(['active', 'waiting_reply', 'waiting_event', 'waiting_time', 'paused']);

export interface Counters { steps: number; messages: number; invalid: number; visits: Record<string, number>; aiTurns: Record<string, number>; [k: string]: unknown }
export interface WaitState {
  nodeId: string; kind: 'reply' | 'event' | 'time' | 'pause' | 'subflow' | 'quiet';
  deadline: number | null; inactivityAt: number | null; event?: string | string[]; childId?: string; data?: Record<string, unknown>;
}

/** Estado de uma execução (igual no motor real e no simulador). */
export interface FlowSession {
  id: string; org: string; flowId: string; flowName: string; versionId: string; version: number; graph: FlowGraph; settings: FlowSettings;
  status: SessionStatus; node: string | null; wait: WaitState | null; vars: Record<string, unknown>; outputs: Record<string, unknown>; counters: Counters;
  event: Record<string, unknown>; startedAt: number; attempts: number; depth: number; triggerKind: string; detail: string | null; error: string | null;
  conversationId: string | null; customerId: string | null; orderId: string | null; waId: string | null; parentSessionId: string | null; parentNode: string | null;
  /** só para execuções ativas: quando continuar (nova tentativa). */ wakeAt?: number | null;
}

/** O que acorda uma execução que espera. */
export type Inbound =
  | { kind: 'reply'; id: number | string; text: string; replyId: string | null; msgKind: string; at: number }
  | { kind: 'event'; event: string; data: Record<string, unknown> }
  | { kind: 'subflow'; ok: boolean; vars: Record<string, unknown> }
  | { kind: 'resume' }
  | { kind: 'timeout' };

export type OutMessage =
  | { kind: 'text'; text: string }
  | { kind: 'media'; media: 'image' | 'audio' | 'video' | 'document'; mediaId: string; caption: string }
  | { kind: 'template'; name: string; lang: string; params: string[] }
  | { kind: 'buttons'; text: string; buttons: { id: string; title: string }[] }
  | { kind: 'list'; text: string; button: string; rows: { id: string; title: string; description: string }[] };

export interface Usage { tokensIn: number; tokensOut: number; costMicros: number }
export const NO_USAGE: Usage = { tokensIn: 0, tokensOut: 0, costMicros: 0 };

/** Erro de um passo: temporário (tenta de novo com espera crescente), permanente (porta de erro) ou resultado desconhecido (não repete). */
export class FlowError extends Error {
  constructor(public readonly kind: 'permanent' | 'transient' | 'unknown', message: string, public readonly code?: string) { super(message); }
}
/** A execução deixou de ser desta instância (pessoa assumiu, cancelaram ou outra instância pegou). */
export class LockLost extends Error { constructor() { super('execução assumida por outra instância ou pela equipe'); } }

export interface AgentDef { id: string; name: string; model: string; instructions: string; knowledgeIds: string[]; tools: string[]; maxTokens: number; timeoutSeconds: number; onError: 'transfer' | 'error_port'; handoffKeywords: string[]; enabled: boolean }
export interface AiTurn { role: 'user' | 'assistant'; text: string }
export interface FlowAi {
  /** Uma resposta do agente; `runTool` executa só as ferramentas permitidas no cadastro do agente. */
  agent(a: { agent: AgentDef; knowledge: { title: string; content: string }[]; history: AiTurn[]; context: string; runTool: (name: string, input: Record<string, unknown>) => Promise<string> }):
    Promise<{ reply: string; outcome: 'continue' | 'resolved' | 'human'; usage: Usage }>;
  classify(a: { text: string; categories: { id: string; label: string; description: string }[] }): Promise<{ id: string | null; usage: Usage }>;
  summarize(a: { lines: { who: string; text: string }[] }): Promise<{ text: string; usage: Usage }>;
  extract(a: { text: string; fields: { name: string; type: string; description: string }[] }): Promise<{ values: Record<string, unknown>; usage: Usage }>;
  knowledge(a: { agent: AgentDef; knowledge: { title: string; content: string }[]; question: string }): Promise<{ answer: string | null; usage: Usage }>;
}

export interface TransferSpec { target: 'auto' | 'department' | 'user'; departmentId: string | null; userId: string | null; mode: string; preferOwner: boolean; note: string }
export interface HttpRequestSpec { method: string; url: string; headers: { key: string; value: string }[]; body: string | null; credentialId: string | null; timeoutMs: number; sign?: boolean }

/** Tudo o que um bloco pode fazer fora da memória. O motor real usa banco/WhatsApp/HTTP/IA; o simulador usa versões de teste. */
export interface FlowIo {
  readonly simulated: boolean;
  now(): number;
  random(): number;
  sleep(ms: number): Promise<void>;
  context(s: FlowSession): Promise<Omit<FlowContext, 'vars' | 'nodes' | 'flow' | 'event' | 'system' | 'message'> & { ownerId: string | null; windowOpen: boolean; lastInboundAt: number | null }>;
  orgSettings(s: FlowSession): Promise<OrgFlowSettings>;
  /** Efeito externo registrado no livro-razão: nunca roda duas vezes sem conferir o resultado anterior. */
  effect<T>(s: FlowSession, key: string, kind: string, run: (setRef: (ref: string) => Promise<void>) => Promise<T>, verify?: (ref: string) => Promise<'done' | 'failed' | 'unknown'>): Promise<T>;
  send(s: FlowSession, key: string, m: OutMessage, typing: number, preview: string): Promise<void>;
  suppressed(s: FlowSession): Promise<boolean>;
  suppress(s: FlowSession, reason: string): Promise<void>;
  sentToday(s: FlowSession): Promise<number>;
  transfer(s: FlowSession, t: TransferSpec): Promise<string | null>;
  note(s: FlowSession, text: string): Promise<void>;
  tag(s: FlowSession, tag: string, add: boolean): Promise<void>;
  closeConversation(s: FlowSession): Promise<void>;
  customerGet(s: FlowSession): Promise<Record<string, unknown> | null>;
  customerUpdate(s: FlowSession, patch: { name: string; email: string; appendNote: string }): Promise<void>;
  orderGet(s: FlowSession, which: 'latest' | 'number', number: string): Promise<Record<string, unknown> | null>;
  orderCreate(s: FlowSession, key: string, items: { productId: string | null; kitId: string | null; quantity: number }[], confirm: boolean, note: string): Promise<{ id: string; number: string }>;
  orderUpdate(s: FlowSession, axis: 'commercial' | 'logistics', to: string, note: string): Promise<void>;
  crmStage(s: FlowSession, stageId: string, title: string, create: boolean): Promise<void>;
  taskCreate(s: FlowSession, key: string, t: { title: string; description: string; assigneeId: string | null; dueHours: number; priority: 'low' | 'normal' | 'high' }): Promise<void>;
  notifyUser(s: FlowSession, userId: string, title: string, body: string): Promise<void>;
  http(s: FlowSession, key: string, r: HttpRequestSpec): Promise<{ status: number; body: unknown }>;
  conversationText(s: FlowSession): Promise<{ who: string; text: string }[]>;
  agentGet(s: FlowSession, id: string): Promise<AgentDef | null>;
  knowledge(s: FlowSession, ids: string[]): Promise<{ title: string; content: string }[]>;
  subflowStart(s: FlowSession, node: string, flowId: string): Promise<string>;
  discardPending(s: FlowSession, kind: 'reply' | 'event'): Promise<void>;
  ai: FlowAi;
}

export interface StepRecord {
  nodeId: string; nodeType: string; status: 'ok' | 'waiting' | 'error' | 'retry' | 'skipped' | 'info'; port: string | null;
  input: unknown; output: unknown; error: string | null; durationMs: number; usage: Usage;
}

/** Contexto que cada executor recebe. */
export interface ExecArgs<C = Record<string, unknown>> {
  s: FlowSession; node: FlowNode; c: C; ctx: FlowContext; io: FlowIo; phase: 'enter' | 'resume'; input: Inbound | null; key: string;
  render: (t: string) => string;
}
export type WaitSpec = { status: 'waiting_reply' | 'waiting_event' | 'waiting_time' | 'paused'; kind: WaitState['kind']; timeoutMs: number | null; inactivity: boolean; event?: string | string[]; childId?: string; data?: Record<string, unknown> };
export type ExecResult =
  | { port: string; output?: Record<string, unknown>; vars?: Record<string, unknown>; usage?: Usage; detail?: string }
  | { wait: WaitSpec; output?: Record<string, unknown>; vars?: Record<string, unknown>; usage?: Usage; detail?: string }
  | { end: 'completed' | 'transferred' | 'cancelled' | 'failed'; detail: string; output?: Record<string, unknown>; usage?: Usage }
  | { invalid: string; usage?: Usage };
export type Executor = (a: ExecArgs<never>) => Promise<ExecResult>;

export type { FlowContext, FlowGraph, FlowNode, FlowSettings };
