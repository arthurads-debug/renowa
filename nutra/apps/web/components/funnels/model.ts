import { FUNNEL_LIMITS, funnelFlow, nodeTargets, type FunnelFlow, type FunnelNode, type FunnelNodeType } from '@nutra/validation';

export type Flow = FunnelFlow;
export type Node = FunnelNode;
export type NodeType = FunnelNodeType;
export type Question = Extract<Node, { type: 'question' }>;
export type Reply = Extract<Node, { type: 'reply' }>;
export interface MediaItem { id: string; kind: 'image' | 'audio' | 'video' | 'document'; fileName: string; voice: boolean; sizeBytes: number }

/** Onde um passo se liga: início, "próximo" (ou "respondeu"), botão, caminho por palavra, outra resposta ou sem resposta. */
export type Ref =
  | { kind: 'start' }
  | { kind: 'next'; node: string }
  | { kind: 'option'; node: string; option: string }
  | { kind: 'route'; node: string; route: string }
  | { kind: 'other'; node: string }
  | { kind: 'timeout'; node: string };

export const STEP: Record<NodeType, { label: string; hint: string }> = {
  text: { label: 'Mensagem', hint: 'Texto com "digitando…" antes' },
  media: { label: 'Áudio, foto ou vídeo', hint: 'Arquivo que você sobe uma vez' },
  wait: { label: 'Esperar', hint: 'Pausa antes do próximo passo' },
  question: { label: 'Pergunta com botões', hint: 'Cada resposta segue um caminho' },
  reply: { label: 'Aguardar resposta', hint: 'Espera o cliente escrever e segue' },
  handoff: { label: 'Passar para a atendente', hint: 'O robô para e avisa a equipe' },
  end: { label: 'Encerrar', hint: 'Termina o funil sem avisar ninguém' },
};
export const TYPES: NodeType[] = ['text', 'media', 'reply', 'question', 'wait', 'handoff', 'end'];
export const UNIT_LABEL = { s: 'segundos', m: 'minutos', h: 'horas', d: 'dias' } as const;

export const uid = () => Math.random().toString(36).slice(2, 10).replace(/[^a-z0-9]/g, 'x').padEnd(8, '0');
export const isTerminal = (t: NodeType) => t === 'handoff' || t === 'end';

export function blank(type: NodeType, keepNext: string | null = null): Node {
  const base = { id: uid(), x: 0, y: 0 };
  switch (type) {
    case 'text': return { ...base, type, text: '', typing: 3, next: keepNext };
    case 'media': return { ...base, type, mediaId: '', caption: '', typing: 3, next: keepNext } as Node;
    case 'wait': return { ...base, type, amount: 5, unit: 'm', next: keepNext };
    case 'question': return {
      ...base, type, text: '', typing: 2, listButton: 'Ver opções', otherNext: null, timeout: null, timeoutNext: null,
      options: [{ id: uid(), label: 'Sim', next: keepNext }, { id: uid(), label: 'Não', next: null }],
    };
    case 'reply': return { ...base, type, routes: [], next: keepNext, timeout: null, timeoutNext: null };
    case 'handoff': return { ...base, type, note: '' };
    case 'end': return { ...base, type };
  }
}

export function getRef(flow: Flow, r: Ref): string | null {
  if (r.kind === 'start') return flow.start;
  const n = flow.nodes.find((x) => x.id === r.node);
  if (!n) return null;
  if (r.kind === 'next') return 'next' in n ? n.next : null;
  if (r.kind === 'timeout') return n.type === 'question' || n.type === 'reply' ? n.timeoutNext : null;
  if (r.kind === 'route') return n.type === 'reply' ? n.routes.find((o) => o.id === r.route)?.next ?? null : null;
  if (n.type !== 'question') return null;
  if (r.kind === 'option') return n.options.find((o) => o.id === r.option)?.next ?? null;
  return n.otherNext;
}

export function setRef(flow: Flow, r: Ref, target: string | null): Flow {
  if (r.kind === 'start') return { ...flow, start: target };
  return {
    ...flow,
    nodes: flow.nodes.map((n) => {
      if (n.id !== r.node) return n;
      if (r.kind === 'next') return 'next' in n ? { ...n, next: target } : n;
      if (r.kind === 'timeout') return n.type === 'question' || n.type === 'reply' ? { ...n, timeoutNext: target } : n;
      if (r.kind === 'route') return n.type === 'reply' ? { ...n, routes: n.routes.map((o) => (o.id === r.route ? { ...o, next: target } : o)) } : n;
      if (n.type !== 'question') return n;
      if (r.kind === 'option') return { ...n, options: n.options.map((o) => (o.id === r.option ? { ...o, next: target } : o)) };
      return { ...n, otherNext: target };
    }),
  };
}

