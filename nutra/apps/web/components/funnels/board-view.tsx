'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { NodeForm, StepIcon } from './node-form';
import { STEP, TYPES, blank, delayText, layout, reachText, removeNode, summary, updateNode, type Flow, type MediaItem, type Node, type Reach } from './model';

interface Props {
  flow: Flow; media: MediaItem[]; readOnly: boolean; problems: Set<string>; reach?: Reach | null;
  onFlow: (f: Flow) => void; onMediaAdded: (m: MediaItem) => void;
}

const CARD_W = 240;
const PAD = 40;

interface Edge { from: string; to: string; label: string | null; kind: 'next' | 'option' | 'other' | 'timeout' }
function edges(flow: Flow): Edge[] {
  const out: Edge[] = [];
  for (const n of flow.nodes) {
    if (n.type === 'question') {
      n.options.forEach((o) => {
        if (!o.next) return;
        const same = out.find((e) => e.from === n.id && e.to === o.next && e.kind === 'option'); // botões que vão para o mesmo passo: um rótulo só
        if (same) same.label = `${same.label} · ${o.label || 'opção'}`;
        else out.push({ from: n.id, to: o.next, label: o.label || 'opção', kind: 'option' });
      });
      if (n.otherNext) out.push({ from: n.id, to: n.otherNext, label: 'Outra resposta', kind: 'other' });
      if (n.timeoutNext && n.timeout) out.push({ from: n.id, to: n.timeoutNext, label: `Sem resposta ${delayText(n.timeout.amount, n.timeout.unit)}`, kind: 'timeout' });
    } else if ('next' in n && n.next) out.push({ from: n.id, to: n.next, label: null, kind: 'next' });
  }
  return out;
}

