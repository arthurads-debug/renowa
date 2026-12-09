/**
 * Um executor por tipo de bloco (o mapa é completo: faltar um tipo é erro de compilação).
 * Executores não tocam em banco, WhatsApp, HTTP ou IA diretamente: tudo passa por `io`, que no simulador é de teste.
 */
import {
  coerce, durationMs, evalCondition, evalGroup, getPath, isOpen, localParts, norm, stringify, type Duration, type FlowNodeType,
} from '@nutra/validation';
import { FlowError, type ExecArgs, type ExecResult, type Executor, type Inbound, type OutMessage, type Usage } from './types';

type A = ExecArgs<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const reply = (i: Inbound | null) => (i && i.kind === 'reply' ? i : null);
const isTimeout = (i: Inbound | null) => i?.kind === 'timeout';
const dur = (d: Duration | null | undefined) => (d ? durationMs(d) : null);
const sum = (a: Usage | undefined, b: Usage | undefined): Usage => ({
  tokensIn: (a?.tokensIn ?? 0) + (b?.tokensIn ?? 0), tokensOut: (a?.tokensOut ?? 0) + (b?.tokensOut ?? 0), costMicros: (a?.costMicros ?? 0) + (b?.costMicros ?? 0),
});

const previewOf = (m: OutMessage): string => {
  switch (m.kind) {
    case 'text': return m.text;
    case 'media': return m.caption || `[${m.media}]`;
    case 'template': return `[modelo ${m.name}] ${m.params.join(' · ')}`.trim();
    case 'buttons': return `${m.text}\n${m.buttons.map((b) => `[${b.title}]`).join(' ')}`;
    case 'list': return `${m.text}\n${m.rows.map((r, i) => `${i + 1}. ${r.title}`).join('\n')}`;
  }
};

/** Envio com as regras de canal: conversa existente, opt-out, limite por execução e por dia, janela de 24 h. */
export async function sendMsg(a: A, m: OutMessage, typing = 0, suffix = ''): Promise<void> {
  const { s, io, ctx } = a;
  if (!s.conversationId) throw new FlowError('permanent', 'Este contato não tem conversa no WhatsApp: o cliente precisa ter falado com a empresa antes.');
  if (await io.suppressed(s)) throw new FlowError('permanent', 'O contato pediu para não receber mensagens automáticas (opt-out).');
  if (s.counters.messages >= s.settings.maxMessages) throw new FlowError('permanent', `Limite de ${s.settings.maxMessages} mensagens desta execução atingido.`);
  const os = await io.orgSettings(s);
  if ((await io.sentToday(s)) >= os.maxPerContactPerDay) throw new FlowError('permanent', `Limite diário de ${os.maxPerContactPerDay} mensagens automáticas para este contato.`);
  if (m.kind !== 'template' && !ctx.conversation.window_open) throw new FlowError('permanent', 'Fora da janela de 24 h do WhatsApp: só um modelo aprovado pode ser enviado agora.');
  if (m.kind === 'text' && !m.text.trim()) throw new FlowError('permanent', 'A mensagem ficou vazia depois de trocar as variáveis.');
  await io.send(s, `${a.key}${suffix}`, m, typing, previewOf(m));
  s.counters.messages++;
}

const waitReply = (timeoutMs: number | null, inactivity = true, data?: Record<string, unknown>): ExecResult =>
  ({ wait: { status: 'waiting_reply', kind: 'reply', timeoutMs, inactivity, data } });

/** Qual opção foi escolhida: botão tocado, número da opção, texto igual, ou o texto da opção dentro da frase (se só uma bater). */
export function pickOption<O extends { id: string; label: string }>(nodeId: string, options: O[], text: string, replyId: string | null): O | null {
  if (replyId) { const o = options.find((x) => `${nodeId}.${x.id}` === replyId); if (o) return o; }
  const t = norm(text);
  if (!t) return null;
  const exact = options.find((o) => norm(o.label) === t);
  if (exact) return exact;
  const num = t.match(/^(\d{1,2})(?:[).\s-].*)?$/);
  if (num) return options[Number(num[1]) - 1] ?? null;
  const inside = options.filter((o) => { const l = norm(o.label); return l.length >= 2 && ` ${t} `.includes(` ${l} `); });
  return inside.length === 1 ? inside[0]! : null;
}