/** Coloca um passo novo nesse ponto; o que vinha depois continua depois dele. */
export function insertAt(flow: Flow, r: Ref, type: NodeType, at?: { x: number; y: number }): { flow: Flow; id: string } {
  const after = getRef(flow, r);
  const n = blank(type, isTerminal(type) ? null : after);
  if (at) { n.x = at.x; n.y = at.y; }
  const f = setRef({ ...flow, nodes: [...flow.nodes, n] }, r, n.id);
  return { flow: f.start ? f : { ...f, start: n.id }, id: n.id };
}

/** Apaga o passo; quem apontava para ele passa a apontar para o que vinha depois (se houver um só caminho). */
export function removeNode(flow: Flow, id: string): Flow {
  const n = flow.nodes.find((x) => x.id === id);
  if (!n) return flow;
  const cont = 'next' in n ? n.next : null;
  const swap = (t: string | null) => (t === id ? cont : t);
  return {
    start: swap(flow.start),
    nodes: flow.nodes.filter((x) => x.id !== id).map((x) => {
      if (x.type === 'question') return { ...x, options: x.options.map((o) => ({ ...o, next: swap(o.next) })), otherNext: swap(x.otherNext), timeoutNext: swap(x.timeoutNext) };
      if (x.type === 'reply') return { ...x, routes: x.routes.map((o) => ({ ...o, next: swap(o.next) })), next: swap(x.next), timeoutNext: swap(x.timeoutNext) };
      if ('next' in x) return { ...x, next: swap(x.next) };
      return x;
    }),
  };
}

export const updateNode = (flow: Flow, id: string, patch: Partial<Node>): Flow =>
  ({ ...flow, nodes: flow.nodes.map((n) => (n.id === id ? ({ ...n, ...patch } as Node) : n)) });

const fmtDelay = (a: number, u: keyof typeof UNIT_LABEL) => `${a} ${a === 1 ? UNIT_LABEL[u].replace(/s$/, '') : UNIT_LABEL[u]}`;
export function summary(n: Node, media: MediaItem[]): string {
  switch (n.type) {
    case 'text': return n.text || 'Escreva a mensagem';
    case 'media': { const m = media.find((x) => x.id === n.mediaId); return m ? `${m.voice ? 'Áudio de voz' : m.kind === 'audio' ? 'Áudio' : m.kind === 'image' ? 'Imagem' : m.kind === 'video' ? 'Vídeo' : 'PDF'} · ${m.fileName}` : 'Escolha o arquivo'; }
    case 'wait': return `Espera ${fmtDelay(n.amount, n.unit)}`;
    case 'question': return n.text || 'Escreva a pergunta';
    case 'reply': return n.timeout ? `Espera o cliente escrever (até ${fmtDelay(n.timeout.amount, n.timeout.unit)})` : 'Espera o cliente escrever';
    case 'handoff': return n.note || 'O robô para e a atendente assume';
    case 'end': return 'Fim do funil';
  }
}
export const delayText = fmtDelay;

/** Saídas de um passo no quadro: cada uma vira um ponto de onde se puxa a seta. */
export interface Port { ref: Ref; label: string | null; tone: 'next' | 'option' | 'other' | 'timeout'; target: string | null }
export function ports(n: Node): Port[] {
  const t = (ref: Ref, label: string | null, tone: Port['tone'], target: string | null): Port => ({ ref, label, tone, target });
  switch (n.type) {
    case 'text': case 'media': case 'wait': return [t({ kind: 'next', node: n.id }, null, 'next', n.next)];
    case 'question': return [
      ...n.options.map((o, i) => t({ kind: 'option', node: n.id, option: o.id }, o.label || `Opção ${i + 1}`, 'option', o.next)),
      ...(n.otherNext !== null ? [t({ kind: 'other', node: n.id }, 'Outra resposta', 'other', n.otherNext)] : []),
      ...(n.timeout ? [t({ kind: 'timeout', node: n.id }, `Sem resposta em ${fmtDelay(n.timeout.amount, n.timeout.unit)}`, 'timeout', n.timeoutNext)] : []),
    ];
    case 'reply': return [
      ...n.routes.map((o) => t({ kind: 'route', node: n.id, route: o.id }, o.keywords.length ? `Contém “${o.keywords.slice(0, 3).join('”, “')}”${o.keywords.length > 3 ? '…' : ''}` : 'Escreva as palavras', 'option', o.next)),
      t({ kind: 'next', node: n.id }, n.routes.length ? 'Qualquer outra resposta' : 'Respondeu', 'next', n.next),
      ...(n.timeout ? [t({ kind: 'timeout', node: n.id }, `Sem resposta em ${fmtDelay(n.timeout.amount, n.timeout.unit)}`, 'timeout', n.timeoutNext)] : []),
    ];
    default: return [];
  }
}
export const refKey = (r: Ref) => (r.kind === 'start' ? 'start' : `${r.node}:${r.kind}:${r.kind === 'option' ? r.option : r.kind === 'route' ? r.route : ''}`);

