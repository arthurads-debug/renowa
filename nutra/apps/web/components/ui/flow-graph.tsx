'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

export type FlowNodeKey = 'leads' | 'customers' | 'conversations' | 'tasks' | 'deals' | 'won' | 'drafts' | 'confirmed' | 'to_ship' | 'in_transit' | 'delivered' | 'received';
export interface FlowNodeData { value: number; hour: number; cents: number; extra: number }
type Group = 'entrada' | 'atendimento' | 'comercial' | 'pedido' | 'logistica' | 'financeiro';

const GROUP: Record<Group, { color: string; label: string }> = {
  entrada: { color: '#B8EC84', label: 'Entrada' },
  atendimento: { color: '#67E8F9', label: 'Atendimento' },
  comercial: { color: '#C4B5FD', label: 'Comercial' },
  pedido: { color: '#FCD34D', label: 'Pedidos' },
  logistica: { color: '#7DD3FC', label: 'Logística' },
  financeiro: { color: '#6EE7B7', label: 'Financeiro' },
};

/** Posição no desenho deitado (computador); no celular o desenho é girado (x↔y). */
const NODES: { key: FlowNodeKey; label: string; when: 'agora' | 'hoje'; group: Group; x: number; y: number }[] = [
  { key: 'leads', label: 'Novos contatos', when: 'hoje', group: 'entrada', x: 80, y: 220 },
  { key: 'conversations', label: 'Em atendimento', when: 'agora', group: 'atendimento', x: 215, y: 120 },
  { key: 'customers', label: 'Clientes novos', when: 'hoje', group: 'entrada', x: 215, y: 330 },
  { key: 'tasks', label: 'Tarefas para hoje', when: 'agora', group: 'atendimento', x: 350, y: 40 },
  { key: 'deals', label: 'Em negociação', when: 'agora', group: 'comercial', x: 360, y: 225 },
  { key: 'won', label: 'Negócios ganhos', when: 'hoje', group: 'comercial', x: 500, y: 110 },
  { key: 'drafts', label: 'Pedidos em rascunho', when: 'agora', group: 'pedido', x: 500, y: 340 },
  { key: 'confirmed', label: 'Pedidos confirmados', when: 'hoje', group: 'pedido', x: 640, y: 225 },
  { key: 'to_ship', label: 'Aguardando envio', when: 'agora', group: 'logistica', x: 775, y: 110 },
  { key: 'in_transit', label: 'A caminho', when: 'agora', group: 'logistica', x: 900, y: 300 },
  { key: 'delivered', label: 'Entregues', when: 'hoje', group: 'logistica', x: 1025, y: 150 },
  { key: 'received', label: 'Recebidos', when: 'hoje', group: 'financeiro', x: 1130, y: 330 },
];
const EDGES: [FlowNodeKey, FlowNodeKey][] = [
  ['leads', 'conversations'], ['leads', 'customers'], ['conversations', 'tasks'], ['conversations', 'deals'], ['customers', 'deals'],
  ['deals', 'won'], ['deals', 'drafts'], ['won', 'confirmed'], ['drafts', 'confirmed'], ['confirmed', 'to_ship'],
  ['to_ship', 'in_transit'], ['in_transit', 'delivered'], ['delivered', 'received'],
];
const W = 1210, H = 400;

