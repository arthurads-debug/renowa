'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { NodeForm, StepIcon } from './node-form';
import {
  STEP, TYPES, blank, getRef, isTerminal, layout, ports, reachText, refKey, removeNode, setRef, summary, updateNode,
  type Flow, type MediaItem, type Node, type Port, type Reach, type Ref,
} from './model';

interface Props {
  flow: Flow; media: MediaItem[]; readOnly: boolean; problems: Set<string>; reach?: Reach | null;
  onFlow: (f: Flow) => void; onMediaAdded: (m: MediaItem) => void;
}

/**
 * Quadro (canvas) do funil: mover a área (arrastar o fundo ou rolar), zoom (Ctrl/⌘ + rolar, botões ou pinça),
 * encaixar na tela, minimapa e tela cheia. As ligações são puxadas de um ponto de saída até a próxima caixa;
 * soltar no vazio cria um passo novo já ligado. Clique numa seta para selecionar e apagar (✕ ou Delete).
 */
const CARD_W = 264;
const IN_Y = 26;                       // altura do ponto de entrada (meio do cabeçalho)
const START_W = 104;
const K_MIN = 0.2; const K_MAX = 1.6;
const snap = (v: number) => Math.round(v / 10) * 10;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

interface View { x: number; y: number; k: number }
interface Measure { h: number; ports: Record<string, number> }
type Gesture =
  | { type: 'pan'; sx: number; sy: number; vx: number; vy: number; moved: boolean }
  | { type: 'node'; id: string; sx: number; sy: number; nx: number; ny: number; moved: boolean }
  | { type: 'link'; ref: Ref; from: string | null; sx: number; sy: number; moved: boolean };

const tone = (t: Node['type']) => (t === 'handoff' ? 'bg-forest-900 text-lime-300' : t === 'question' || t === 'reply' ? 'bg-lime-300 text-forest-900' : 'bg-forest-50 text-forest-700');