/** Organiza o quadro em árvore, da esquerda para a direita (cada coluna é um passo a mais no caminho). */
export function layout(flow: Flow): Flow {
  const W = 340; const H = 210;
  const byId = new Map(flow.nodes.map((n) => [n.id, n] as const));
  const pos = new Map<string, { x: number; y: number }>();
  let row = 0;
  const place = (id: string, depth: number): number => {
    if (pos.has(id)) return pos.get(id)!.y;
    const n = byId.get(id);
    if (!n) return row * H;
    pos.set(id, { x: depth * W, y: row * H });
    const kids = [...new Set(nodeTargets(n))].filter((k) => !pos.has(k));
    if (!kids.length) { const y = row * H; row++; pos.set(id, { x: depth * W, y }); return y; }
    const ys = kids.map((k) => place(k, depth + 1));
    const y = (Math.min(...ys) + Math.max(...ys)) / 2;
    pos.set(id, { x: depth * W, y });
    return y;
  };
  if (flow.start) place(flow.start, 0);
  for (const n of flow.nodes) if (!pos.has(n.id)) { pos.set(n.id, { x: 0, y: row * H }); row++; }
  return { ...flow, nodes: flow.nodes.map((n) => ({ ...n, ...pos.get(n.id)! })) };
}
export const needsLayout = (f: Flow) => f.nodes.length > 1 && f.nodes.every((n) => n.x === 0 && n.y === 0);

/** Problemas que impedem salvar, com o passo onde estão. */
export function problems(flow: Flow): { node: string | null; message: string }[] {
  const r = funnelFlow.safeParse(flow);
  if (r.success) return [];
  return r.error.issues.map((i) => {
    const idx = i.path[0] === 'nodes' && typeof i.path[1] === 'number' ? i.path[1] : -1;
    return { node: idx >= 0 ? flow.nodes[idx]?.id ?? null : null, message: i.message };
  });
}

/** Avisos (não impedem salvar). */
export function warnings(flow: Flow): string[] {
  const out: string[] = [];
  const day = 86400;
  const secs = (a: number, u: string) => a * ({ s: 1, m: 60, h: 3600, d: day } as Record<string, number>)[u]!;
  if (flow.nodes.some((n) => (n.type === 'wait' && secs(n.amount, n.unit) >= day) || ((n.type === 'question' || n.type === 'reply') && n.timeout && secs(n.timeout.amount, n.timeout.unit) >= day))) {
    out.push('Há uma espera de 24 h ou mais: depois de 24 h sem o cliente escrever, o WhatsApp não aceita mensagens livres e o funil para nesse ponto.');
  }
  const reach = new Set<string>(); const stack = flow.start ? [flow.start] : [];
  while (stack.length) { const id = stack.pop()!; if (reach.has(id)) continue; reach.add(id); const n = flow.nodes.find((x) => x.id === id); if (n) stack.push(...nodeTargets(n)); }
  const loose = flow.nodes.filter((n) => !reach.has(n.id)).length;
  if (loose) out.push(`${loose} passo${loose > 1 ? 's' : ''} solto${loose > 1 ? 's' : ''} no quadro (ninguém chega até ele${loose > 1 ? 's' : ''}).`);
  return out;
}

export const LIMITS = FUNNEL_LIMITS;

/** Quantos contatos chegaram em cada passo e escolheram cada botão (últimos dias). */
export interface Reach { days: number; started: number; reached: Record<string, number>; answers: Record<string, Record<string, number>> }
export function reachText(r: Reach | null | undefined, nodeId: string): string | null {
  if (!r || r.started === 0) return null;
  const n = r.reached[nodeId] ?? 0;
  return `${n} chegaram · ${Math.round((n / r.started) * 100)}%`;
}
