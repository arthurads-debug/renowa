import dagre from '@dagrejs/dagre';
import type { Edge, Node } from '@xyflow/react';
import {
  defaultConfig, FLOW_NODES, isFlowNodeType, isTrigger, newId, nodeDef, portsOf, readConfig, validateFlow,
  type CheckCtx, type FlowGraph, type FlowIssue, type FlowNodeType, type FlowSettings, type PortDef,
} from '@nutra/validation';

/** Dados de um bloco no canvas (o resto vem do Node Registry). */
export interface BlockData extends Record<string, unknown> { type: FlowNodeType; label: string; config: Record<string, unknown> }
export type BlockNode = Node<BlockData, 'block'>;
export type LinkEdge = Edge<Record<string, unknown>>;

export interface EditorOptions {
  departments: { id: string; name: string }[]; users: { id: string; name: string }[]; stages: { id: string; name: string; pipeline: string }[];
  media: { id: string; name: string; kind: string }[]; agents: { id: string; name: string }[]; credentials: { id: string; name: string; kind: string }[];
  webhooks: { id: string; name: string }[]; flows: { id: string; name: string }[]; tags: string[]; products: { id: string; name: string; kind: 'product' | 'kit' }[];
  templates: { name: string; language: string; body: string; params: number }[];
}

export const NODE_W = 280;
const round = (n: number) => Math.round(n);

export function toCanvas(g: FlowGraph): { nodes: BlockNode[]; edges: LinkEdge[] } {
  const nodes: BlockNode[] = g.nodes.filter((n) => isFlowNodeType(n.type)).map((n) => ({
    id: n.id, type: 'block', position: { x: n.position.x, y: n.position.y }, data: { type: n.type, label: n.label ?? '', config: n.config ?? {} },
  }));
  const edges: LinkEdge[] = g.edges.map((e) => ({ id: e.id, source: e.source, sourceHandle: e.sourceHandle, target: e.target, targetHandle: 'in' }));
  return { nodes, edges };
}

export function toGraph(nodes: BlockNode[], edges: LinkEdge[]): FlowGraph {
  return {
    nodes: nodes.map((n) => ({ id: n.id, type: n.data.type, position: { x: round(n.position.x), y: round(n.position.y) }, label: n.data.label, config: n.data.config })),
    edges: edges.filter((e) => e.sourceHandle).map((e) => ({ id: e.id, source: e.source, sourceHandle: e.sourceHandle!, target: e.target })),
  };
}

/** Id curto e estável para um bloco novo (o mesmo formato que o motor aceita). */
export function blockId(type: FlowNodeType, taken: Set<string>): string {
  const base = type.split('.').pop()!.replace(/[^a-z0-9]/g, '').slice(0, 10) || 'bloco';
  for (;;) { const id = `${base}-${newId().slice(0, 5)}`; if (!taken.has(id)) return id; }
}
export const edgeId = (source: string, handle: string, target: string) => `e-${source}-${handle}-${target}`.slice(0, 120);

export function newBlock(type: FlowNodeType, position: { x: number; y: number }, taken: Set<string>): BlockNode {
  return { id: blockId(type, taken), type: 'block', position, data: { type, label: '', config: defaultConfig(type) }, selected: true };
}

/** Saídas do bloco conforme a configuração atual (cada opção de menu tem a sua, com id estável). */
export const portsFor = (d: BlockData): PortDef[] => portsOf(d.type, d.config);
/** Remove conexões de portas que deixaram de existir (opção apagada, por exemplo). */
export function pruneEdges(nodes: BlockNode[], edges: LinkEdge[]): LinkEdge[] {
  const ports = new Map(nodes.map((n) => [n.id, new Set(portsFor(n.data).map((p) => p.id))]));
  const ids = new Set(nodes.map((n) => n.id));
  return edges.filter((e) => ids.has(e.target) && ports.get(e.source)?.has(e.sourceHandle ?? ''));
}

/** Organiza da esquerda para a direita (dagre), respeitando a altura de cada bloco. */
export function autoLayout(nodes: BlockNode[], edges: LinkEdge[]): BlockNode[] {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: 40, ranksep: 110, marginx: 20, marginy: 20 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of nodes) g.setNode(n.id, { width: n.measured?.width ?? NODE_W, height: n.measured?.height ?? 140 });
  for (const e of edges) if (g.hasNode(e.source) && g.hasNode(e.target)) g.setEdge(e.source, e.target);
  dagre.layout(g);
  return nodes.map((n) => {
    const p = g.node(n.id) as { x: number; y: number; width: number; height: number } | undefined;
    return p ? { ...n, position: { x: round(p.x - p.width / 2), y: round(p.y - p.height / 2) } } : n;
  });
}

/** Validação no navegador com as mesmas regras do servidor (o servidor confere de novo ao publicar). */
export function checkCtx(o: EditorOptions, flowId: string): CheckCtx {
  const s = (xs: { id: string }[]) => new Set(xs.map((x) => x.id));
  return {
    agents: s(o.agents), credentials: s(o.credentials), webhooks: s(o.webhooks), media: s(o.media), departments: s(o.departments), users: s(o.users),
    stages: s(o.stages), flows: new Map(o.flows.map((f) => [f.id, { published: true }])), flowId,
  };
}
export function localValidate(g: FlowGraph, settings: FlowSettings, ctx: CheckCtx) {
  try { return validateFlow(g, settings, ctx); } catch (e) { return { ok: false, issues: [{ level: 'error', message: (e as Error).message } as FlowIssue] }; }
}
export function issuesByNode(issues: FlowIssue[]): Map<string, FlowIssue[]> {
  const m = new Map<string, FlowIssue[]>();
  for (const i of issues) if (i.nodeId) m.set(i.nodeId, [...(m.get(i.nodeId) ?? []), i]);
  return m;
}

export const configOk = (d: BlockData) => readConfig(d.type, d.config).ok;
export const defOf = (t: FlowNodeType) => nodeDef(t);
export const ALL_TYPES = Object.keys(FLOW_NODES) as FlowNodeType[];
export { isTrigger };

/** Cópia de blocos com ids novos (copiar/colar e duplicar), mantendo as conexões internas. */
export function cloneBlocks(src: BlockNode[], srcEdges: LinkEdge[], taken: Set<string>, offset = 40): { nodes: BlockNode[]; edges: LinkEdge[] } {
  const map = new Map<string, string>();
  const nodes = src.map((n) => {
    const id = blockId(n.data.type, taken); taken.add(id); map.set(n.id, id);
    return { id, type: 'block' as const, position: { x: n.position.x + offset, y: n.position.y + offset }, selected: true,
      data: { type: n.data.type, label: n.data.label, config: structuredClone(n.data.config) } };
  });
  const edges = srcEdges.filter((e) => map.has(e.source) && map.has(e.target)).map((e) => {
    const s = map.get(e.source)!; const t = map.get(e.target)!;
    return { id: edgeId(s, e.sourceHandle ?? 'next', t), source: s, sourceHandle: e.sourceHandle, target: t, targetHandle: 'in' };
  });
  return { nodes, edges };
}