export function BoardView({ flow, media, readOnly, problems, reach, onFlow, onMediaAdded }: Props) {
  const [sel, setSel] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const refs = useRef(new Map<string, HTMLDivElement>());
  const drag = useRef<{ id: string; dx: number; dy: number; moved: boolean } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const h: Record<string, number> = {};
    refs.current.forEach((el, id) => { h[id] = el.offsetHeight; });
    if (Object.keys(h).some((k) => h[k] !== heights[k]) || Object.keys(h).length !== Object.keys(heights).length) setHeights(h);
  });

  const minX = Math.min(0, ...flow.nodes.map((n) => n.x));
  const minY = Math.min(0, ...flow.nodes.map((n) => n.y));
  const ox = PAD - minX; const oy = PAD - minY;
  const width = Math.max(900, ...flow.nodes.map((n) => n.x + ox + CARD_W + PAD));
  const height = Math.max(560, ...flow.nodes.map((n) => n.y + oy + (heights[n.id] ?? 110) + PAD));
  const byId = new Map(flow.nodes.map((n) => [n.id, n] as const));
  const selected = sel ? byId.get(sel) ?? null : null;

  const onDown = (e: React.PointerEvent, n: Node) => {
    if (readOnly || e.button !== 0) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    drag.current = { id: n.id, dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; const box = scroller.current;
    if (!d || !box) return;
    const b = box.getBoundingClientRect();
    const x = Math.round((e.clientX - b.left + box.scrollLeft - d.dx - ox) / 10) * 10;
    const y = Math.round((e.clientY - b.top + box.scrollTop - d.dy - oy) / 10) * 10;
    const n = byId.get(d.id)!;
    if (Math.abs(x - n.x) + Math.abs(y - n.y) < 4) return;
    d.moved = true;
    onFlow(updateNode(flow, d.id, { x, y }));
  };
  const onUp = (n: Node) => { const d = drag.current; drag.current = null; if (!d?.moved) setSel(n.id); };

  const add = (t: Node['type']) => {
    const box = scroller.current;
    const n = blank(t);
    n.x = Math.round(((box?.scrollLeft ?? 0) + 80 - ox) / 10) * 10; n.y = Math.round(((box?.scrollTop ?? 0) + 60 - oy) / 10) * 10;
    onFlow({ start: flow.start ?? n.id, nodes: [...flow.nodes, n] });
    setSel(n.id); setMenu(false);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
      <div className="min-w-0 space-y-2">
        {!readOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <button type="button" className="btn-secondary text-sm" onClick={() => setMenu((v) => !v)} aria-expanded={menu}>+ Passo</button>
              {menu && (
                <div className="absolute left-0 z-30 mt-2 w-64 rounded-2xl border border-forest-100 bg-white p-1.5 shadow-xl">
                  {TYPES.map((t) => (
                    <button key={t} type="button" onClick={() => add(t)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-semibold text-forest-900 hover:bg-forest-50">
                      <span className="grid h-7 w-7 place-items-center rounded-lg bg-lime-200"><StepIcon type={t} /></span>{STEP[t].label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button type="button" className="btn-secondary text-sm" onClick={() => onFlow(layout(flow))}>Organizar</button>
            <span className="text-xs text-forest-400">Arraste os cartões. Clique para editar e escolher para onde cada um segue.</span>
          </div>
        )}
        <div ref={scroller} className="relative h-[640px] overflow-auto rounded-2xl border border-forest-100 bg-[#FBFDF8]"
          style={{ backgroundImage: 'radial-gradient(rgba(68,144,79,.16) 1px, transparent 1px)', backgroundSize: '20px 20px' }}>
          <div className="relative" style={{ width, height }}>
            <svg className="pointer-events-none absolute inset-0" width={width} height={height} aria-hidden>
              <defs>
                <marker id="fn-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="#6F9A86" /></marker>
              </defs>
              {edges(flow).map((e, i, all) => {
                const a = byId.get(e.from); const b = byId.get(e.to);
                const k = all.slice(0, i).filter((o) => o.from === e.from && o.to === e.to).length; // setas repetidas entre os mesmos cartões se afastam
                if (!a || !b) return null;
                const ha = heights[a.id] ?? 100; const hb = heights[b.id] ?? 100;
                const cx1 = a.x + ox + CARD_W / 2; const by1 = a.y + oy + ha;
                const cx2 = b.x + ox + CARD_W / 2; const ty2 = b.y + oy;
                // volta para cima, ou pula cartões na mesma coluna: sai e entra pela lateral direita, sem passar por trás de outros cartões
                const back = ty2 <= by1 + 10 || (Math.abs(cx2 - cx1) < 10 && ty2 - by1 > 160);
                const x1 = back ? a.x + ox + CARD_W : cx1; const y1 = back ? a.y + oy + ha / 2 : by1;
                const x2 = back ? b.x + ox + CARD_W : cx2; const y2 = back ? b.y + oy + hb / 2 : ty2;
                const c = Math.max(40, (y2 - y1) / 2);
                const d = back
                  ? `M${x1} ${y1} C ${Math.max(x1, x2) + 90 + k * 50} ${y1}, ${Math.max(x1, x2) + 90 + k * 50} ${y2}, ${x2} ${y2}`
                  : `M${x1} ${y1} C ${x1} ${y1 + c}, ${x2} ${y2 - c}, ${x2} ${y2}`;
                const on = sel === e.from || sel === e.to;
                return (
                  <g key={i}>
                    <path d={d} fill="none" stroke={on ? '#44904F' : '#A9C4B7'} strokeWidth={on ? 2.2 : 1.6} strokeDasharray={e.kind === 'timeout' || e.kind === 'other' ? '5 4' : undefined} markerEnd="url(#fn-arrow)" />
                    {e.label && (
                      <foreignObject x={back ? Math.max(x1, x2) + 68 + k * 50 - 100 : (x1 + x2) / 2 - 100 + k * 30} y={(y1 + y2) / 2 - 12 + k * 26} width={200} height={24}>
                        <div className={`mx-auto w-fit max-w-[200px] truncate rounded-full px-2 py-0.5 text-[11px] font-semibold ${e.kind === 'option' ? 'bg-lime-200 text-forest-900' : 'bg-white text-forest-500 ring-1 ring-forest-100'}`}>{e.label}</div>
                      </foreignObject>
                    )}
                  </g>
                );
              })}
            </svg>
            {flow.nodes.map((n) => {
              const isSel = sel === n.id; const bad = problems.has(n.id);
              return (
                <div key={n.id} ref={(el) => { if (el) refs.current.set(n.id, el); else refs.current.delete(n.id); }}
                  onPointerDown={(e) => onDown(e, n)} onPointerMove={onMove} onPointerUp={() => onUp(n)}
                  className={`absolute select-none rounded-2xl border bg-white p-3 shadow-sm transition-shadow ${readOnly ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'} ${isSel ? 'border-leaf-500 shadow-lg shadow-lime-200/50' : bad ? 'border-red-300' : 'border-forest-100 hover:shadow-md'}`}
                  style={{ left: n.x + ox, top: n.y + oy, width: CARD_W, touchAction: 'none' }}>
                  {flow.start === n.id && <span className="absolute -top-2.5 left-3 rounded-full bg-leaf-600 px-2 py-px text-[10px] font-bold uppercase tracking-wide text-white">Início</span>}
                  <div className="flex items-center gap-2">
                    <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg ${n.type === 'handoff' ? 'bg-forest-900 text-lime-300' : n.type === 'question' ? 'bg-lime-300 text-forest-900' : 'bg-forest-50 text-forest-700'}`}><StepIcon type={n.type} /></span>
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-forest-400">{STEP[n.type].label}</span>
                    {reachText(reach, n.id) && <span className="ml-auto rounded-full bg-lime-100 px-1.5 py-px text-[10px] font-semibold text-forest-700">{reachText(reach, n.id)}</span>}
                  </div>
                  <p className="mt-2 line-clamp-3 text-[13px] leading-snug text-forest-800">{summary(n, media)}</p>
                  {n.type === 'question' && (
                    <div className="mt-2 flex flex-wrap gap-1">{n.options.map((o) => <span key={o.id} className="rounded-md bg-lime-100 px-1.5 py-0.5 text-[11px] font-medium text-forest-800">{o.label || '…'}</span>)}</div>
                  )}
                </div>
              );
            })}
            {flow.nodes.length === 0 && <p className="absolute inset-0 grid place-items-center text-sm text-forest-400">Use “+ Passo” para começar.</p>}
          </div>
        </div>
      </div>

      <aside className="card h-fit space-y-4 lg:sticky lg:top-20">
        {selected ? <>
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-2 font-bold text-forest-900"><StepIcon type={selected.type} />{STEP[selected.type].label}</p>
            <button type="button" className="text-sm text-forest-400 hover:text-forest-900" onClick={() => setSel(null)} aria-label="Fechar">✕</button>
          </div>
          <NodeForm node={selected} flow={flow} media={media} board readOnly={readOnly} onChange={(p) => onFlow(updateNode(flow, selected.id, p))} onFlow={onFlow} onMediaAdded={onMediaAdded} />
          {!readOnly && (
            <div className="flex items-center justify-between border-t border-forest-100 pt-3">
              {flow.start !== selected.id
                ? <button type="button" className="text-sm font-semibold text-leaf-700 hover:text-forest-900" onClick={() => onFlow({ ...flow, start: selected.id })}>Começar por este passo</button>
                : <span className="text-xs font-semibold text-leaf-700">Primeiro passo do funil</span>}
              <button type="button" className="text-sm font-semibold text-forest-400 hover:text-red-600" onClick={() => { onFlow(removeNode(flow, selected.id)); setSel(null); }}>Apagar</button>
            </div>
          )}
        </> : (
          <div className="space-y-2 text-sm text-forest-500">
            <p className="font-semibold text-forest-900">Quadro</p>
            <p>Clique num cartão para editar. Em cada passo você escolhe para onde ele segue; nas perguntas, para onde vai cada botão.</p>
            <p className="text-xs text-forest-400">Linha cheia: caminho normal ou botão. Linha tracejada: outra resposta ou sem resposta.</p>
          </div>
        )}
      </aside>
    </div>
  );
}