const CPF_OK = (d: string) => {
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  const calc = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return calc(9) === Number(d[9]) && calc(10) === Number(d[10]);
};
/** Valida e normaliza a resposta de uma pergunta. null = inválida. */
export function validateAnswer(kind: string, raw: string): string | number | null {
  const t = raw.trim();
  if (!t) return null;
  switch (kind) {
    case 'number': { const n = Number(t.replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; }
    case 'email': return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t) ? t.toLowerCase() : null;
    case 'phone': { const d = t.replace(/\D/g, ''); return d.length >= 10 && d.length <= 13 ? d : null; }
    case 'cpf': { const d = t.replace(/\D/g, ''); return CPF_OK(d) ? d : null; }
    case 'date': {
      const m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/); if (!m) return null;
      const y = Number(m[3]!.length === 2 ? `20${m[3]}` : m[3]); const mo = Number(m[2]); const d = Number(m[1]);
      const dt = new Date(Date.UTC(y, mo - 1, d));
      return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? `${String(d).padStart(2, '0')}/${String(mo).padStart(2, '0')}/${y}` : null;
    }
    case 'yesno': { const n = norm(t); if (/^(sim|s|yes|claro|isso|ok|pode|quero)\b/.test(n)) return 'sim'; if (/^(nao|n|no|negativo)\b/.test(n)) return 'nao'; return null; }
    default: return t.slice(0, 2000);
  }
}

const trigger: Executor = async (a: A) => ({ port: 'next', output: { ...(a.s.event as Record<string, unknown>) } });

const choiceNode = (kind: 'menu' | 'buttons' | 'list'): Executor => async (a: A) => {
  const c = a.c; const r = reply(a.input);
  const items: { id: string; label: string; description?: string }[] = kind === 'menu' ? c.options : kind === 'buttons' ? c.buttons : c.rows;
  if (a.phase === 'enter') {
    const text = a.render(c.text);
    let m: OutMessage;
    if (kind === 'menu') {
      const listed = items.every((o, i) => text.includes(`${i + 1}`));
      m = { kind: 'text', text: listed ? text : `${text}\n\n${items.map((o, i) => `${i + 1}. ${a.render(o.label)}`).join('\n')}` };
    } else if (kind === 'buttons') m = { kind: 'buttons', text, buttons: items.map((o) => ({ id: `${a.node.id}.${o.id}`, title: a.render(o.label).slice(0, 20) })) };
    else m = { kind: 'list', text, button: c.button, rows: items.map((o) => ({ id: `${a.node.id}.${o.id}`, title: a.render(o.label).slice(0, 24), description: o.description ?? '' })) };
    await sendMsg(a, m, c.typing);
    return waitReply(dur(c.timeout));
  }
  if (isTimeout(a.input)) return { port: 'timeout' };
  if (!r) return waitReply(dur(c.timeout));
  const o = pickOption(a.node.id, items.map((x) => ({ ...x, label: a.render(x.label) })), r.text, r.replyId);
  if (!o) return { invalid: r.text };
  return { port: `opt:${o.id}`, output: { choice: o.label, text: r.text } };
};

const media = (k: 'image' | 'audio' | 'video' | 'document'): Executor => async (a: A) => {
  if (!a.c.mediaId) throw new FlowError('permanent', 'Arquivo não escolhido.');
  await sendMsg(a, { kind: 'media', media: k, mediaId: a.c.mediaId, caption: k === 'audio' ? '' : a.render(a.c.caption ?? '') }, a.c.typing);
  return { port: 'next' };
};

const condTrue = (a: A, conds: { left: string; op: string; right: string }[], comb: 'and' | 'or') => evalGroup(conds as never, comb, a.ctx);

function pickWeighted<T extends { weight: number }>(items: T[], r: number): T {
  const total = items.reduce((s, v) => s + Math.max(0, v.weight), 0);
  let x = r * total;
  for (const v of items) { x -= Math.max(0, v.weight); if (x < 0) return v; }
  return items[items.length - 1]!;
}

const ownerOf = (a: A): string | null => a.ctx.conversation.assignee_id ?? (a.ctx as unknown as { ownerId?: string | null }).ownerId ?? null;

