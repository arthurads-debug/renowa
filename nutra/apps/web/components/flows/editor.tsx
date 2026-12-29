'use client';
import '@xyflow/react/dist/style.css';
import Link from 'next/link';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import {
  addEdge, Background, BackgroundVariant, Controls, MiniMap, Panel, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type EdgeChangeset, type NodeChangeset,
} from '@xyflow/react';
import {
  FLOW_CATEGORIES, nodeDef, outputsOf, type FlowCategory, type FlowGraph, type FlowIssue, type FlowNodeType, type FlowSettings,
} from '@nutra/validation';
import { ActionForm } from '@/components/ui/action-form';
import { publishAction, restoreVersionAction, saveDraftAction, updateFlowMetaAction, validateDraftAction } from '@/app/(app)/automacoes/fluxos/actions';
import { Field, useVarOptions } from './fields';
import {
  ClipboardPaste, Copy, Download, FlaskConical, LayoutGrid, nodeIcon, Plus, Redo2, Rocket, Search, ShieldCheck, Trash, Undo2, X,
} from './icons';
import {
  ALL_TYPES, autoLayout, checkCtx, cloneBlocks, edgeId, issuesByNode, localValidate, newBlock, pruneEdges, toCanvas, toGraph,
  type BlockNode, type EditorOptions, type LinkEdge,
} from './model';
import { BlockCard, CAT_TONE, Ctx, type EditorCtx } from './node-card';
import { SettingsPanel } from './settings-panel';
import { Simulator } from './simulator';

export interface EditorFlow {
  id: string; name: string; description: string; tags: string[]; status: string; version: number | null; rev: number; draftSavedAt: string | null;
  draft: FlowGraph; settings: FlowSettings; draftChanged: boolean;
}
export interface EditorVersion { id: string; version: number; note: string; publishedAt: string; publishedBy: string; restoredFrom: number | null; nodes: number; current: boolean }
interface Perms { edit: boolean; publish: boolean; test: boolean }
type Side = 'props' | 'settings' | 'test' | 'issues' | 'versions';
type Snap = { nodes: BlockNode[]; edges: LinkEdge[] };

const NODE_TYPES = { block: BlockCard };
const DT = 'application/x-nutra-flow-block';
const fmt = (iso: string) => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Belem' }).format(new Date(iso));
const typing = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]');

export function FlowEditor(props: { flow: EditorFlow; options: EditorOptions; versions: EditorVersion[]; perms: Perms }) {
  return <ReactFlowProvider><Editor {...props} /></ReactFlowProvider>;
}