export function BoardView({ flow, media, readOnly, problems, reach, onFlow, onMediaAdded }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<string, HTMLDivElement>());
  const gesture = useRef<Gesture | null>(null);
  const [view, setView] = useState<View>({ x: 80, y: 80, k: 1 });
  const [size, setSize] = useState({ w: 900, h: 600 });
  const [measure, setMeasure] = useState<Record<string, Measure>>({});
  const [sel, setSel] = useState<string | null>(null);
  const [edge, setEdge] = useState<string | null>(null);
  const [link, setLink] = useState<{ ref: Ref; from: { x: number; y: number }; to: { x: number; y: number }; over: string | null } | null>(null);
  const [drop, setDrop] = useState<{ ref: Ref; x: number; y: number; sx: number; sy: number } | null>(null);
  const [menu, setMenu] = useState(false);
  const [full, setFull] = useState(false);
  const fitted = useRef(false);

  const byId = new Map(flow.nodes.map((n) => [n.id, n] as const));
  const selected = sel ? byId.get(sel) ?? null : null;
  const hOf = (id: string) => measure[id]?.h ?? 120;

  // posição do "Início" (à esquerda do primeiro passo)
  const first = flow.start ? byId.get(flow.start) : undefined;
  const minX = flow.nodes.length ? Math.min(...flow.nodes.map((n) => n.x)) : 0;
  const minY = flow.nodes.length ? Math.min(...flow.nodes.map((n) => n.y)) : 0;
  const startPos = first ? { x: first.x - START_W - 70, y: first.y + IN_Y - 16 } : flow.nodes.length ? { x: minX - START_W - 70, y: minY } : { x: 0, y: 0 };

  // tamanho e medidas das caixas (altura e altura de cada ponto de saída)
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el); setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [full]);
  useLayoutEffect(() => {
    const next: Record<string, Measure> = {};
    let changed = false;
    cards.current.forEach((el, id) => {
      const top = el.getBoundingClientRect().top;
      const k = view.k || 1;
      const m: Measure = { h: el.offsetHeight, ports: {} };
      el.querySelectorAll<HTMLElement>('[data-port]').forEach((p) => { const r = p.getBoundingClientRect(); m.ports[p.dataset.port!] = Math.round((r.top + r.height / 2 - top) / k); });
      next[id] = m;
      const old = measure[id];
      if (!old || old.h !== m.h || Object.keys(m.ports).some((key) => old.ports[key] !== m.ports[key]) || Object.keys(old.ports).length !== Object.keys(m.ports).length) changed = true;
    });
    if (changed || Object.keys(next).length !== Object.keys(measure).length) setMeasure(next);
  });

  const toWorld = useCallback((cx: number, cy: number) => {
    const r = box.current!.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k };
  }, [view]);

  const bounds = useCallback(() => {
    if (!flow.nodes.length) return null;
    const xs = flow.nodes.map((n) => n.x); const ys = flow.nodes.map((n) => n.y);
    const x0 = Math.min(...xs, startPos.x); const y0 = Math.min(...ys, startPos.y);
    const x1 = Math.max(...flow.nodes.map((n) => n.x + CARD_W)); const y1 = Math.max(...flow.nodes.map((n) => n.y + hOf(n.id)));
    return { x0, y0, x1, y1 };
  }, [flow.nodes, startPos.x, startPos.y, measure]);

  const fit = useCallback(() => {
    const b = bounds(); const el = box.current;
    if (!el) return;
    if (!b) { setView({ x: 80, y: 80, k: 1 }); return; }
    const pad = 60; const w = el.clientWidth; const h = el.clientHeight;
    const k = clamp(Math.min((w - pad * 2) / (b.x1 - b.x0), (h - pad * 2) / (b.y1 - b.y0), 1.1), K_MIN, K_MAX);
    // no celular o funil inteiro ficaria ilegível: começa pelo primeiro passo, em tamanho de leitura
    if (w < 640 && k < 0.7) { setView({ k: 0.7, x: 24 - b.x0 * 0.7, y: 84 - b.y0 * 0.7 }); return; }
    setView({ k, x: (w - (b.x1 - b.x0) * k) / 2 - b.x0 * k, y: Math.max(pad, (h - (b.y1 - b.y0) * k) / 2) - b.y0 * k });
  }, [bounds]);

  useEffect(() => {                                    // encaixa na primeira vez, depois de medir as caixas
    if (fitted.current || size.w < 50) return;
    if (flow.nodes.length && Object.keys(measure).length < flow.nodes.length) return;
    fitted.current = true; fit();
  }, [measure, size, fit, flow.nodes.length]);
  useEffect(() => { fitted.current = false; }, [full]);

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    setView((v) => {
      const k = clamp(v.k * factor, K_MIN, K_MAX);
      const px = cx ?? size.w / 2; const py = cy ?? size.h / 2;
      return { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
    });
  }, [size]);

  // rolar move a área; Ctrl/⌘ + rolar (ou pinça no trackpad) dá zoom no ponto do cursor
  useEffect(() => {
    const el = box.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('[data-scroll]')) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) { const r = el.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top); }
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt, full]);

  // ---------------------------------------------------------------------------------------------
  // Gestos: arrastar o fundo (mover), arrastar caixa (posição), puxar seta de um ponto de saída
  // ---------------------------------------------------------------------------------------------
  const portPoint = (r: Ref): { x: number; y: number } => {
    if (r.kind === 'start') return { x: startPos.x + START_W, y: startPos.y + 16 };
    const n = byId.get(r.node)!;
    const y = measure[n.id]?.ports[refKey(r)] ?? hOf(n.id) / 2;
    return { x: n.x + CARD_W, y: n.y + y };
  };

  const begin = (e: React.PointerEvent, g: Gesture) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    gesture.current = g;
    setDrop(null); setMenu(false);
    const move = (ev: PointerEvent) => {
      const cur = gesture.current; if (!cur) return;
      const dx = ev.clientX - cur.sx; const dy = ev.clientY - cur.sy;
      if (!cur.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      cur.moved = true;
      if (cur.type === 'pan') setView((v) => ({ ...v, x: cur.vx + dx, y: cur.vy + dy }));
      else if (cur.type === 'node') {
        const n = flowRef.current.nodes.find((x) => x.id === cur.id); if (!n) return;
        const x = snap(cur.nx + dx / view.k); const y = snap(cur.ny + dy / view.k);
        if (x !== n.x || y !== n.y) onFlow(updateNode(flowRef.current, cur.id, { x, y }));
      } else {
        const hit = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-node]');
        const over = hit && hit.dataset.node !== cur.from ? hit.dataset.node! : null;
        setLink((l) => (l ? { ...l, to: toWorld(ev.clientX, ev.clientY), over } : l));
      }
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      const cur = gesture.current; gesture.current = null;
      if (!cur) return;
      if (cur.type === 'pan' && !cur.moved) { setSel(null); setEdge(null); }
      if (cur.type === 'node' && !cur.moved) { setSel(cur.id); setEdge(null); }
      if (cur.type === 'link') {
        setLink(null);
        if (!cur.moved) {                                      // clique num ponto livre: escolher o próximo passo
          if (getRef(flowRef.current, cur.ref)) return;
          const a = portPoint(cur.ref);
          setDrop({ ref: cur.ref, x: snap(a.x + 70), y: snap(a.y - IN_Y), sx: a.x * view.k + view.x + 16, sy: a.y * view.k + view.y - 20 });
          return;
        }
        const hit = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-node]');
        const target = hit?.dataset.node;
        if (target && target !== cur.from) { onFlow(setRef(flowRef.current, cur.ref, target)); setEdge(refKey(cur.ref)); return; }
        if (target) return;                                    // soltou na própria caixa: nada muda
        const inside = box.current?.contains(document.elementFromPoint(ev.clientX, ev.clientY));
        if (!inside) return;
        const r = box.current!.getBoundingClientRect();
        const w = toWorld(ev.clientX, ev.clientY);
        setDrop({ ref: cur.ref, x: snap(w.x + 30), y: snap(w.y - IN_Y), sx: ev.clientX - r.left, sy: ev.clientY - r.top });
      }
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    if (g.type === 'link') { const p = portPoint(g.ref); setLink({ ref: g.ref, from: p, to: p, over: null }); }
  };
  const flowRef = useRef(flow); flowRef.current = flow;

  const createAt = (type: Node['type'], at: { x: number; y: number }, from: Ref | null) => {
    const n = blank(type); n.x = at.x; n.y = at.y;
    let f: Flow = { ...flow, nodes: [...flow.nodes, n] };
    if (from) f = setRef(f, from, n.id);
    if (!f.start) f = { ...f, start: n.id };
    onFlow(f); setSel(n.id); setDrop(null); setMenu(false);
  };
  const addCenter = (type: Node['type']) => {
    const c = { x: snap((size.w / 2 - view.x) / view.k - CARD_W / 2), y: snap((size.h / 2 - view.y) / view.k - 60) };
    createAt(type, c, null);
  };

  const removeEdge = (key: string) => {
    const all = [{ ref: { kind: 'start' } as Ref, target: flow.start }, ...flow.nodes.flatMap((n) => ports(n))];
    const p = all.find((x) => refKey(x.ref) === key);
    if (p) onFlow(setRef(flow, p.ref, null));
    setEdge(null);
  };

  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'Escape') { setSel(null); setEdge(null); setDrop(null); setMenu(false); if (full) setFull(false); return; }
    if (readOnly) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (edge) { e.preventDefault(); removeEdge(edge); }
      else if (sel) { e.preventDefault(); onFlow(removeNode(flow, sel)); setSel(null); }
    }
  };

  // ---------------------------------------------------------------------------------------------
  // Desenho
  // ---------------------------------------------------------------------------------------------
  interface Wire { key: string; ref: Ref; from: string | null; to: string; tone: Port['tone'] }
  const wires: Wire[] = [];
  if (flow.start && byId.has(flow.start)) wires.push({ key: 'start', ref: { kind: 'start' }, from: null, to: flow.start, tone: 'next' });
  for (const n of flow.nodes) for (const p of ports(n)) if (p.target && byId.has(p.target)) wires.push({ key: refKey(p.ref), ref: p.ref, from: n.id, to: p.target, tone: p.tone });

  const path = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const back = b.x < a.x + 30;
    const dx = back ? Math.max(120, Math.abs(b.y - a.y) / 3) : Math.max(50, (b.x - a.x) / 2);
    return `M${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
  };
  const b = bounds();
  const svgBox = { x: (b ? Math.min(b.x0, startPos.x) : 0) - 3000, y: (b ? b.y0 : 0) - 3000, w: (b ? b.x1 - b.x0 : 0) + 6000, h: (b ? b.y1 - b.y0 : 0) + 6000 };
  const edgeMid = edge ? (() => {
    const w = wires.find((x) => x.key === edge); if (!w) return null;
    const a = portPoint(w.ref); const t = byId.get(w.to)!; const z = { x: t.x, y: t.y + IN_Y };
    return { x: (a.x + z.x) / 2, y: (a.y + z.y) / 2 };
  })() : null;

  // minimapa
  const MM = { w: 196, h: 128 };
  const vw = { x: -view.x / view.k, y: -view.y / view.k, w: size.w / view.k, h: size.h / view.k };
  const mb = b ? { x0: Math.min(b.x0, vw.x), y0: Math.min(b.y0, vw.y), x1: Math.max(b.x1, vw.x + vw.w), y1: Math.max(b.y1, vw.y + vw.h) } : null;
  const ms = mb ? Math.min(MM.w / (mb.x1 - mb.x0), MM.h / (mb.y1 - mb.y0)) : 1;
  const miniJump = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!mb) return;
    const r = e.currentTarget.getBoundingClientRect();
    const wx = mb.x0 + (e.clientX - r.left) / ms; const wy = mb.y0 + (e.clientY - r.top) / ms;
    setView((v) => ({ ...v, x: size.w / 2 - wx * v.k, y: size.h / 2 - wy * v.k }));
  };

  const card = (n: Node) => {
    const isSel = sel === n.id; const bad = problems.has(n.id);
    const ps = ports(n);
    const many = n.type === 'question' || n.type === 'reply';
    const isTarget = link?.over === n.id;
    const typing = (n.type === 'text' || n.type === 'media' || n.type === 'question') && n.typing > 0 ? n.typing : 0;
    const m = n.type === 'media' ? media.find((x) => x.id === n.mediaId) : undefined;
    return (
      <div key={n.id} data-node={n.id} ref={(el) => { if (el) cards.current.set(n.id, el); else cards.current.delete(n.id); }}
        onPointerDown={(e) => begin(e, { type: 'node', id: n.id, sx: e.clientX, sy: e.clientY, nx: n.x, ny: n.y, moved: false })}
        className={`absolute rounded-2xl border bg-white p-3 shadow-sm transition-shadow ${readOnly ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'} ${isTarget ? 'border-leaf-500 ring-4 ring-lime-300/70' : isSel ? 'border-leaf-500 shadow-lg shadow-lime-200/60' : bad ? 'border-red-300' : 'border-forest-100 hover:shadow-md'}`}
        style={{ left: n.x, top: n.y, width: CARD_W, touchAction: 'none' }}>
        {/* entrada */}
        <span className={`absolute -left-[7px] h-3.5 w-3.5 rounded-full border-2 bg-white ${isTarget ? 'border-leaf-600 bg-lime-300' : 'border-forest-300'}`} style={{ top: IN_Y - 7 }} aria-hidden />
        <div className="flex items-center gap-2">
          <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg ${tone(n.type)}`}><StepIcon type={n.type} /></span>
          <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-forest-400">{STEP[n.type].label}</span>
          {reachText(reach, n.id) && <span className="ml-auto shrink-0 rounded-full bg-lime-100 px-1.5 py-px text-[10px] font-semibold text-forest-700">{reachText(reach, n.id)}</span>}
        </div>
        <p className="mt-2 line-clamp-3 text-[13px] leading-snug text-forest-800">{summary(n, media)}</p>
        {typing > 0 && (
          <p className="mt-1.5 inline-flex rounded-full bg-forest-50 px-2 py-0.5 text-[11px] font-medium text-forest-600">
            “digitando…” {typing} s {m?.kind === 'audio' ? 'antes do áudio' : 'antes'}
          </p>
        )}
        {many && (
          <div className="mt-2.5 space-y-1">
            {ps.map((p) => (
              <div key={refKey(p.ref)} data-port={refKey(p.ref)} className="relative flex items-center justify-end">
                <span className={`max-w-full truncate rounded-md px-1.5 py-0.5 text-[11px] font-medium ${p.tone === 'option' ? 'bg-lime-100 text-forest-800' : p.tone === 'next' ? 'bg-forest-50 text-forest-700' : 'bg-white text-forest-500 ring-1 ring-forest-100'}`}>{p.label}</span>
                <PortDot p={p} readOnly={readOnly} className="-right-[19px] top-1/2 -translate-y-1/2" onDown={(e) => begin(e, { type: 'link', ref: p.ref, from: n.id, sx: e.clientX, sy: e.clientY, moved: false })} />
              </div>
            ))}
          </div>
        )}
        {!many && ps[0] && (
          <PortDot p={ps[0]} readOnly={readOnly} className="-right-[7px] top-1/2 -translate-y-1/2" onDown={(e) => begin(e, { type: 'link', ref: ps[0]!.ref, from: n.id, sx: e.clientX, sy: e.clientY, moved: false })} />
        )}
      </div>
    );
  };

  const canvas = (
    <div ref={box} tabIndex={0} onKeyDown={onKey} aria-label="Quadro do funil"
      onScroll={(e) => { e.currentTarget.scrollTop = 0; e.currentTarget.scrollLeft = 0; }}   // foco num botão não pode rolar o quadro
      onPointerDown={(e) => begin(e, { type: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false })}
      className={`relative select-none overflow-clip rounded-2xl border border-forest-100 bg-[#FBFDF8] outline-none focus-visible:ring-2 focus-visible:ring-lime-300 ${full ? 'h-full' : 'h-[72vh] min-h-[520px]'}`}
      style={{ backgroundImage: 'radial-gradient(rgba(68,144,79,.18) 1px, transparent 1px)', backgroundSize: `${20 * view.k}px ${20 * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px`, touchAction: 'none' }}>
      <div className="absolute left-0 top-0 select-none" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, transformOrigin: '0 0' }}>
        <svg className="pointer-events-none absolute overflow-visible" style={{ left: svgBox.x, top: svgBox.y, width: svgBox.w, height: svgBox.h }} aria-hidden>
          <defs>
            <marker id="fn-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="#8DB3A0" /></marker>
            <marker id="fn-arrow-on" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="#44904F" /></marker>
          </defs>
          <g transform={`translate(${-svgBox.x} ${-svgBox.y})`}>
            {wires.map((w) => {
              const a = portPoint(w.ref); const t = byId.get(w.to)!;
              const d = path(a, { x: t.x - 4, y: t.y + IN_Y });
              const on = edge === w.key || sel === w.from || sel === w.to;
              return (
                <g key={w.key}>
                  <path d={d} fill="none" stroke="transparent" strokeWidth={16} style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                    onPointerDown={(e) => { e.stopPropagation(); setEdge(w.key); setSel(null); box.current?.focus(); }} />
                  <path d={d} fill="none" stroke={edge === w.key ? '#2F6B3A' : on ? '#44904F' : '#A9C4B7'} strokeWidth={edge === w.key ? 2.8 : on ? 2.2 : 1.7}
                    strokeDasharray={w.tone === 'other' || w.tone === 'timeout' ? '6 5' : undefined} markerEnd={`url(#${on || edge === w.key ? 'fn-arrow-on' : 'fn-arrow'})`} />
                </g>
              );
            })}
            {link && <path d={path(link.from, link.over ? { x: byId.get(link.over)!.x - 4, y: byId.get(link.over)!.y + IN_Y } : link.to)} fill="none" stroke="#44904F" strokeWidth={2.2} strokeDasharray="4 4" markerEnd="url(#fn-arrow-on)" />}
          </g>
        </svg>

        {/* Início */}
        <div className="absolute flex h-8 items-center gap-1.5 rounded-full bg-forest-900 pl-3 pr-4 text-xs font-bold uppercase tracking-wide text-lime-300 shadow-sm"
          style={{ left: startPos.x, top: startPos.y, width: START_W }} onPointerDown={(e) => e.stopPropagation()}>
          <span className="h-2 w-2 rounded-full bg-lime-300" /> Início
          <PortDot p={{ ref: { kind: 'start' }, label: null, tone: 'next', target: flow.start }} readOnly={readOnly} className="-right-[7px] top-1/2 -translate-y-1/2"
            onDown={(e) => begin(e, { type: 'link', ref: { kind: 'start' }, from: null, sx: e.clientX, sy: e.clientY, moved: false })} />
        </div>

        {flow.nodes.map(card)}

        {edgeMid && !readOnly && (
          <button type="button" aria-label="Apagar ligação" title="Apagar ligação (Delete)" onPointerDown={(e) => e.stopPropagation()} onClick={() => removeEdge(edge!)}
            className="absolute grid h-7 w-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-red-200 bg-white text-sm font-bold text-red-600 shadow-md hover:bg-red-50"
            style={{ left: edgeMid.x, top: edgeMid.y }}>✕</button>
        )}
      </div>

      {/* barra de ferramentas */}
      <div className="absolute left-3 top-3 flex flex-wrap items-center gap-2" onPointerDown={(e) => e.stopPropagation()}>
        {!readOnly && (
          <div className="relative">
            <button type="button" className="btn text-sm shadow-sm" onClick={() => setMenu((v) => !v)} aria-expanded={menu}>+ Passo</button>
            {menu && <StepMenu onPick={addCenter} className="left-0 top-full mt-2" />}
          </div>
        )}
        {!readOnly && <button type="button" className="btn-secondary bg-white text-sm shadow-sm" onClick={() => { onFlow(layout(flow)); fitted.current = false; setMeasure({ ...measure }); }}>Organizar</button>}
      </div>
      {flow.nodes.length === 0 && <p className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-forest-400">Use “+ Passo” para começar.</p>}

      {/* soltou a seta no vazio: criar o próximo passo ali */}
      {drop && (
        <div className="absolute z-20" style={{ left: clamp(drop.sx, 8, size.w - 270), top: clamp(drop.sy, 8, size.h - 360) }} onPointerDown={(e) => e.stopPropagation()}>
          <StepMenu title="Criar o próximo passo aqui" onPick={(t) => createAt(t, { x: drop.x, y: drop.y }, drop.ref)} onClose={() => setDrop(null)} />
        </div>
      )}

      {/* zoom */}
      <div className="absolute bottom-3 left-3 flex items-center gap-1 rounded-xl border border-forest-100 bg-white/95 p-1 shadow-sm backdrop-blur" onPointerDown={(e) => e.stopPropagation()}>
        <ToolBtn label="Diminuir zoom" onClick={() => zoomAt(1 / 1.2)}>−</ToolBtn>
        <button type="button" className="w-12 rounded-lg py-1 text-xs font-semibold tabular-nums text-forest-700 hover:bg-forest-50" title="Zoom 100%" onClick={() => setView((v) => ({ ...v, k: 1, x: size.w / 2 - ((size.w / 2 - v.x) / v.k), y: size.h / 2 - ((size.h / 2 - v.y) / v.k) }))}>{Math.round(view.k * 100)}%</button>
        <ToolBtn label="Aumentar zoom" onClick={() => zoomAt(1.2)}>+</ToolBtn>
        <span className="mx-0.5 h-5 w-px bg-forest-100" />
        <ToolBtn label="Encaixar o funil na tela" onClick={fit}>
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
        </ToolBtn>
        <ToolBtn label={full ? 'Sair da tela cheia' : 'Tela cheia'} onClick={() => setFull((v) => !v)}>
          {full
            ? <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></svg>
            : <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M9 9l-4-4M15 9l4-4M9 15l-4 4M15 15l4 4" /></svg>}
        </ToolBtn>
      </div>

      {/* minimapa */}
      {mb && size.w > 640 && (
        <div className="absolute bottom-3 right-3 overflow-hidden rounded-xl border border-forest-100 bg-white/95 shadow-sm backdrop-blur" onPointerDown={(e) => e.stopPropagation()}>
          <svg width={MM.w} height={MM.h} className="block cursor-pointer" aria-label="Minimapa"
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); miniJump(e); }} onPointerMove={(e) => { if (e.buttons === 1) miniJump(e); }}>
            {flow.nodes.map((n) => (
              <rect key={n.id} x={(n.x - mb.x0) * ms} y={(n.y - mb.y0) * ms} width={CARD_W * ms} height={hOf(n.id) * ms} rx={3}
                fill={sel === n.id ? '#44904F' : n.type === 'question' || n.type === 'reply' ? '#C8EC6C' : n.type === 'handoff' ? '#173B2A' : '#D6E4DC'} />
            ))}
            <rect x={(vw.x - mb.x0) * ms} y={(vw.y - mb.y0) * ms} width={vw.w * ms} height={vw.h * ms} fill="rgba(200,236,108,.12)" stroke="#44904F" strokeWidth={1.2} rx={2} />
          </svg>
        </div>
      )}
    </div>
  );

  const panel = (
    <aside data-scroll className={`card space-y-4 ${full ? 'h-full overflow-y-auto' : 'h-fit xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto'}`}>
      {selected ? <>
        <div className="flex items-center justify-between gap-2">
          <p className="flex items-center gap-2 font-bold text-forest-900"><StepIcon type={selected.type} />{STEP[selected.type].label}</p>
          <button type="button" className="text-sm text-forest-400 hover:text-forest-900" onClick={() => setSel(null)} aria-label="Fechar">✕</button>
        </div>
        <NodeForm key={selected.id} node={selected} flow={flow} media={media} board readOnly={readOnly} onChange={(p) => onFlow(updateNode(flow, selected.id, p))} onFlow={onFlow} onMediaAdded={onMediaAdded} />
        {!readOnly && (
          <div className="flex items-center justify-between border-t border-forest-100 pt-3">
            {flow.start !== selected.id
              ? <button type="button" className="text-sm font-semibold text-leaf-700 hover:text-forest-900" onClick={() => onFlow({ ...flow, start: selected.id })}>Começar por este passo</button>
              : <span className="text-xs font-semibold text-leaf-700">Primeiro passo do funil</span>}
            <button type="button" className="text-sm font-semibold text-forest-400 hover:text-red-600" onClick={() => { onFlow(removeNode(flow, selected.id)); setSel(null); }}>Apagar passo</button>
          </div>
        )}
      </> : (
        <div className="space-y-3 text-sm text-forest-500">
          <p className="font-semibold text-forest-900">Como montar</p>
          <ul className="space-y-2">
            <li><b className="text-forest-800">Ligar:</b> puxe a seta do ponto ● à direita de uma caixa até a próxima. Soltou no vazio? Escolha o passo novo e ele já nasce ligado.</li>
            <li><b className="text-forest-800">Ramos:</b> perguntas têm um ponto por botão; “Aguardar resposta” tem um por palavra, “respondeu” e “sem resposta”.</li>
            <li><b className="text-forest-800">Desligar:</b> clique na seta e use ✕ (ou Delete).</li>
            <li><b className="text-forest-800">Mover:</b> arraste o fundo ou role; Ctrl/⌘ + rolar dá zoom.</li>
          </ul>
          <p className="text-xs text-forest-400">O funil segue as setas, não a ordem em que as caixas foram criadas. Linha tracejada: outra resposta ou sem resposta.</p>
        </div>
      )}
    </aside>
  );

  // tela cheia vai direto no <body>: dentro da página, um ancestral com transform prenderia o "fixed" à área do conteúdo
  if (full && typeof document !== 'undefined') {
    return createPortal(
      <div className="fixed inset-0 z-[60] grid grid-cols-1 gap-3 bg-[#F4F8F1] p-3 lg:grid-cols-[1fr_380px]" role="dialog" aria-modal="true" aria-label="Quadro do funil em tela cheia">
        <div className="min-h-0 min-w-0">{canvas}</div>
        {panel}
      </div>, document.body);
  }
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
      <div className="min-w-0">{canvas}</div>
      {panel}
    </div>
  );
}

