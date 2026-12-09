/**
 * Intérprete dos fluxos: anda pelo grafo da versão publicada, um bloco por vez, gravando estado e passo depois de cada bloco.
 * É o mesmo código no motor real (runtime.ts) e no simulador (simulator.ts); só o `io` muda.
 *
 * Regras gerais aplicadas aqui (e não em cada bloco):
 * - respostas: opt-out da organização, palavras de encerramento, tipos de mensagem aceitos e limite de respostas inválidas;
 * - prazo de cada espera, inatividade do fluxo e duração máxima;
 * - erro temporário = nova tentativa com espera crescente; erro permanente = porta "Erro" ou a política de falha (transferir/falhar);
 * - horário de silêncio da organização antes de mensagens que não são resposta a uma conversa ativa;
 * - limite de passos por rodada (ciclos sem espera param com erro claro).
 */
import {
  durationMs, FLOW_LIMITS, greetingFor, localParts, nodeDef, norm, quietUntil, readConfig, renderTemplate, targetOf, WEEKDAY_PT, type FlowContext, type FlowNode,
} from '@nutra/validation';
import { EXECUTORS, sendMsg } from './executors';
import { FlowError, LIVE, LockLost, NO_USAGE, type ExecResult, type FlowIo, type FlowSession, type Inbound, type StepRecord, type Usage, type WaitState } from './types';

export interface AdvanceOptions {
  /** Grava o estado e o passo (o motor real confere a trava; o simulador guarda em memória). */
  persist: (s: FlowSession, step: StepRecord | null, consumedInbound: boolean) => Promise<void>;
  budgetMs?: number;
  maxSteps?: number;
}

const RETRY_MS = [30_000, 120_000, 600_000, 1_800_000, 7_200_000];
const REPLY_WAITS = new Set(['msg.menu', 'msg.buttons', 'msg.list', 'msg.question', 'msg.capture', 'logic.wait_reply', 'end.csat', 'ai.agent']);
const errText = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 900);

export function maxEnd(s: FlowSession) { return s.startedAt + s.settings.maxDurationHours * 3_600_000; }

/** Contexto tipado da execução (variáveis `{{…}}`). */
export function buildContext(s: FlowSession, base: Awaited<ReturnType<FlowIo['context']>>, input: Inbound | null, now: number): FlowContext {
  const lp = localParts(now, s.settings.timezone);
  const ev = s.event as Record<string, unknown>;
  const fromEvent = ev.type === 'conversation.message_received'
    ? { text: String(ev.text ?? ''), kind: String(ev.kind ?? 'text'), reply_id: String(ev.replyId ?? ''), at: String(ev.at ?? '') } : null;
  const msg = input?.kind === 'reply'
    ? { text: input.text, kind: input.msgKind, reply_id: input.replyId ?? '', at: new Date(input.at).toISOString() }
    : (s.vars.__message as FlowContext['message'] | undefined) ?? fromEvent ?? { text: '', kind: '', reply_id: '', at: '' };
  const windowOpen = base.windowOpen || input?.kind === 'reply';
  return {
    contact: base.contact, conversation: { ...base.conversation, window_open: windowOpen }, channel: base.channel, user: base.user,
    message: msg, order: base.order, payment: base.payment, crm: base.crm, event: { ...ev, type: String(ev.type ?? s.triggerKind) },
    system: { now: new Date(now).toISOString(), date: `${String(lp.day).padStart(2, '0')}/${String(lp.month).padStart(2, '0')}/${lp.year}`, time: lp.time,
      weekday: WEEKDAY_PT[lp.weekday]!, hour: lp.hour, greeting: greetingFor(lp.hour) },
    flow: { id: s.flowId, name: s.flowName, version: s.version, session_id: s.id },
    vars: Object.fromEntries(Object.entries(s.vars).filter(([k]) => !k.startsWith('__'))), nodes: s.outputs,
    ...({ ownerId: base.ownerId } as object),
  } as FlowContext;
}

/**
 * Avança uma execução até ela esperar, terminar ou esgotar o tempo da rodada.
 * `inbound` é o que acordou a execução (resposta, evento, retomada) ou `{kind:'timeout'}` quando o prazo venceu.
 */