function Editor({ flow, options, versions, perms }: { flow: EditorFlow; options: EditorOptions; versions: EditorVersion[]; perms: Perms }) {
  const rf = useReactFlow<BlockNode, LinkEdge>();
  const readOnly = !perms.edit || flow.status === 'archived';
  const initial = useMemo(() => toCanvas(flow.draft), [flow.draft]);
  const [nodes, setNodes] = useState<BlockNode[]>(initial.nodes);
  const [edges, setEdges] = useState<LinkEdge[]>(initial.edges);
  const [settings, setSettingsState] = useState<FlowSettings>(flow.settings);
  const [side, setSide] = useState<Side>('props');
  const [palette, setPalette] = useState(true);
  useEffect(() => { if (window.matchMedia('(max-width: 1023px)').matches) setPalette(false); }, []); // no celular a biblioteca cobriria o desenho
  const [query, setQuery] = useState('');
  const [name, setName] = useState(flow.name);
  const [serverIssues, setServerIssues] = useState<FlowIssue[] | null>(null);
  const [trail, setTrail] = useState<{ path: Set<string>; current: string | null }>({ path: new Set(), current: null });
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [note, setNote] = useState('');
  const [publishing, setPublishing] = useState(false);

  // ---------- Estado atual em refs (atalhos e salvamento leem sem recriar callbacks)
  const cur = useRef<Snap>({ nodes, edges }); cur.current = { nodes, edges };
  const settingsRef = useRef(settings); settingsRef.current = settings;

  // ---------- Desfazer / refazer (mudanças seguidas em < 0,6 s contam como uma)
  const hist = useRef<{ past: Snap[]; future: Snap[]; at: number }>({ past: [], future: [], at: 0 });
  const [, bump] = useState(0);
  const snapshot = useCallback((group = false) => {
    const h = hist.current; const t = Date.now();
    if (!group || t - h.at > 600) h.past = [...h.past.slice(-79), cur.current];
    h.at = t; h.future = []; bump((x) => x + 1);
  }, []);
  const restore = (s: Snap) => { setNodes(s.nodes); setEdges(s.edges); setServerIssues(null); bump((x) => x + 1); };
  const undo = useCallback(() => { const h = hist.current; const p = h.past.pop(); if (!p) return; h.future = [cur.current, ...h.future]; h.at = 0; restore(p); }, []);
  const redo = useCallback(() => { const h = hist.current; const n = h.future.shift(); if (!n) return; h.past = [...h.past, cur.current]; h.at = 0; restore(n); }, []);

  // ---------- Mudanças vindas do canvas
  const onNodesChange = useCallback((changes: NodeChangeset<BlockNode>) => {
    if (readOnly) { if (changes.getByType('remove').length || changes.getByType('position').length) return; }
    if (changes.getByType('remove').length) snapshot();
    setNodes((ns) => changes.applyTo(ns));
    if (changes.getByType('remove').length) setServerIssues(null);
  }, [readOnly, snapshot]);
  const onEdgesChange = useCallback((changes: EdgeChangeset<LinkEdge>) => {
    if (readOnly && changes.getByType('remove').length) return;
    if (changes.getByType('remove').length) snapshot();
    setEdges((es) => changes.applyTo(es));
  }, [readOnly, snapshot]);
  // apagar bloco apaga as conexões dele
  useEffect(() => { setEdges((es) => { const ids = new Set(nodes.map((n) => n.id)); const keep = es.filter((e) => ids.has(e.source) && ids.has(e.target)); return keep.length === es.length ? es : keep; }); }, [nodes]);

  const onConnect = useCallback((c: Connection) => {
    if (readOnly || !c.sourceHandle || c.source === c.target) return;
    snapshot();
    setEdges((es) => addEdge({ ...c, id: edgeId(c.source, c.sourceHandle!, c.target), targetHandle: 'in' }, es.filter((e) => !(e.source === c.source && e.sourceHandle === c.sourceHandle))));
    setServerIssues(null);
  }, [readOnly, snapshot]);

  const update = useCallback<EditorCtx['update']>((id, patch) => {
    if (readOnly) return;
    snapshot(true);
    setNodes((ns) => {
      const next = ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...(patch.label !== undefined ? { label: patch.label } : {}), ...(patch.config ? { config: patch.config } : {}) } } : n));
      if (patch.config) setEdges((es) => pruneEdges(next, es));
      return next;
    });
    setServerIssues(null);
  }, [readOnly, snapshot]);
  const remove = useCallback((id: string) => { if (readOnly) return; snapshot(); setNodes((ns) => ns.filter((n) => n.id !== id)); setServerIssues(null); }, [readOnly, snapshot]);

  const setSettings = (s: FlowSettings) => { setSettingsState(s); setServerIssues(null); };

  // ---------- Adicionar blocos (clique ou arrastar da biblioteca)
  const add = useCallback((type: FlowNodeType, at?: { x: number; y: number }) => {
    if (readOnly) return;
    const taken = new Set(cur.current.nodes.map((n) => n.id));
    const pos = at ?? (() => { const el = document.querySelector('.react-flow')?.getBoundingClientRect(); return rf.screenToFlowPosition({ x: (el?.left ?? 0) + (el?.width ?? 800) / 2 - 140, y: (el?.top ?? 0) + (el?.height ?? 600) / 2 - 60 }); })();
    const b = newBlock(type, pos, taken);
    snapshot();
    setNodes((ns) => [...ns.map((n) => (n.selected ? { ...n, selected: false } : n)), b]);
    setSide('props'); setServerIssues(null);
  }, [readOnly, rf, snapshot]);
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const t = e.dataTransfer.getData(DT) as FlowNodeType;
    if (t) add(t, rf.screenToFlowPosition({ x: e.clientX - 140, y: e.clientY - 30 }));
  };

  // ---------- Copiar / colar / duplicar (área de transferência só na memória da página)
  const clip = useRef<Snap | null>(null);
  const copy = useCallback(() => {
    const sel = cur.current.nodes.filter((n) => n.selected); if (!sel.length) return;
    const ids = new Set(sel.map((n) => n.id));
    clip.current = { nodes: structuredClone(sel), edges: cur.current.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) };
    setToast({ ok: true, text: `${sel.length} bloco(s) copiado(s).` });
  }, []);
  const paste = useCallback((src?: Snap | null) => {
    const c = src ?? clip.current; if (!c || readOnly) return;
    const taken = new Set(cur.current.nodes.map((n) => n.id));
    const out = cloneBlocks(c.nodes, c.edges, taken, 60);
    snapshot();
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), ...out.nodes]);
    setEdges((es) => [...es, ...out.edges]);
    clip.current = { nodes: out.nodes, edges: out.edges };
  }, [readOnly, snapshot]);
  const duplicate = useCallback(() => {
    const sel = cur.current.nodes.filter((n) => n.selected); if (!sel.length) return;
    const ids = new Set(sel.map((n) => n.id));
    paste({ nodes: sel, edges: cur.current.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) });
  }, [paste]);

  const layout = () => { snapshot(); setNodes((ns) => autoLayout(ns, cur.current.edges)); setTimeout(() => rf.fitView({ padding: 0.15, duration: 300 }), 50); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      const mod = e.metaKey || e.ctrlKey; const k = e.key.toLowerCase();
      if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && k === 'y') { e.preventDefault(); redo(); }
      else if (mod && k === 'c') copy();
      else if (mod && k === 'v') { e.preventDefault(); paste(); }
      else if (mod && k === 'd') { e.preventDefault(); duplicate(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, copy, paste, duplicate]);

  // ---------- Validação local (mesmas regras do servidor) e salvamento automático
  const graph = useMemo(() => toGraph(nodes, edges), [nodes, edges]);
  const deferred = useDeferredValue(graph);
  const ctx = useMemo(() => checkCtx(options, flow.id), [options, flow.id]);
  const local = useMemo(() => localValidate(deferred, settings, ctx), [deferred, settings, ctx]);
  const issues = serverIssues ?? local.issues;
  const byNode = useMemo(() => issuesByNode(issues), [issues]);
  const errors = issues.filter((i) => i.level === 'error').length;

  const rev = useRef(flow.rev);
  const savedJson = useRef(JSON.stringify({ g: toGraph(initial.nodes, initial.edges), s: flow.settings }));
  const [save, setSave] = useState<{ state: 'saved' | 'dirty' | 'saving' | 'error' | 'conflict'; at: string | null; msg?: string }>({ state: 'saved', at: flow.draftSavedAt });
  const json = useMemo(() => JSON.stringify({ g: deferred, s: settings }), [deferred, settings]);
  const saving = useRef<Promise<boolean> | null>(null);
  const flush = useCallback(async (): Promise<boolean> => {
    if (readOnly) return true;
    if (saving.current) await saving.current;
    const body = JSON.stringify({ g: toGraph(cur.current.nodes, cur.current.edges), s: settingsRef.current });
    if (body === savedJson.current) return true;
    const p = (async () => {
      setSave((s) => ({ ...s, state: 'saving' }));
      const { g, s } = JSON.parse(body) as { g: FlowGraph; s: FlowSettings };
      const r = await saveDraftAction({ flowId: flow.id, rev: rev.current, graph: g, settings: s });
      if (r.ok) { rev.current = r.rev; savedJson.current = body; setSave({ state: 'saved', at: r.savedAt }); return true; }
      setSave((x) => ({ ...x, state: r.conflict ? 'conflict' : 'error', msg: r.message }));
      return false;
    })();
    saving.current = p;
    try { return await p; } finally { saving.current = null; }
  }, [flow.id, readOnly]);
  useEffect(() => {
    if (readOnly || json === savedJson.current || save.state === 'conflict') return;
    setSave((s) => (s.state === 'dirty' ? s : { ...s, state: 'dirty' }));
    const t = setTimeout(() => { void flush(); }, 1200);
    return () => clearTimeout(t);
  }, [json, flush, readOnly, save.state]);
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => { if (JSON.stringify({ g: toGraph(cur.current.nodes, cur.current.edges), s: settingsRef.current }) !== savedJson.current && !readOnly) e.preventDefault(); };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [readOnly]);

  const validate = () => start(async () => {
    if (!(await flush())) return;
    const r = await validateDraftAction(flow.id);
    if (!r.ok) { setToast({ ok: false, text: r.message }); return; }
    setServerIssues(r.validation.issues); setSide('issues');
    setToast({ ok: r.validation.ok, text: r.validation.ok ? 'Tudo certo: o fluxo pode ser publicado.' : 'Há erros para corrigir antes de publicar.' });
  });
  const publish = () => start(async () => {
    if (!(await flush())) { setToast({ ok: false, text: 'Não foi possível salvar o rascunho antes de publicar.' }); return; }
    const r = await publishAction({ flowId: flow.id, rev: rev.current, note });
    if (r.ok) { setPublishing(false); setNote(''); setToast({ ok: true, text: 'Publicado. Novas execuções usam esta versão; as em andamento seguem na versão em que começaram.' }); window.location.reload(); }
    else { if (r.validation) { setServerIssues(r.validation.issues); setSide('issues'); } setToast({ ok: false, text: r.message }); }
  });
  const saveName = () => {
    if (readOnly || name.trim() === flow.name || name.trim().length < 2) return;
    start(async () => { const r = await updateFlowMetaAction({ flowId: flow.id, name: name.trim(), description: flow.description, tags: flow.tags }); if (r && !r.ok) setToast({ ok: false, text: r.message ?? 'Erro.' }); });
  };
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 5000); return () => clearTimeout(t); }, [toast]);

  const focusNode = (id: string) => {
    const n = cur.current.nodes.find((x) => x.id === id); if (!n) return;
    setNodes((ns) => ns.map((x) => ({ ...x, selected: x.id === id })));
    rf.setCenter(n.position.x + 140, n.position.y + 80, { zoom: 1, duration: 300 });
    setSide('props');
  };

  // ---------- Contexto dos blocos
  const declared = useMemo(() => deferred.nodes.flatMap((n) => { try { return nodeDef(n.type).declares?.(nodeDef(n.type).schema.parse(n.config) as never) ?? []; } catch { return []; } }), [deferred]);
  const vars = useVarOptions(declared);
  const onTrail = useCallback((path: string[], current: string | null) => setTrail({ path: new Set(path), current }), []);
  const ctxValue = useMemo<EditorCtx>(() => ({ update, remove, opts: options, vars, issues: byNode, trail: trail.path, current: trail.current, readOnly }),
    [update, remove, options, vars, byNode, trail, readOnly]);
  const nodeName = useCallback((id: string) => { const n = cur.current.nodes.find((x) => x.id === id); return n ? (n.data.label || nodeDef(n.data.type).label) : id; }, []);

  const selected = nodes.filter((n) => n.selected);
  const one = selected.length === 1 ? selected[0]! : null;

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const m = new Map<FlowCategory, FlowNodeType[]>();
    for (const t of ALL_TYPES) {
      const d = nodeDef(t);
      if (q && !`${d.label} ${d.description} ${FLOW_CATEGORIES[d.category].label}`.toLowerCase().includes(q)) continue;
      m.set(d.category, [...(m.get(d.category) ?? []), t]);
    }
    return [...m.entries()];
  }, [query]);

  const SAVE_TEXT = { saved: save.at ? `Salvo ${fmt(save.at)}` : 'Salvo', dirty: 'Alterações não salvas…', saving: 'Salvando…', error: save.msg ?? 'Erro ao salvar', conflict: save.msg ?? 'Conflito' }[save.state];
  const iconBtn = 'grid h-8 w-8 place-items-center max-lg:h-10 max-lg:w-10 rounded-lg text-forest-500 transition hover:bg-forest-50 hover:text-forest-900 disabled:opacity-30';

  return (
    <div className="flex h-[calc(100dvh-9rem)] min-h-[620px] flex-col max-lg:h-auto overflow-hidden rounded-2xl border border-forest-100 bg-white shadow-[0_1px_2px_rgba(14,33,27,.04)]">
      {/* Barra superior */}
      <div className="flex flex-wrap items-center gap-2 border-b border-forest-100 px-3 py-2">
        <Link href="/automacoes/fluxos" className="text-xs font-semibold text-forest-400 hover:text-forest-800">← Fluxos</Link>
        <input aria-label="Nome do fluxo" className="min-w-0 flex-1 rounded-lg bg-transparent px-2 py-1 text-[15px] font-semibold text-forest-950 max-lg:order-first max-lg:basis-full max-lg:text-lg outline-none hover:bg-forest-50 focus:bg-forest-50" value={name} disabled={readOnly}
          onChange={(e) => setName(e.target.value)} onBlur={saveName} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        <span className={`badge ${flow.status === 'active' ? 'bg-leaf-50 text-leaf-700' : flow.status === 'paused' ? 'bg-amber-50 text-amber-700' : 'bg-forest-50 text-forest-600'}`}>
          {{ active: 'Ativo', paused: 'Pausado', draft: 'Rascunho', archived: 'Arquivado' }[flow.status] ?? flow.status}{flow.version ? ` · v${flow.version}` : ''}
        </span>
        <span className={`text-[11.5px] ${save.state === 'error' || save.state === 'conflict' ? 'font-semibold text-red-600' : 'text-forest-400'}`}>{readOnly ? 'Somente leitura' : SAVE_TEXT}</span>
        <div className="flex items-center gap-0.5 max-lg:w-full max-lg:flex-wrap max-lg:gap-1.5 lg:ml-auto">
          <button type="button" title="Desfazer (⌘Z)" className={iconBtn} disabled={readOnly || !hist.current.past.length} onClick={undo}><Undo2 size={16} /></button>
          <button type="button" title="Refazer (⇧⌘Z)" className={iconBtn} disabled={readOnly || !hist.current.future.length} onClick={redo}><Redo2 size={16} /></button>
          <button type="button" title="Copiar seleção (⌘C)" className={iconBtn} disabled={!selected.length} onClick={copy}><Copy size={16} /></button>
          <button type="button" title="Colar (⌘V)" className={iconBtn} disabled={readOnly} onClick={() => paste()}><ClipboardPaste size={16} /></button>
          <button type="button" title="Organizar automaticamente" className={iconBtn} disabled={readOnly || !nodes.length} onClick={layout}><LayoutGrid size={16} /></button>
          <a title="Exportar arquivo" className={iconBtn} href={`/nutra/automacoes/fluxos/${flow.id}/exportar`}><Download size={16} /></a>
          <span className="mx-1 h-5 w-px bg-forest-100 max-lg:h-0 max-lg:w-full" />
          <button type="button" className="btn-secondary !px-3 !py-1.5 max-lg:flex-1 max-lg:!px-1.5" disabled={pending} onClick={validate}><ShieldCheck size={15} /> Validar</button>
          {perms.test && <button type="button" className="btn-secondary !px-3 !py-1.5 max-lg:flex-1 max-lg:!px-1.5" onClick={() => setSide('test')}><FlaskConical size={15} /> Testar</button>}
          {perms.publish && !readOnly && <button type="button" className="btn !px-3 !py-1.5 max-lg:flex-1 max-lg:!px-1.5" disabled={pending} onClick={() => setPublishing(true)}><Rocket size={15} /> Publicar</button>}
        </div>
      </div>
      {publishing && (
        <div className="flex flex-wrap items-center gap-2 border-b border-forest-100 bg-lime-50 px-3 py-2 text-[13px]">
          <span className="font-semibold text-forest-800">Publicar versão {(flow.version ?? 0) + 1}</span>
          <input className="input !w-auto flex-1 !py-1.5" placeholder="O que mudou (opcional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          {errors > 0 && <span className="text-red-600">{errors} erro(s) a corrigir</span>}
          <button type="button" className="btn !py-1.5" disabled={pending} onClick={publish}>{pending ? 'Publicando…' : 'Confirmar publicação'}</button>
          <button type="button" className="text-forest-500 hover:text-forest-900" onClick={() => setPublishing(false)}><X size={16} /></button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 max-lg:flex-col">
        {/* Canvas (no celular, em cima; o painel do bloco vem embaixo) */}
        <div className="relative min-w-0 flex-1 max-lg:h-[52dvh] max-lg:flex-none" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }} onDrop={onDrop}>
          <Ctx.Provider value={ctxValue}>
            <ReactFlow<BlockNode, LinkEdge>
              nodes={nodes} edges={edges} nodeTypes={NODE_TYPES}
              onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect}
              onNodeDragStart={() => snapshot()} onNodeClick={() => setSide('props')}
              isValidConnection={(c) => c.source !== c.target}
              defaultEdgeOptions={{ type: 'default', style: { strokeWidth: 2, stroke: '#44904F' } }}
              connectionLineStyle={{ strokeWidth: 2, stroke: '#9EDC5E' }}
              nodesDraggable={!readOnly} nodesConnectable={!readOnly} elementsSelectable deleteKeyCode={readOnly ? null : ['Backspace', 'Delete']}
              multiSelectionKeyCode={['Shift', 'Meta', 'Control']} selectionOnDrag={false} panOnScroll minZoom={0.15} maxZoom={2}
              fitView fitViewOptions={{ padding: 0.2, maxZoom: 1 }} proOptions={{ hideAttribution: true }}>
              <Background variant={BackgroundVariant.Dots} gap={18} size={1.4} color="#A9C4B7" />
              <Controls showInteractive={false} position="bottom-left" />
              <MiniMap className="max-lg:!hidden" pannable zoomable position="bottom-right" nodeColor={(n) => ((n as BlockNode).data && byNode.get(n.id)?.some((i) => i.level === 'error') ? '#fca5a5' : '#80C288')} maskColor="rgba(14,33,27,.06)" />
              <Panel position="top-left">
                {palette ? (
                  <div className="flex max-h-[calc(100dvh-16rem)] w-60 max-lg:max-h-[44dvh] flex-col overflow-hidden rounded-2xl border border-forest-100 bg-white/95 shadow-lg backdrop-blur">
                    <div className="flex items-center gap-1.5 border-b border-forest-100 px-2.5 py-2">
                      <Search size={14} className="text-forest-300" />
                      <input className="min-w-0 flex-1 bg-transparent text-[13px] outline-none max-lg:text-base placeholder:text-forest-300" placeholder="Buscar bloco…" value={query} onChange={(e) => setQuery(e.target.value)} />
                      <button type="button" aria-label="Fechar biblioteca" className="text-forest-300 hover:text-forest-700" onClick={() => setPalette(false)}><X size={14} /></button>
                    </div>
                    <div className="nowheel overflow-auto p-1.5">
                      {groups.map(([cat, types]) => (
                        <div key={cat} className="mb-1.5">
                          <div className="px-1.5 pb-1 pt-1.5 text-[10.5px] font-bold uppercase tracking-wider text-forest-400">{FLOW_CATEGORIES[cat].label}</div>
                          {types.map((t) => { const d = nodeDef(t); const Icon = nodeIcon(d.icon); return (
                            <button key={t} type="button" draggable={!readOnly} disabled={readOnly} title={d.description}
                              onDragStart={(e) => { e.dataTransfer.setData(DT, t); e.dataTransfer.effectAllowed = 'move'; }} onClick={() => add(t)}
                              className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-[12.5px] text-forest-800 hover:bg-forest-50 disabled:opacity-50">
                              <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-lg ${CAT_TONE[d.category]}`}><Icon size={13} /></span>
                              <span className="truncate">{d.label}</span>
                            </button>); })}
                        </div>
                      ))}
                      {!groups.length && <p className="p-2 text-[12px] text-forest-400">Nenhum bloco com esse nome.</p>}
                    </div>
                  </div>
                ) : (
                  <button type="button" className="btn !px-3 !py-1.5 shadow-lg" onClick={() => setPalette(true)}><Plus size={15} /> Blocos</button>
                )}
              </Panel>
              {!nodes.length && <Panel position="top-center"><p className="mt-24 rounded-xl bg-white/90 px-4 py-3 text-[13px] text-forest-500 shadow">Comece por um gatilho: arraste da biblioteca ou clique nele.</p></Panel>}
            </ReactFlow>
          </Ctx.Provider>
          {toast && <div className={`absolute bottom-4 left-1/2 z-10 -translate-x-1/2 rounded-xl px-4 py-2 text-[13px] font-medium shadow-lg ${toast.ok ? 'bg-forest-900 text-white' : 'bg-red-600 text-white'}`}>{toast.text}</div>}
        </div>

        {/* Painel lateral */}
        <aside className="flex w-[340px] shrink-0 flex-col border-l max-lg:w-full max-lg:border-l-0 max-lg:border-t border-forest-100 bg-white">
          <div className="flex gap-0.5 overflow-x-auto border-b border-forest-100 p-1.5">
            {([['props', 'Bloco'], ['settings', 'Fluxo'], ...(perms.test ? [['test', 'Testar']] : []), ['issues', `Validação${errors ? ` (${errors})` : ''}`], ['versions', 'Versões']] as [Side, string][]).map(([k, l]) => (
              <button key={k} type="button" aria-current={side === k ? 'page' : undefined} className="tab !px-2.5 !py-1 !text-[12.5px] max-lg:shrink-0 max-lg:!py-2.5" onClick={() => setSide(k)}>{l}</button>))}
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-auto p-3">
            {side === 'props' && (one ? <Props key={one.id} node={one} ctx={ctxValue} issues={byNode.get(one.id) ?? []} />
              : <div className="grid gap-2 text-[12.5px] text-forest-500">
                  {selected.length > 1 ? <>
                    <p>{selected.length} blocos selecionados.</p>
                    {!readOnly && <div className="flex gap-2"><button type="button" className="btn-secondary !py-1.5" onClick={duplicate}><Copy size={14} /> Duplicar</button>
                      <button type="button" className="btn-secondary !py-1.5 !text-red-600" onClick={() => { snapshot(); const ids = new Set(selected.map((n) => n.id)); setNodes((ns) => ns.filter((n) => !ids.has(n.id))); }}><Trash size={14} /> Apagar</button></div>}
                  </> : <>
                    <p>Clique num bloco para editar. Arraste de uma saída (à direita do bloco) até outro bloco para ligar.</p>
                    <ul className="list-disc pl-4 text-[12px] text-forest-400 max-lg:hidden">
                      <li>Shift + arrastar no canvas: selecionar vários</li><li>⌘C / ⌘V / ⌘D: copiar, colar, duplicar</li><li>⌘Z / ⇧⌘Z: desfazer e refazer</li><li>Delete: apagar seleção</li>
                    </ul>
                  </>}
                </div>)}
            {side === 'settings' && <SettingsPanel s={settings} onChange={setSettings} opts={options} readOnly={readOnly} />}
            {side === 'test' && perms.test && <Simulator getGraph={() => toGraph(cur.current.nodes, cur.current.edges)} settings={settings} onTrail={onTrail} nodeName={nodeName} />}
            {side === 'issues' && (
              <div className="grid gap-1.5">
                <p className="text-[12px] text-forest-400">{serverIssues ? 'Resultado da validação no servidor.' : 'Conferido enquanto você edita (o servidor confere de novo ao publicar).'}</p>
                {!issues.length && <p className="rounded-xl bg-leaf-50 px-3 py-2 text-[13px] font-medium text-leaf-800">Nenhum problema encontrado.</p>}
                {issues.map((i, k) => (
                  <button key={k} type="button" onClick={() => i.nodeId && focusNode(i.nodeId)}
                    className={`rounded-xl px-3 py-2 text-left text-[12.5px] ${i.level === 'error' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'} ${i.nodeId ? 'hover:ring-2 hover:ring-forest-200' : 'cursor-default'}`}>
                    <span className="font-semibold">{i.level === 'error' ? 'Erro' : 'Atenção'}{i.nodeId ? ` · ${nodeName(i.nodeId)}` : ''}:</span> {i.message}
                  </button>))}
              </div>
            )}
            {side === 'versions' && (
              <div className="grid gap-2">
                {flow.draftChanged && <p className="rounded-xl bg-lime-50 px-3 py-2 text-[12.5px] text-forest-700">O rascunho tem mudanças ainda não publicadas.</p>}
                {!versions.length && <p className="text-[12.5px] text-forest-400">Nenhuma versão publicada ainda.</p>}
                {versions.map((v) => (
                  <div key={v.id} className="rounded-xl border border-forest-100 px-3 py-2 text-[12.5px]">
                    <div className="flex items-center justify-between gap-2"><span className="font-semibold text-forest-900">Versão {v.version}{v.current && <span className="badge ml-1.5 bg-leaf-50 text-leaf-700">no ar</span>}</span><span className="text-forest-400">{fmt(v.publishedAt)}</span></div>
                    <p className="text-forest-500">{v.publishedBy} · {v.nodes} blocos{v.restoredFrom ? ` · restaurada da v${v.restoredFrom}` : ''}</p>
                    {v.note && <p className="mt-0.5 text-forest-700">{v.note}</p>}
                    {!v.current && perms.publish && !readOnly && (
                      <ActionForm action={restoreVersionAction} submit="Restaurar como nova versão" submitClass="mt-1.5 text-[12px] font-semibold text-leaf-700 hover:text-leaf-900" inline
                        confirm={`Publicar de novo o conteúdo da versão ${v.version}? O rascunho atual continua salvo e as execuções em andamento não mudam.`}>
                        <input type="hidden" name="flowId" value={flow.id} /><input type="hidden" name="versionId" value={v.id} />
                      </ActionForm>)}
                  </div>))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function Props({ node, ctx, issues }: { node: BlockNode; ctx: EditorCtx; issues: FlowIssue[] }) {
  const def = nodeDef(node.data.type);
  const Icon = nodeIcon(def.icon);
  const outs = outputsOf(node.data.type, node.data.config);
  const set = (p: Record<string, unknown>) => ctx.update(node.id, { config: { ...node.data.config, ...p } });
  return (
    <fieldset disabled={ctx.readOnly} className="grid gap-3">
      <div className="flex items-start gap-2.5">
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${CAT_TONE[def.category]}`}><Icon size={17} /></span>
        <div><div className="text-[14px] font-semibold text-forest-950">{def.label}</div><p className="text-[12px] leading-snug text-forest-500">{def.description}</p></div>
      </div>
      <label className="grid gap-1"><span className="text-[12px] font-semibold text-forest-700">Nome no desenho</span>
        <input className="input !rounded-lg !px-2.5 !py-1.5 !text-[13px]" maxLength={60} placeholder={def.label} value={node.data.label} onChange={(e) => ctx.update(node.id, { label: e.target.value })} /></label>
      {issues.length > 0 && <div className="grid gap-1">{issues.map((i, k) => <p key={k} className={`rounded-lg px-2.5 py-1.5 text-[12px] ${i.level === 'error' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}>{i.message}</p>)}</div>}
      {def.fields.map((f) => <Field key={f.key} f={f} type={node.data.type} config={node.data.config} set={set} opts={ctx.opts} vars={ctx.vars} />)}
      {!def.fields.length && <p className="text-[12.5px] text-forest-400">Este bloco não tem configuração.</p>}
      {outs.length > 0 && (
        <div className="rounded-xl bg-forest-50/70 p-2.5 text-[12px]">
          <div className="mb-1 font-semibold text-forest-700">Variáveis que este bloco cria</div>
          {outs.map((o) => <div key={o.key} className="flex justify-between gap-2"><code className="text-leaf-800">{`{{nodes.${node.id}.${o.key}}}`}</code><span className="truncate text-forest-400">{o.label}</span></div>)}
        </div>
      )}
      <p className="text-[11px] text-forest-300">Id do bloco: {node.id}</p>
    </fieldset>
  );
}