/** Ferramentas que o agente de IA pode chamar (só as marcadas no cadastro dele). */
async function agentTool(a: A, name: string, input: Record<string, unknown>, flags: { human: boolean }, turn: number): Promise<string> {
  const { s, io } = a;
  switch (name) {
    case 'consultar_pedido': {
      const r = await io.orderGet(s, input.numero ? 'number' : 'latest', String(input.numero ?? ''));
      return r ? JSON.stringify({ numero: r.number, valor: r.total, situacao: r.commercial, entrega: r.logistics, financeiro: r.financial, itens: r.items }) : 'Nenhum pedido encontrado.';
    }
    case 'consultar_entrega': {
      const r = await io.orderGet(s, input.numero ? 'number' : 'latest', String(input.numero ?? ''));
      return r ? JSON.stringify({ numero: r.number, entrega: r.logistics, rastreio: r.tracking_code, transportadora: r.carrier }) : 'Nenhum pedido encontrado.';
    }
    case 'consultar_pagamento': {
      const r = await io.orderGet(s, input.numero ? 'number' : 'latest', String(input.numero ?? ''));
      return r ? JSON.stringify({ numero: r.number, financeiro: r.financial, recebido: r.received, falta: r.to_receive }) : 'Nenhum pedido encontrado.';
    }
    case 'criar_tarefa': {
      await io.taskCreate(s, `${a.key}:t${turn}`, { title: String(input.titulo ?? 'Pedido do cliente (IA)').slice(0, 160), description: String(input.descricao ?? '').slice(0, 1000), assigneeId: ownerOf(a), dueHours: 24, priority: 'normal' });
      return 'Tarefa criada para a equipe.';
    }
    case 'salvar_dado': {
      const k = String(input.nome ?? ''); if (!/^[a-z][a-z0-9_]{0,39}$/.test(k)) return 'Nome inválido (use letras minúsculas e _).';
      s.vars[k] = String(input.valor ?? '').slice(0, 1000); return 'Guardado.';
    }
    case 'transferir_humano': flags.human = true; return 'A conversa será passada para uma pessoa da equipe.';
    default: return 'Ferramenta não permitida.';
  }
}

async function summaryFor(a: A): Promise<{ text: string; usage: Usage }> {
  const lines = await a.io.conversationText(a.s);
  if (!lines.length) return { text: '', usage: { tokensIn: 0, tokensOut: 0, costMicros: 0 } };
  return a.io.ai.summarize({ lines });
}