function PortDot({ p, readOnly, className, onDown }: { p: Port; readOnly: boolean; className: string; onDown: (e: React.PointerEvent) => void }) {
  const linked = !!p.target;
  return (
    <span role={readOnly ? undefined : 'button'} aria-label={readOnly ? undefined : `Puxar ligação${p.label ? ` de “${p.label}”` : ''}`}
      title={readOnly ? undefined : linked ? 'Arraste para ligar a outro passo' : 'Arraste até o próximo passo'}
      onPointerDown={(e) => { if (readOnly) return; onDown(e); }}
      className={`absolute z-10 grid h-3.5 w-3.5 place-items-center rounded-full border-2 transition ${readOnly ? '' : 'cursor-crosshair hover:scale-150'} ${linked ? 'border-leaf-600 bg-leaf-500' : 'border-leaf-500 bg-white'} ${className}`} />
  );
}

function ToolBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-label={label} title={label} onClick={onClick} className="grid h-8 w-8 place-items-center rounded-lg text-base font-semibold text-forest-700 hover:bg-forest-50">{children}</button>;
}

function StepMenu({ onPick, onClose, title, exclude = [], className = '' }: { onPick: (t: Node['type']) => void; onClose?: () => void; title?: string; exclude?: Node['type'][]; className?: string }) {
  return (
    <div className={`absolute z-30 w-64 rounded-2xl border border-forest-100 bg-white p-1.5 shadow-xl ${className}`}>
      {title && (
        <div className="flex items-center justify-between px-3 pb-1 pt-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-forest-400">{title}</p>
          {onClose && <button type="button" className="text-xs text-forest-400 hover:text-forest-900" onClick={onClose} aria-label="Fechar">✕</button>}
        </div>
      )}
      {TYPES.filter((t) => !exclude.includes(t)).map((t) => (
        <button key={t} type="button" onClick={() => onPick(t)} className="flex w-full items-start gap-3 rounded-xl px-3 py-2 text-left hover:bg-forest-50">
          <span className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg ${isTerminal(t) ? 'bg-forest-900 text-lime-300' : 'bg-lime-200 text-forest-900'}`}><StepIcon type={t} /></span>
          <span><span className="block text-sm font-semibold text-forest-900">{STEP[t].label}</span><span className="block text-xs text-forest-400">{STEP[t].hint}</span></span>
        </button>
      ))}
    </div>
  );
}