export async function advance(s: FlowSession, io: FlowIo, inbound: Inbound | null, opts: AdvanceOptions): Promise<FlowSession> {
  const started = io.now();
  const budget = opts.budgetMs ?? 40_000;
  const maxSteps = opts.maxSteps ?? FLOW_LIMITS.stepsPerRun;
  let input: Inbound | null = inbound;
  let pendingConsume = inbound !== null && inbound.kind !== 'timeout';
  const byId = new Map(s.graph.nodes.map((n) => [n.id, n] as const));
  const base = await io.context(s);
  let ctx = buildContext(s, base, input, io.now());
  if (input?.kind === 'reply') s.vars.__message = ctx.message;

  const save = async (step: StepRecord | null) => { await opts.persist(s, step, pendingConsume); pendingConsume = false; };
  const stepOf = (node: FlowNode | { id: string; type: string }, status: StepRecord['status'], extra: Partial<StepRecord> = {}): StepRecord =>
    ({ nodeId: node.id, nodeType: node.type, status, port: null, input: null, output: null, error: null, durationMs: 0, usage: NO_USAGE, ...extra });
  const finish = async (status: 'completed' | 'transferred' | 'cancelled' | 'failed', detail: string, step: StepRecord | null) => {
    s.status = status; s.detail = detail; s.wait = null; s.attempts = 0;
    if (status === 'failed') s.error = step?.error ?? detail;
    await save(step);
    return s;
  };
  /** Política de falha do fluxo: transferir para a equipe (se configurado e houver conversa) ou marcar como falha. */
  const failPolicy = async (reason: string, step: StepRecord | null) => {
    if (s.settings.failure.transfer && s.conversationId) {
      try {
        const who = await io.transfer(s, { target: s.settings.failure.departmentId ? 'department' : 'auto', departmentId: s.settings.failure.departmentId, userId: null,
          mode: s.settings.failure.mode, preferOwner: true, note: `O fluxo "${s.flowName}" não conseguiu continuar: ${reason}`.slice(0, 480) });
        if (who) { s.error = reason; return finish('transferred', `Falha (${reason.slice(0, 200)}): transferido para a equipe`, step); }
      } catch (e) { if (e instanceof LockLost) throw e; }
    }
    return finish('failed', reason, step);
  };
  const inactivityEnd = async (step: StepRecord | null) => {
    const text = renderTemplate(s.settings.messages.inactivity, ctx);
    if (text.trim() && s.conversationId) {
      try { await sendMsg({ s, io, ctx, node: { id: 'inatividade' } as FlowNode, c: {}, phase: 'enter', input: null, key: `inactivity:${s.counters.steps}`, render: (t) => renderTemplate(t, ctx) }, { kind: 'text', text }); }
      catch (e) { if (e instanceof LockLost) throw e; }
    }
    return finish('completed', 'Encerrada por inatividade do contato', step);
  };

  // ------------------------------------------------------------------ regras da execução
  s.wakeAt = undefined;
  if (!LIVE.has(s.status)) return s;
  if (io.now() >= maxEnd(s)) return finish('cancelled', `Passou da duração máxima (${s.settings.maxDurationHours} h)`, null);
  // venceu a inatividade do fluxo antes do prazo do próprio bloco: encerra por inatividade
  if (input?.kind === 'timeout' && s.wait && s.wait.deadline !== null && io.now() < s.wait.deadline && s.wait.inactivityAt !== null && io.now() >= s.wait.inactivityAt) {
    return inactivityEnd(stepOf({ id: s.wait.nodeId, type: 'inactivity' }, 'info'));
  }
  if (s.status === 'paused' && input?.kind !== 'resume') { if (pendingConsume) await save(null); return s; }

  if (input?.kind === 'reply') {
    const t = norm(input.text);
    const os = await io.orgSettings(s);
    if (t && os.optOutWords.some((w) => norm(w) === t)) {
      if (s.waId) await io.suppress(s, `Pediu: "${input.text.slice(0, 60)}"`);
      return finish('cancelled', 'O contato pediu para não receber mensagens automáticas', stepOf({ id: s.node ?? '-', type: 'opt_out' }, 'info', { input: { text: input.text } }));
    }
    if (t && s.settings.closeWords.some((w) => norm(w) === t)) {
      const text = renderTemplate(s.settings.messages.closing, ctx);
      if (text.trim()) {
        try { await sendMsg({ s, io, ctx, node: { id: 'encerrar' } as FlowNode, c: {}, phase: 'enter', input: null, key: `close:${s.counters.steps}`, render: (x) => renderTemplate(x, ctx) }, { kind: 'text', text }); }
        catch (e) { if (e instanceof LockLost) throw e; }
      }
      return finish('completed', 'O contato encerrou com uma palavra de saída', stepOf({ id: s.node ?? '-', type: 'close_word' }, 'info', { input: { text: input.text } }));
    }
    if (s.status !== 'waiting_reply') {
      // mensagem chegou enquanto o fluxo esperava tempo/evento ou estava ocupado: fica registrada, não é resposta
      await save(stepOf({ id: s.node ?? '-', type: 'reply_ignored' }, 'skipped', { input: { text: input.text.slice(0, 300) } }));
      if (s.status !== 'active') return s;
      input = null;
    } else if (!s.settings.acceptedKinds.includes(input.msgKind as never) && s.wait) {
      const node = byId.get(s.wait.nodeId);
      if (node) return handleInvalid(node, `tipo de mensagem não aceito (${input.msgKind})`);
    }
  }

  // ------------------------------------------------------------------ laço principal
  async function handleInvalid(node: FlowNode, text: string): Promise<FlowSession> {
    s.counters.invalid++;
    const step = stepOf(node, 'info', { port: 'invalid', input: { text: text.slice(0, 300) }, output: { invalidCount: s.counters.invalid } });
    const target = targetOf(s.graph, node.id, 'invalid');
    if (target) { s.node = target; s.wait = null; await save(step); return loop(); }
    if (s.counters.invalid >= s.settings.invalidLimit) {
      return failPolicy(`${s.counters.invalid} respostas inválidas seguidas`, { ...step, status: 'error', error: 'limite de respostas inválidas' });
    }
    const msg = renderTemplate(s.settings.messages.invalid, ctx);
    if (msg.trim()) {
      try { await sendMsg({ s, io, ctx, node, c: {}, phase: 'resume', input: null, key: `${node.id}:${s.counters.visits[node.id] ?? 0}`, render: (x) => renderTemplate(x, ctx) }, { kind: 'text', text: msg }, 0, `:inv${s.counters.invalid}`); }
      catch (e) { if (e instanceof LockLost) throw e; }
    }
    await save(step);       // continua esperando, com o mesmo prazo
    return s;
  }

  async function loop(): Promise<FlowSession> {
    for (let i = 0; i < maxSteps; i++) {
      const node = s.node ? byId.get(s.node) : undefined;
      if (!node) return finish('completed', 'Fim do fluxo', null);
      if (io.now() - started > budget) { s.status = 'active'; s.detail = 'continua na próxima rodada'; await save(null); return s; }
      if (s.counters.steps >= 2000) return failPolicy('a execução passou de 2000 passos', null);
      const def = nodeDef(node.type);
      const { config, ok, issues } = readConfig(node.type, node.config);
      if (s.wait?.kind === 'quiet' && s.wait.nodeId === node.id) s.wait = null;
      const phase: 'enter' | 'resume' = s.wait && s.wait.nodeId === node.id ? 'resume' : 'enter';
      const visit = phase === 'enter' ? (s.counters.visits[node.id] ?? 0) + 1 : (s.counters.visits[node.id] ?? 1);
      const key = `${node.id}:${visit}`;
      const now = io.now();

      // horário de silêncio: mensagens que não respondem a uma conversa ativa esperam o fim do silêncio
      if (phase === 'enter' && node.type.startsWith('msg.')) {
        const os = await io.orgSettings(s);
        const until = quietUntil(now, s.settings.timezone, os.quietStart, os.quietEnd);
        const talking = base.lastInboundAt !== null && now - base.lastInboundAt < 30 * 60_000 || input?.kind === 'reply';
        if (until && !talking) {
          s.status = 'waiting_time'; s.wait = { nodeId: node.id, kind: 'quiet', deadline: until, inactivityAt: null }; s.detail = 'Horário de silêncio da empresa';
          await save(stepOf(node, 'waiting', { output: { until: new Date(until).toISOString() } }));
          return s;
        }
      }
      if (phase === 'enter' && REPLY_WAITS.has(node.type)) await io.discardPending(s, 'reply');

      const t0 = io.now();
      let res: ExecResult;
      const stepInput = phase === 'resume' ? (input?.kind === 'reply' ? { text: input.text.slice(0, 500), replyId: input.replyId } : input ? { kind: input.kind } : null) : null;
      try {
        if (!ok) throw new FlowError('permanent', `Configuração inválida: ${issues[0]?.message ?? ''}`);
        res = await EXECUTORS[node.type]({ s, node, c: config as never, ctx, io, phase, input: phase === 'resume' ? input : null, key, render: (t: string) => renderTemplate(t, ctx) } as never);
      } catch (e) {
        if (e instanceof LockLost) throw e;
        const fe = e instanceof FlowError ? e : new FlowError('permanent', errText(e));
        const dt = io.now() - t0;
        if (fe.kind === 'transient' && s.attempts < RETRY_MS.length) {
          const wait = RETRY_MS[s.attempts]!;
          s.attempts++; s.status = 'active'; s.detail = `Erro temporário, nova tentativa (${s.attempts}/${RETRY_MS.length})`;
          s.wakeAt = io.now() + wait;
          await save(stepOf(node, 'retry', { error: fe.message, durationMs: dt, input: stepInput }));
          return s;
        }
        const msg = fe.kind === 'unknown' ? `Resultado desconhecido (não foi repetido): ${fe.message}` : fe.message;
        s.counters.visits[node.id] = visit; s.counters.steps++;
        const errTarget = targetOf(s.graph, node.id, 'error');
        const step = stepOf(node, 'error', { port: errTarget ? 'error' : null, error: msg, durationMs: dt, input: stepInput });
        s.attempts = 0; s.wait = null;
        if (errTarget) { s.outputs[node.id] = { error: msg }; s.node = errTarget; s.status = 'active'; input = null; await save(step); continue; }
        return failPolicy(msg, step);
      }
      const dt = io.now() - t0;
      s.counters.visits[node.id] = visit; s.counters.steps++; s.attempts = 0;
      const usage: Usage = ('usage' in res && res.usage) || NO_USAGE;

      if ('invalid' in res) { input = null; return handleInvalid(node, res.invalid); }

      if ('end' in res) {
        if (res.output) s.outputs[node.id] = res.output;
        return finish(res.end, res.detail, stepOf(node, res.end === 'failed' ? 'error' : 'ok', { output: res.output ?? null, durationMs: dt, usage, input: stepInput }));
      }
      if ('vars' in res && res.vars) { Object.assign(s.vars, res.vars); ctx = { ...ctx, vars: { ...ctx.vars, ...res.vars } }; }
      if ('output' in res && res.output) { s.outputs[node.id] = res.output; ctx = { ...ctx, nodes: { ...s.outputs } }; }

      if ('wait' in res) {
        const w = res.wait;
        const deadline = w.timeoutMs !== null ? io.now() + Math.min(w.timeoutMs, 30 * 86_400_000) : null;
        const inactivityAt = w.inactivity && s.settings.inactivity ? io.now() + durationMs(s.settings.inactivity) : null;
        const keepDeadline = phase === 'resume' && s.wait && w.kind === s.wait.kind && (node.type !== 'ai.agent');
        s.wait = { nodeId: node.id, kind: w.kind, deadline: keepDeadline ? s.wait!.deadline : deadline, inactivityAt: keepDeadline ? s.wait!.inactivityAt : inactivityAt,
          event: w.event, childId: w.childId, data: w.data } satisfies WaitState;
        s.status = w.status; s.detail = res.detail ?? (w.status === 'waiting_reply' ? 'Esperando a resposta do contato' : w.status === 'waiting_event' ? 'Esperando um evento' : w.status === 'waiting_time' ? 'Esperando o intervalo' : 'Pausado');
        await save(stepOf(node, 'waiting', { output: res.output ?? null, durationMs: dt, usage, input: stepInput }));
        return s;
      }

      // porta de saída
      const port = res.port;
      const target = targetOf(s.graph, node.id, port);
      const step = stepOf(node, 'ok', { port, output: res.output ?? null, durationMs: dt, usage, input: stepInput });
      s.wait = null; input = null;
      if (!target) {
        if (port === 'timeout' || port === 'inactivity') return inactivityEnd(step);
        if (port === 'unavailable') return failPolicyNoTransfer('Ninguém disponível para receber a transferência', step);
        if (port === 'error') return failPolicy(String((res.output as { error?: string } | undefined)?.error ?? 'erro'), step);
        if (def.terminal) return finish('completed', 'Fim do fluxo', step);
        return finish('completed', `Fim do fluxo (a saída "${port}" não leva a outro bloco)`, step);
      }
      s.node = target; s.status = 'active';
      await save(step);
    }
    return failPolicy(`passou de ${maxSteps} blocos seguidos sem esperar (verifique se há um ciclo sem espera)`, null);
  }

  async function failPolicyNoTransfer(reason: string, step: StepRecord) { return finish('failed', reason, { ...step, status: 'error', error: reason }); }

  // sem entrada e esperando: só continua se o prazo venceu (quem chama passa {kind:'timeout'})
  if (!input && s.status !== 'active') return s;
  return loop();
}

/** Próximo despertar de uma execução viva (prazo, inatividade ou duração máxima). */
export function wakeAtOf(s: FlowSession): number | null {
  if (!LIVE.has(s.status)) return null;
  if (s.status === 'active') return s.wakeAt ?? Date.now();
  if (s.status === 'paused') return null;
  const times = [s.wait?.deadline ?? null, s.wait?.inactivityAt ?? null, maxEnd(s)].filter((x): x is number => typeof x === 'number');
  return times.length ? Math.min(...times) : null;
}
