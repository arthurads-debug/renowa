import { z } from 'zod';
import { FLOW_LIMITS, flowId } from './common';
import { isFlowNodeType, isTrigger, nodeDef, portsOf, readConfig, type CheckCtx, type FlowNodeType } from './registry';
import { flowSettings, type FlowSettings } from './settings';
import { templatePaths, VARIABLE_ROOTS } from './variables';

/** Grafo do fluxo: nodes com posição e configuração; conexões de uma porta de saída até a entrada de outro node. */
export const flowNode = z.object({
  id: flowId,
  type: z.string().refine(isFlowNodeType, 'tipo de bloco desconhecido'),
  position: z.object({ x: z.number().finite().min(-50_000).max(50_000), y: z.number().finite().min(-50_000).max(50_000) }),
  label: z.string().trim().max(60).default(''),
  config: z.record(z.string(), z.unknown()).default({}),
});
export const flowEdge = z.object({ id: z.string().min(1).max(120), source: flowId, sourceHandle: z.string().min(1).max(60), target: flowId });
export const flowGraph = z.object({
  nodes: z.array(flowNode).max(FLOW_LIMITS.nodes, `no máximo ${FLOW_LIMITS.nodes} blocos`),
  edges: z.array(flowEdge).max(FLOW_LIMITS.edges, `no máximo ${FLOW_LIMITS.edges} conexões`),
}).superRefine((g, ctx) => {
  const ids = new Set<string>();
  for (const n of g.nodes) { if (ids.has(n.id)) ctx.addIssue({ code: 'custom', message: `bloco repetido (${n.id})` }); ids.add(n.id); }
  if (JSON.stringify(g).length > FLOW_LIMITS.graphBytes) ctx.addIssue({ code: 'custom', message: 'fluxo grande demais: divida em subfluxos' });
});
export type FlowNode = Omit<z.infer<typeof flowNode>, 'type'> & { type: FlowNodeType };
export type FlowEdge = z.infer<typeof flowEdge>;
export interface FlowGraph { nodes: FlowNode[]; edges: FlowEdge[] }
export const emptyGraph = (): FlowGraph => ({ nodes: [], edges: [] });

export function parseGraph(raw: unknown): FlowGraph {
  return flowGraph.parse(raw) as FlowGraph;
}

/** Destino de uma porta (no máximo uma conexão por porta de saída). */
export function targetOf(g: FlowGraph, nodeId: string, port: string): string | null {
  return g.edges.find((e) => e.source === nodeId && e.sourceHandle === port)?.target ?? null;
}
export const triggersOf = (g: FlowGraph) => g.nodes.filter((n) => isTrigger(n.type));

export interface FlowIssue { level: 'error' | 'warning'; message: string; nodeId?: string; edgeId?: string; field?: string }
export interface FlowValidation { ok: boolean; issues: FlowIssue[] }

function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
  return out;
}
const TERMINAL_PORTS = new Set(['error', 'timeout', 'invalid', 'unavailable', 'other', 'else', 'default', 'not_found', 'false', 'closed', 'failed', 'limit', 'inactivity', 'human', 'unknown']);

/**
 * Validação antes de publicar: node inicial, nodes soltos, campos obrigatórios, conexões inválidas, saídas sem destino,
 * variáveis/agentes/credenciais inexistentes, ciclo sem espera, canal incompatível e tratamento de falha obrigatório.
 * Sem `ctx` (tela, rascunho) não confere existência de cadastros.
 */