export const EXECUTORS: Record<FlowNodeType, Executor> = {
  'trigger.message_received': trigger, 'trigger.conversation_new': trigger, 'trigger.conversation_closed': trigger, 'trigger.customer_new': trigger,
  'trigger.tag_added': trigger, 'trigger.crm_event': trigger, 'trigger.order_created': trigger, 'trigger.order_updated': trigger,
  'trigger.order_delivered': trigger, 'trigger.payment_confirmed': trigger, 'trigger.schedule': trigger, 'trigger.manual': trigger,
  'trigger.webhook': async (a: A) => ({ port: 'next', output: { body: (a.s.event as Record<string, unknown>).body ?? {} } }),

  'msg.text': async (a: A) => { await sendMsg(a, { kind: 'text', text: a.render(a.c.text) }, a.c.typing); return { port: 'next' }; },
  'msg.image': media('image'), 'msg.audio': media('audio'), 'msg.video': media('video'), 'msg.document': media('document'),
  'msg.template': async (a: A) => {
    if (!a.c.name) throw new FlowError('permanent', 'Escolha o modelo aprovado.');
    await sendMsg(a, { kind: 'template', name: a.c.name, lang: a.c.lang, params: (a.c.params as string[]).map((p) => a.render(p)) });
    return { port: 'next' };
  },
  'msg.menu': choiceNode('menu'), 'msg.buttons': choiceNode('buttons'), 'msg.list': choiceNode('list'),
  'msg.random': async (a: A) => {
    const v = (a.c.variants as string[]).filter((x) => x.trim());
    if (!v.length) throw new FlowError('permanent', 'Sem variações de mensagem.');
    const text = v[Math.floor(a.io.random() * v.length)] ?? v[0]!;
    await sendMsg(a, { kind: 'text', text: a.render(text) }, a.c.typing);
    return { port: 'next' };
  },
  'msg.question': async (a: A) => {
    if (a.phase === 'enter') { await sendMsg(a, { kind: 'text', text: a.render(a.c.text) }, a.c.typing); return waitReply(dur(a.c.timeout)); }
    if (isTimeout(a.input)) return { port: 'timeout' };
    const r = reply(a.input); if (!r) return waitReply(dur(a.c.timeout));
    const v = validateAnswer(a.c.validation, r.text);
    if (v === null) return { invalid: r.text };
    return { port: 'answered', output: { answer: v }, vars: a.c.saveAs ? { [a.c.saveAs]: v } : undefined };
  },
  'msg.capture': async (a: A) => {
    if (a.phase === 'enter') return waitReply(dur(a.c.timeout));
    if (isTimeout(a.input)) return { port: 'timeout' };
    const r = reply(a.input); if (!r) return waitReply(dur(a.c.timeout));
    return { port: 'answered', output: { answer: r.text }, vars: a.c.saveAs ? { [a.c.saveAs]: r.text } : undefined };
  },

  'logic.if': async (a: A) => ({ port: evalCondition(a.c.condition, a.ctx) ? 'true' : 'false' }),
  'logic.and_or': async (a: A) => ({ port: condTrue(a, a.c.conditions, a.c.combinator) ? 'true' : 'false' }),
  'logic.multi': async (a: A) => {
    for (const b of a.c.branches as { id: string; label: string; combinator: 'and' | 'or'; conditions: never[] }[]) {
      if (b.conditions.length && condTrue(a, b.conditions, b.combinator)) return { port: `opt:${b.id}`, output: { branch: b.label } };
    }
    return { port: 'else' };
  },
  'logic.switch': async (a: A) => {
    const v = norm(a.render(a.c.value));
    const hit = (a.c.cases as { id: string; value: string }[]).find((k) => norm(a.render(k.value)) === v);
    return hit ? { port: `opt:${hit.id}`, output: { value: v } } : { port: 'default', output: { value: v } };
  },
  'logic.wait': async (a: A) => {
    if (a.phase === 'resume') return { port: 'next' };
    const ms = durationMs(a.c.delay);
    if (ms <= 15_000) { await a.io.sleep(ms); return { port: 'next' }; }
    return { wait: { status: 'waiting_time', kind: 'time', timeoutMs: ms, inactivity: false } };
  },
  'logic.wait_reply': async (a: A) => {
    if (a.phase === 'enter') return waitReply(durationMs(a.c.timeout), false);
    if (isTimeout(a.input)) return { port: 'timeout' };
    const r = reply(a.input); if (!r) return waitReply(durationMs(a.c.timeout), false);
    return { port: 'replied', output: { text: r.text }, vars: a.c.saveAs ? { [a.c.saveAs]: r.text } : undefined };
  },
  'logic.wait_event': async (a: A) => {
    if (a.phase === 'enter') return { wait: { status: 'waiting_event', kind: 'event', timeoutMs: durationMs(a.c.timeout), inactivity: false, event: a.c.event } };
    if (isTimeout(a.input)) return { port: 'timeout' };
    if (a.input?.kind === 'event') return { port: 'event', output: a.input.data };
    return { wait: { status: 'waiting_event', kind: 'event', timeoutMs: durationMs(a.c.timeout), inactivity: false, event: a.c.event } };
  },
  'logic.set_var': async (a: A) => {
    const vars: Record<string, unknown> = {};
    for (const x of a.c.assignments as { name: string; value: string; type: 'text' | 'number' | 'boolean' }[]) {
      vars[x.name] = coerce(a.render(x.value), x.type);
      a.s.vars[x.name] = vars[x.name]; // as próximas atribuições já enxergam as anteriores
      (a.ctx.vars as Record<string, unknown>)[x.name] = vars[x.name];
    }
    return { port: 'next', output: vars, vars };
  },
  'logic.ab_test': async (a: A) => {
    const k = `ab:${a.node.id}`;
    const variants = a.c.variants as { id: string; label: string; weight: number }[];
    let chosen = variants.find((v) => v.id === a.s.counters[k]);
    if (!chosen) { chosen = pickWeighted(variants, a.io.random()); a.s.counters[k] = chosen.id; }
    return { port: `opt:${chosen.id}`, output: { variant: chosen.label } };
  },
  'logic.weekdays': async (a: A) => ({ port: (a.c.days as number[]).includes(localParts(a.io.now(), a.c.timezone).weekday) ? 'match' : 'else' }),
  'logic.business_hours': async (a: A) => ({ port: isOpen(a.io.now(), a.c.timezone, a.c.schedule, a.c.holidays) ? 'open' : 'closed' }),
  'logic.subflow': async (a: A) => {
    if (a.phase === 'enter') {
      if (!a.c.flowId) throw new FlowError('permanent', 'Subfluxo não escolhido.');
      if (a.s.depth >= 3) throw new FlowError('permanent', 'Subfluxos encadeados demais (máximo 3 níveis).');
      const childId = await a.io.subflowStart(a.s, a.node.id, a.c.flowId);
      return { wait: { status: 'waiting_event', kind: 'subflow', timeoutMs: null, inactivity: false, event: 'subflow', childId } };
    }
    if (a.input?.kind === 'subflow') return { port: a.input.ok ? 'done' : 'failed', output: { vars: a.input.vars } };
    return { wait: { status: 'waiting_event', kind: 'subflow', timeoutMs: null, inactivity: false, event: 'subflow', childId: a.s.wait?.childId } };
  },

  'svc.transfer': async (a: A) => {
    const who = await a.io.transfer(a.s, { target: a.c.target, departmentId: a.c.departmentId, userId: a.c.userId, mode: a.c.mode, preferOwner: a.c.preferOwner, note: a.render(a.c.note) });
    if (who === 'fila') return { end: 'transferred', detail: 'Na fila da equipe (sem responsável definido)', output: { queue: true } };
    return who ? { end: 'transferred', detail: 'Transferido para a equipe', output: { userId: who } } : { port: 'unavailable', detail: 'Ninguém disponível para receber' };
  },
  'svc.note': async (a: A) => { await a.io.note(a.s, a.render(a.c.text)); return { port: 'next' }; },
  'svc.tag_add': async (a: A) => { await a.io.tag(a.s, a.render(a.c.tag), true); return { port: 'next', output: { tag: a.c.tag } }; },
  'svc.tag_remove': async (a: A) => { await a.io.tag(a.s, a.render(a.c.tag), false); return { port: 'next', output: { tag: a.c.tag } }; },
  'svc.close': async (a: A) => {
    const msg = a.render(a.c.message);
    if (msg.trim()) await sendMsg(a, { kind: 'text', text: msg });
    await a.io.closeConversation(a.s);
    return { end: 'completed', detail: 'Atendimento finalizado pelo fluxo' };
  },

  'int.customer_get': async (a: A) => {
    const r = await a.io.customerGet(a.s);
    return r ? { port: 'found', output: r } : { port: 'not_found' };
  },
  'int.customer_update': async (a: A) => {
    await a.io.customerUpdate(a.s, { name: a.render(a.c.name), email: a.render(a.c.email), appendNote: a.render(a.c.appendNote) });
    return { port: 'next' };
  },
  'int.order_get': async (a: A) => {
    const r = await a.io.orderGet(a.s, a.c.which, a.render(a.c.number));
    if (!r) return { port: 'not_found' };
    if (!a.s.orderId && typeof r.id === 'string') a.s.orderId = r.id;
    return { port: 'found', output: r };
  },
  'int.order_create': async (a: A) => {
    if (!a.s.settings.allowOrderCreation) throw new FlowError('permanent', 'Criar pedido não está autorizado nas configurações deste fluxo.');
    const r = await a.io.orderCreate(a.s, a.key, a.c.items, a.c.confirm, a.render(a.c.note));
    a.s.orderId = r.id;
    return { port: 'created', output: r };
  },
  'int.order_update': async (a: A) => {
    if (!a.c.to) throw new FlowError('permanent', 'Escolha a nova situação.');
    await a.io.orderUpdate(a.s, a.c.axis, a.c.to, a.render(a.c.note));
    return { port: 'next', output: { axis: a.c.axis, to: a.c.to } };
  },
  'int.payment_get': async (a: A) => {
    if (!a.s.orderId) return { port: 'not_found' };
    const r = await a.io.orderGet(a.s, 'latest', '');
    return r ? { port: 'found', output: { status: r.financial, received: r.received, to_receive: r.to_receive, method: r.method } } : { port: 'not_found' };
  },
  'int.logistics_get': async (a: A) => {
    if (!a.s.orderId) return { port: 'not_found' };
    const r = await a.io.orderGet(a.s, 'latest', '');
    return r ? { port: 'found', output: { status: r.logistics, tracking_code: r.tracking_code, carrier: r.carrier } } : { port: 'not_found' };
  },
  'int.crm_stage': async (a: A) => {
    if (!a.c.stageId) throw new FlowError('permanent', 'Escolha a etapa do CRM.');
    await a.io.crmStage(a.s, a.c.stageId, a.render(a.c.title), a.c.create);
    return { port: 'next' };
  },
  'int.task_create': async (a: A) => {
    const assigneeId = a.c.assignee === 'user' ? a.c.userId : ownerOf(a);
    await a.io.taskCreate(a.s, a.key, { title: a.render(a.c.title), description: a.render(a.c.description), assigneeId, dueHours: a.c.dueHours, priority: a.c.priority });
    return { port: 'next' };
  },
  'int.notify_user': async (a: A) => {
    const who = a.c.target === 'user' ? a.c.userId : ownerOf(a);
    if (!who) throw new FlowError('permanent', 'Ninguém responsável por esta conversa para avisar.');
    await a.io.notifyUser(a.s, who, a.render(a.c.title), a.render(a.c.body));
    return { port: 'next' };
  },

  'ext.http': async (a: A) => {
    const c = a.c;
    const body = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.method) && c.body.trim() ? a.render(c.body) : null;
    try {
      const r = await a.io.http(a.s, a.key, { method: c.method, url: a.render(c.url).trim(), headers: (c.headers as { key: string; value: string }[]).map((h) => ({ key: h.key, value: a.render(h.value) })),
        body, credentialId: c.credentialId, timeoutMs: c.timeoutMs });
      if (r.status < 200 || r.status >= 300) throw new FlowError('permanent', `A API respondeu ${r.status}.`, `http_${r.status}`);
      return { port: 'success', output: { status: r.status, body: r.body }, vars: c.saveAs ? { [c.saveAs]: r.body } : undefined };
    } catch (e) {
      if (e instanceof FlowError && e.code === 'timeout') return { port: 'timeout', output: { error: e.message } };
      throw e;
    }
  },
  'ext.webhook_send': async (a: A) => {
    if (!a.c.credentialId) throw new FlowError('permanent', 'Integração sem credencial: escolha o segredo da assinatura.');
    const payload = a.render(a.c.payload);
    try { JSON.parse(payload); } catch { throw new FlowError('permanent', 'O JSON do webhook ficou inválido depois de trocar as variáveis.'); }
    try {
      const r = await a.io.http(a.s, a.key, { method: 'POST', url: a.render(a.c.url).trim(), headers: [], body: payload, credentialId: a.c.credentialId, timeoutMs: a.c.timeoutMs, sign: true });
      if (r.status < 200 || r.status >= 300) throw new FlowError('permanent', `O destino respondeu ${r.status}.`, `http_${r.status}`);
      return { port: 'success', output: { status: r.status } };
    } catch (e) {
      if (e instanceof FlowError && e.code === 'timeout') return { port: 'timeout', output: { error: e.message } };
      throw e;
    }
  },
  'ext.json_map': async (a: A) => {
    let src = getPath(a.ctx, a.c.source.replace(/^\{\{\s*|\s*\}\}$/g, ''));
    if (typeof src === 'string') { try { src = JSON.parse(src); } catch { /* texto simples */ } }
    const vars: Record<string, unknown> = {};
    for (const m of a.c.mappings as { path: string; saveAs: string }[]) {
      const v = m.path ? getPath(src, m.path) : src;
      vars[m.saveAs] = v === undefined ? '' : typeof v === 'object' ? v : v;
    }
    return { port: 'next', output: vars, vars };
  },

  'ai.agent': async (a: A) => {
    const c = a.c;
    const agent = c.agentId ? await a.io.agentGet(a.s, c.agentId) : null;
    if (!agent || !agent.enabled) throw new FlowError('permanent', 'Agente de IA inexistente ou desligado.');
    const inact = durationMs(c.inactivity);
    const data = (a.s.wait?.data ?? {}) as { history?: { role: 'user' | 'assistant'; text: string }[]; turns?: number };
    if (a.phase === 'enter') {
      const opening = a.render(c.opening);
      const first = (a.ctx.message.text && a.s.triggerKind === 'trigger.message_received' && a.s.counters.steps <= 2) ? a.ctx.message.text : '';
      const history = opening ? [{ role: 'assistant' as const, text: opening }] : [];
      if (opening) await sendMsg(a, { kind: 'text', text: opening });
      if (!first) return { wait: { status: 'waiting_reply', kind: 'reply', timeoutMs: inact, inactivity: false, data: { history, turns: 0 } } };
      // a própria mensagem que iniciou o fluxo é a primeira pergunta para o agente
      return agentTurn(a, agent, history, 0, first, inact);
    }
    if (isTimeout(a.input)) return { port: 'inactivity' };
    const r = reply(a.input);
    if (!r) return { wait: { status: 'waiting_reply', kind: 'reply', timeoutMs: inact, inactivity: false, data } };
    if (agent.handoffKeywords.some((k) => ` ${norm(r.text)} `.includes(` ${norm(k)} `))) return { port: 'human', output: { reason: 'palavra de transbordo' } };
    return agentTurn(a, agent, data.history ?? [], data.turns ?? 0, r.text, inact);
  },
  'ai.classify': async (a: A) => {
    const cats = a.c.categories as { id: string; label: string; description: string }[];
    const r = await a.io.ai.classify({ text: a.render(a.c.input).slice(0, 4000), categories: cats });
    const hit = cats.find((k) => k.id === r.id);
    return hit ? { port: `opt:${hit.id}`, output: { category: hit.label }, usage: r.usage } : { port: 'other', output: { category: '' }, usage: r.usage };
  },
  'ai.summarize': async (a: A) => {
    const r = await summaryFor(a);
    if (a.c.addNote && r.text) await a.io.note(a.s, `Resumo (IA): ${r.text}`);
    return { port: 'next', output: { summary: r.text }, vars: a.c.saveAs ? { [a.c.saveAs]: r.text } : undefined, usage: r.usage };
  },
  'ai.extract': async (a: A) => {
    const fields = a.c.fields as { name: string; type: string; description: string }[];
    const r = await a.io.ai.extract({ text: a.render(a.c.input).slice(0, 8000), fields });
    const vars: Record<string, unknown> = {};
    for (const f of fields) {
      const v = r.values[f.name];
      vars[f.name] = v === null || v === undefined ? '' : f.type === 'number' || f.type === 'boolean' ? coerce(stringify(v), f.type as 'number' | 'boolean') : stringify(v);
    }
    return { port: 'next', output: vars, vars, usage: r.usage };
  },
  'ai.knowledge': async (a: A) => {
    const agent = a.c.agentId ? await a.io.agentGet(a.s, a.c.agentId) : null;
    if (!agent || !agent.enabled) throw new FlowError('permanent', 'Agente de IA inexistente ou desligado.');
    const docs = await a.io.knowledge(a.s, agent.knowledgeIds);
    if (!docs.length) return { port: 'unknown', detail: 'O agente não tem base de conhecimento.' };
    const r = await a.io.ai.knowledge({ agent, knowledge: docs, question: a.render(a.c.question).slice(0, 4000) });
    if (!r.answer) return { port: 'unknown', usage: r.usage };
    if (a.c.send) await sendMsg(a, { kind: 'text', text: r.answer });
    return { port: 'answered', output: { answer: r.answer }, vars: a.c.saveAs ? { [a.c.saveAs]: r.answer } : undefined, usage: r.usage };
  },
  'ai.handoff': async (a: A) => {
    let summary = ''; let usage: Usage | undefined;
    try { const r = await summaryFor(a); summary = r.text; usage = r.usage; } catch { summary = ''; }
    const who = await a.io.transfer(a.s, { target: a.c.departmentId ? 'department' : 'auto', departmentId: a.c.departmentId, userId: null, mode: a.c.mode, preferOwner: true,
      note: summary ? `Resumo da IA: ${summary}` : 'Encaminhado pela IA.' });
    return who ? { end: 'transferred', detail: 'Encaminhado para a equipe com resumo', output: { userId: who, summary }, usage } : { port: 'unavailable', usage };
  },

  'end.csat': async (a: A) => {
    const rows = [['5', '⭐⭐⭐⭐⭐ Excelente'], ['4', '⭐⭐⭐⭐ Bom'], ['3', '⭐⭐⭐ Regular'], ['2', '⭐⭐ Ruim'], ['1', '⭐ Péssimo']];
    if (a.phase === 'enter') {
      await sendMsg(a, { kind: 'list', text: a.render(a.c.text), button: 'Avaliar', rows: rows.map(([id, title]) => ({ id: `${a.node.id}.${id}`, title: title!, description: '' })) });
      return waitReply(durationMs(a.c.timeout), false);
    }
    if (isTimeout(a.input)) return { port: 'timeout' };
    const r = reply(a.input); if (!r) return waitReply(durationMs(a.c.timeout), false);
    const fromId = r.replyId?.startsWith(`${a.node.id}.`) ? Number(r.replyId.slice(a.node.id.length + 1)) : NaN;
    const digit = r.text.trim().match(/^([1-5])\b/) ?? r.text.match(/\b([1-5])\b/);
    const stars = (r.text.match(/⭐/g) ?? []).length;
    const score = Number.isFinite(fromId) && fromId >= 1 && fromId <= 5 ? fromId : digit ? Number(digit[1]) : stars >= 1 && stars <= 5 ? stars : null;
    if (!score) return { invalid: r.text };
    const thanks = a.render(a.c.thanks);
    if (thanks.trim()) await sendMsg(a, { kind: 'text', text: thanks }, 0, ':thanks');
    return { port: 'answered', output: { score }, vars: { csat: score } };
  },
  'end.finish': async (a: A) => {
    const msg = a.render(a.c.message);
    if (msg.trim()) await sendMsg(a, { kind: 'text', text: msg });
    return { end: 'completed', detail: 'Fluxo concluído' };
  },
  'end.pause': async (a: A) => {
    if (a.phase === 'resume' && a.input?.kind === 'resume') return { port: 'next' };
    return { wait: { status: 'paused', kind: 'pause', timeoutMs: null, inactivity: false }, detail: a.c.reason || 'Pausado pelo fluxo' };
  },
  'end.cancel': async (a: A) => ({ end: 'cancelled', detail: a.c.reason || 'Cancelado pelo fluxo' }),
};