const brl = (c: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(c / 100);
const fmt = (v: number) => new Intl.NumberFormat('pt-BR').format(v);

/**
 * Fluxo do funil no estilo de grafo: cada etapa é uma célula (o tamanho segue a quantidade),
 * e partículas correm pelas ligações quando há movimento. Os números vêm do servidor a cada atualização;
 * quando um número muda, a célula pulsa e mostra a diferença.
 */
export function FlowGraph({ data, hrefs }: { data: Record<FlowNodeKey, FlowNodeData>; hrefs: Partial<Record<FlowNodeKey, string>> }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const [vertical, setVertical] = useState(false);
  const [still, setStill] = useState(false);
  const [hover, setHover] = useState<FlowNodeKey | null>(null);
  const prev = useRef<Record<string, number> | null>(null);
  const [delta, setDelta] = useState<Partial<Record<FlowNodeKey, { d: number; n: number }>>>({});

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setVertical((e?.contentRect.width ?? 1000) < 700));
    ro.observe(el);
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setStill(mq.matches);
    const onMq = () => setStill(mq.matches);
    mq.addEventListener('change', onMq);
    return () => { ro.disconnect(); mq.removeEventListener('change', onMq); };
  }, []);

  // Pulso quando um número muda entre uma atualização e outra
  useEffect(() => {
    const cur = Object.fromEntries(NODES.map((nd) => [nd.key, data[nd.key].value]));
    if (prev.current) {
      const changed: typeof delta = {};
      for (const nd of NODES) {
        const d = cur[nd.key]! - prev.current[nd.key]!;
        if (d !== 0) changed[nd.key] = { d, n: Date.now() };
      }
      if (Object.keys(changed).length) setDelta((old) => ({ ...old, ...changed }));
    }
    prev.current = cur;
  }, [data]);

  const max = Math.max(1, ...NODES.map((nd) => data[nd.key].value));
  const pos = useMemo(() => Object.fromEntries(NODES.map((nd) => [nd.key, vertical ? { x: nd.y + 50, y: nd.x } : { x: nd.x, y: nd.y + 28 }])) as Record<FlowNodeKey, { x: number; y: number }>, [vertical]);
  const radius = (v: number) => 15 + 17 * Math.sqrt(v / max);
  const linked = (k: FlowNodeKey) => !hover || k === hover || EDGES.some(([a, b]) => (a === hover && b === k) || (b === hover && a === k));

  const path = (a: FlowNodeKey, b: FlowNodeKey) => {
    const p = pos[a], q = pos[b];
    if (vertical) { const m = (p.y + q.y) / 2; return `M${p.x},${p.y} C${p.x},${m} ${q.x},${m} ${q.x},${q.y}`; }
    const m = (p.x + q.x) / 2;
    return `M${p.x},${p.y} C${m},${p.y} ${m},${q.y} ${q.x},${q.y}`;
  };

  const vbW = vertical ? H + 100 : W, vbH = vertical ? W : H + 70;

  return (
    <div ref={box} className="flow-canvas relative overflow-hidden rounded-2xl border border-white/5 bg-[#0B1813] text-white">
      <svg viewBox={`0 0 ${vbW} ${vbH}`} className="block h-auto w-full" role="img" aria-label="Fluxo do funil: quantidade em cada etapa">
        <defs>
          <pattern id="flow-dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="rgba(255,255,255,.06)" /></pattern>
          <filter id="flow-glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="9" /></filter>
          {EDGES.map(([a, b]) => <path key={`p-${a}-${b}`} id={`flow-e-${a}-${b}`} d={path(a, b)} />)}
        </defs>
        <rect width={vbW} height={vbH} fill="url(#flow-dots)" />

        {/* Ligações */}
        {EDGES.map(([a, b]) => {
          const on = linked(a) && linked(b) && (!hover || a === hover || b === hover);
          const active = data[a].value > 0 || data[b].hour > 0;
          return <path key={`l-${a}-${b}`} d={path(a, b)} fill="none" stroke={active ? GROUP[NODES.find((n) => n.key === b)!.group].color : '#ffffff'}
            strokeOpacity={hover ? (on ? 0.55 : 0.04) : active ? 0.22 : 0.08} strokeWidth={on && hover ? 2 : 1.3} className="transition-[stroke-opacity] duration-300" />;
        })}

        {/* Células correndo pelas ligações: mais movimento na última hora = mais células */}
        {!still && EDGES.map(([a, b]) => {
          const flow = data[b].hour > 0 ? Math.min(5, 1 + Math.ceil(Math.log2(1 + data[b].hour))) : data[a].value > 0 ? 1 : 0;
          if (!flow) return null;
          const dur = data[b].hour > 0 ? 2.6 : 5.5;
          const color = GROUP[NODES.find((n) => n.key === b)!.group].color;
          const dim = hover && a !== hover && b !== hover;
          return Array.from({ length: flow }, (_, i) => (
            <circle key={`c-${a}-${b}-${i}`} r={dim ? 2 : 3} fill={color} opacity={dim ? 0.15 : 0.9}>
              <animateMotion dur={`${dur}s`} repeatCount="indefinite" begin={`${(i * dur) / flow}s`} calcMode="spline" keyTimes="0;1" keySplines="0.45 0 0.55 1">
                <mpath href={`#flow-e-${a}-${b}`} />
              </animateMotion>
              <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.15;0.85;1" dur={`${dur}s`} begin={`${(i * dur) / flow}s`} repeatCount="indefinite" />
            </circle>
          ));
        })}

        {/* Etapas */}
        {NODES.map((nd, i) => {
          const d = data[nd.key];
          const p = pos[nd.key];
          const r = radius(d.value);
          const c = GROUP[nd.group].color;
          const href = hrefs[nd.key];
          const ch = delta[nd.key];
          const empty = d.value === 0;
          const sub = nd.key === 'conversations' && d.extra ? `${fmt(d.extra)} sem resposta`
            : nd.key === 'tasks' && d.extra ? `${fmt(d.extra)} atrasada${d.extra > 1 ? 's' : ''}`
            : d.cents ? brl(d.cents) : nd.when;
          return (
            <g key={nd.key} transform={`translate(${p.x},${p.y})`} opacity={linked(nd.key) ? 1 : 0.25}
              className={`transition-opacity duration-300 ${href ? 'cursor-pointer' : ''}`}
              onMouseEnter={() => setHover(nd.key)} onMouseLeave={() => setHover(null)}
              onClick={href ? () => router.push(href) : undefined}
              role={href ? 'link' : undefined} tabIndex={href ? 0 : undefined} aria-label={`${nd.label}: ${d.value} (${nd.when})`}
              onKeyDown={href ? (e) => { if (e.key === 'Enter') router.push(href); } : undefined}
              onFocus={() => setHover(nd.key)} onBlur={() => setHover(null)}>
              <g className={still ? '' : 'flow-float'} style={{ animationDelay: `${-i * 0.7}s` }}>
                {!empty && <circle r={r + 6} fill={c} opacity={0.35} filter="url(#flow-glow)" />}
                {ch && !still && <circle key={ch.n} r={r} fill="none" stroke={c} strokeWidth={2} className="flow-ping" />}
                <circle r={r} fill={empty ? '#13241D' : c} fillOpacity={empty ? 1 : 0.16} stroke={c} strokeOpacity={empty ? 0.25 : 0.9} strokeWidth={1.5} />
                <circle r={Math.max(3, r * 0.28)} fill={c} opacity={empty ? 0.25 : 0.95} />
                <text y={-r - 10} textAnchor="middle" className="tabular-nums" fontSize={vertical ? 24 : 24} fontWeight={700} stroke="#0B1813" strokeWidth={5} paintOrder="stroke" fill={empty ? 'rgba(255,255,255,.45)' : '#fff'}>{fmt(d.value)}</text>
                <text y={r + 21} textAnchor="middle" fontSize={vertical ? 16 : 16} fontWeight={600} stroke="#0B1813" strokeWidth={5} paintOrder="stroke" fill="rgba(255,255,255,.82)">{nd.label}</text>
                <text y={r + 39} textAnchor="middle" fontSize={13.5} stroke="#0B1813" strokeWidth={4} paintOrder="stroke" fill="rgba(255,255,255,.42)">{sub}</text>
                {ch && (
                  <text key={`d-${ch.n}`} x={r + 4} y={-r + 2} fontSize={16} fontWeight={700} fill={ch.d > 0 ? '#B8EC84' : '#FCA5A5'} className="flow-delta">
                    {ch.d > 0 ? `+${ch.d}` : ch.d}
                  </text>
                )}
              </g>
            </g>
          );
        })}
      </svg>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 border-t border-white/5 px-4 py-3 text-[11px] text-white/55">
        {(Object.keys(GROUP) as Group[]).map((g) => (
          <li key={g} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: GROUP[g].color }} />{GROUP[g].label}</li>
        ))}
        <li className="ml-auto hidden text-white/35 sm:block">Tamanho = quantidade · células correndo = movimento na última hora</li>
      </ul>
    </div>
  );
}