export function validateFlow(g: FlowGraph, rawSettings: unknown, ctx: CheckCtx = {}): FlowValidation {
  const issues: FlowIssue[] = [];
  const err = (message: string, at: Partial<FlowIssue> = {}) => issues.push({ level: 'error', message, ...at });
  const warn = (message: string, at: Partial<FlowIssue> = {}) => issues.push({ level: 'warning', message, ...at });
  const sp = flowSettings.safeParse(rawSettings ?? {});
  if (!sp.success) err(`Configurações inválidas: ${sp.error.issues[0]?.message ?? ''}`);
  const settings: FlowSettings = sp.success ? sp.data : flowSettings.parse({});

  const byId = new Map(g.nodes.map((n) => [n.id, n] as const));
  const triggers = triggersOf(g);
  if (!g.nodes.length) { err('O fluxo está vazio: arraste um gatilho para começar.'); return { ok: false, issues }; }
  if (!triggers.length) err('Falta o gatilho (o bloco que inicia o fluxo).');

  // variáveis declaradas no fluxo
  const declared = new Set<string>(['csat']);
  const configs = new Map<string, Record<string, unknown>>();
  for (const n of g.nodes) {
    const r = readConfig(n.type, n.config);
    configs.set(n.id, r.config);
    for (const i of r.issues) err(`${nodeDef(n.type).label}: ${i.message}`, { nodeId: n.id, field: i.path });
    if (r.ok) for (const v of nodeDef(n.type).declares?.(r.config as never) ?? []) declared.add(v);
  }
  const contactless = triggers.length > 0 && triggers.every((t) => t.type === 'trigger.schedule') || settings.channel === 'internal';

  for (const n of g.nodes) {
    const d = nodeDef(n.type); const c = configs.get(n.id)!;
    const at = { nodeId: n.id };
    for (const f of d.fields) {
      if (!f.required) continue;
      if (f.showIf && !f.showIf.in.includes(c[f.showIf.key] as string)) continue;
      const v = c[f.key];
      if (v === null || v === undefined || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length)) err(`${d.label}: preencha "${f.label}"`, { ...at, field: f.key });
    }
    for (const m of d.check?.(c as never, ctx) ?? []) err(`${d.label}: ${m}`, at);
    for (const s of strings(c)) for (const p of templatePaths(s)) {
      const [root, key] = p.split('.');
      if (!(VARIABLE_ROOTS as readonly string[]).includes(root!)) err(`${d.label}: variável inexistente {{${p}}}`, at);
      else if (root === 'vars' && key && !declared.has(key)) err(`${d.label}: a variável {{${p}}} não é criada em nenhum bloco`, at);
      else if (root === 'nodes' && key && !byId.has(key)) err(`${d.label}: {{${p}}} aponta para um bloco que não existe`, at);
    }
    if (d.needsContact && contactless) err(`${d.label}: canal incompatível — este fluxo não tem contato (agendamento/interno), então não envia mensagens nem mexe em conversa.`, at);
    const ports = portsOf(n.type, c);
    if (d.mustHandleError && ports.some((p) => p.id === 'error') && !g.edges.some((e) => e.source === n.id && e.sourceHandle === 'error') && !settings.failure.transfer) {
      err(`${d.label}: ligue a saída "Erro" (ou ative "transferir para humano em falha" nas configurações).`, at);
    }
    for (const p of ports) {
      if (g.edges.some((e) => e.source === n.id && e.sourceHandle === p.id)) continue;
      if (p.id === 'next' && n.type === 'end.pause') continue;
      if (!TERMINAL_PORTS.has(p.id) && !d.terminal) warn(`${d.label}: a saída "${p.label}" não leva a nada (o fluxo termina ali).`, at);
    }
  }

  // conexões
  const seen = new Set<string>();
  for (const e of g.edges) {
    const s = byId.get(e.source); const t = byId.get(e.target);
    if (!s || !t) { err('Conexão com bloco que não existe.', { edgeId: e.id }); continue; }
    if (isTrigger(t.type)) err('Nenhuma conexão pode entrar num gatilho.', { edgeId: e.id, nodeId: t.id });
    if (!portsOf(s.type, configs.get(s.id)).some((p) => p.id === e.sourceHandle)) err(`${nodeDef(s.type).label}: conexão de uma saída que não existe mais.`, { edgeId: e.id, nodeId: s.id });
    const k = `${e.source}|${e.sourceHandle}`;
    if (seen.has(k)) err(`${nodeDef(s.type).label}: a mesma saída está ligada a dois blocos.`, { edgeId: e.id, nodeId: s.id });
    seen.add(k);
  }

  // nodes soltos (não alcançáveis a partir de um gatilho)
  const reach = new Set<string>(triggers.map((t) => t.id));
  const queue = [...reach];
  while (queue.length) {
    const id = queue.shift()!;
    for (const e of g.edges) if (e.source === id && !reach.has(e.target) && byId.has(e.target)) { reach.add(e.target); queue.push(e.target); }
  }
  for (const n of g.nodes) if (!reach.has(n.id)) err(`${nodeDef(n.type).label}: bloco solto (nenhum gatilho chega até ele).`, { nodeId: n.id });

  // ciclos sem espera (Tarjan)
  for (const scc of sccs(g)) {
    const loop = scc.length > 1 || g.edges.some((e) => e.source === scc[0] && e.target === scc[0]);
    if (loop && !scc.some((id) => { const n = byId.get(id); return n && nodeDef(n.type).waits; })) {
      err('Ciclo sem espera: estes blocos se repetem sem aguardar resposta ou tempo (o motor pararia por limite).', { nodeId: scc[0] });
    }
  }
  return { ok: !issues.some((i) => i.level === 'error'), issues };
}

function sccs(g: FlowGraph): string[][] {
  const adj = new Map<string, string[]>(g.nodes.map((n) => [n.id, []]));
  for (const e of g.edges) adj.get(e.source)?.push(e.target);
  let index = 0; const idx = new Map<string, number>(); const low = new Map<string, number>(); const stack: string[] = []; const on = new Set<string>(); const out: string[][] = [];
  const visit = (v: string) => {
    idx.set(v, index); low.set(v, index); index++; stack.push(v); on.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
    }
    if (low.get(v) === idx.get(v)) {
      const comp: string[] = [];
      let w: string;
      do { w = stack.pop()!; on.delete(w); comp.push(w); } while (w !== v);
      out.push(comp);
    }
  };
  for (const n of g.nodes) if (!idx.has(n.id)) visit(n.id);
  return out;
}