async function agentTurn(a: A, agent: NonNullable<Awaited<ReturnType<A['io']['agentGet']>>>, history: { role: 'user' | 'assistant'; text: string }[], turns: number, text: string, inact: number): Promise<ExecResult> {
  const flags = { human: false };
  const h = [...history, { role: 'user' as const, text: text.slice(0, 4000) }].slice(-24);
  let usage: Usage | undefined;
  try {
    const docs = agent.knowledgeIds.length ? await a.io.knowledge(a.s, agent.knowledgeIds) : [];
    const ctxLines = [`Cliente: ${a.ctx.contact.name || 'sem nome'}`, a.ctx.order.number ? `Pedido atual: ${a.ctx.order.number} (${a.ctx.order.logistics})` : '', `Agora: ${a.ctx.system.date} ${a.ctx.system.time}`].filter(Boolean).join('\n');
    const r = await a.io.ai.agent({ agent, knowledge: docs, history: h, context: ctxLines,
      runTool: (name, input) => (agent.tools.includes(name) ? agentTool(a, name, input, flags, turns) : Promise.resolve('Ferramenta não permitida para este agente.')) });
    usage = sum(usage, r.usage);
    if (r.reply.trim()) await sendMsg(a, { kind: 'text', text: r.reply }, 0, `:r${turns}`);
    const next = [...h, { role: 'assistant' as const, text: r.reply }].slice(-24);
    const n = turns + 1;
    if (flags.human || r.outcome === 'human') return { port: 'human', output: { turns: n }, usage };
    if (r.outcome === 'resolved') return { port: 'resolved', output: { turns: n }, usage };
    if (n >= a.c.maxTurns) return { port: 'limit', output: { turns: n }, usage };
    return { wait: { status: 'waiting_reply', kind: 'reply', timeoutMs: inact, inactivity: false, data: { history: next, turns: n } }, usage };
  } catch (e) {
    if (agent.onError === 'transfer' && !(e instanceof FlowError && e.kind === 'transient')) {
      const who = await a.io.transfer(a.s, { target: 'auto', departmentId: null, userId: null, mode: 'least_load', preferOwner: true, note: `O agente de IA falhou: ${(e as Error).message}`.slice(0, 480) }).catch(() => null);
      if (who) return { end: 'transferred', detail: `Agente de IA falhou (${(e as Error).message.slice(0, 200)}): transferido para a equipe`, output: { error: (e as Error).message.slice(0, 500) }, usage };
    }
    throw e;
  }
}
