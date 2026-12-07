'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

export type FlowNodeKey = 'leads' | 'customers' | 'conversations' | 'tasks' | 'deals' | 'won' | 'drafts' | 'confirmed' | 'to_ship' | 'in_transit' | 'delivered' | 'received';
export interface FlowNodeData { value: number; hour: number; cents: number; extra: number }

/**
 * Desenho: uma espinha central da esquerda para a direita (contato → dinheiro recebido) com os desvios
 * acima e abaixo. Coluna = posição no caminho (0..7; 2,5 = entre negociação e pedido); linha: -1 acima, 0 espinha, 1 abaixo.
 * No celular o desenho gira: a espinha desce pelo meio e os desvios ficam dos lados.
 */
const NODES: { key: FlowNodeKey; label: string; when: 'agora' | 'hoje'; col: number; row: -1 | 0 | 1 }[] = [
  { key: 'leads', label: 'Novos contatos', when: 'hoje', col: 0, row: 0 },
  { key: 'conversations', label: 'Em atendimento', when: 'agora', col: 1, row: 0 },
  { key: 'tasks', label: 'Tarefas', when: 'agora', col: 1, row: -1 },
  { key: 'customers', label: 'Clientes novos', when: 'hoje', col: 1, row: 1 },
  { key: 'deals', label: 'Em negociação', when: 'agora', col: 2, row: 0 },
  { key: 'won', label: 'Ganhos', when: 'hoje', col: 2.5, row: -1 },
  { key: 'drafts', label: 'Rascunhos', when: 'agora', col: 2.5, row: 1 },
  { key: 'confirmed', label: 'Confirmados', when: 'hoje', col: 3, row: 0 },
  { key: 'to_ship', label: 'Aguardando envio', when: 'agora', col: 4, row: 0 },
  { key: 'in_transit', label: 'A caminho', when: 'agora', col: 5, row: 0 },
  { key: 'delivered', label: 'Entregues', when: 'hoje', col: 6, row: 0 },
  { key: 'received', label: 'Recebidos', when: 'hoje', col: 7, row: 0 },
];
const EDGES: [FlowNodeKey, FlowNodeKey][] = [
  ['leads', 'conversations'], ['leads', 'customers'], ['conversations', 'tasks'], ['conversations', 'deals'], ['customers', 'deals'],
  ['deals', 'won'], ['deals', 'drafts'], ['won', 'confirmed'], ['drafts', 'confirmed'], ['confirmed', 'to_ship'],
  ['to_ship', 'in_transit'], ['in_transit', 'delivered'], ['delivered', 'received'],
];
/** Fases do caminho, alinhadas às colunas (faixa de cima do desenho). */
const PHASES: { label: string; from: number; to: number }[] = [
  { label: 'Entrada', from: 0, to: 0 }, { label: 'Atendimento', from: 1, to: 1 }, { label: 'Comercial', from: 2, to: 2.5 },
  { label: 'Pedidos', from: 3, to: 3 }, { label: 'Logística', from: 4, to: 6 }, { label: 'Financeiro', from: 7, to: 7 },
];

// Cor: rampa da marca, do verde-folha no início ao lima no dinheiro recebido
const RAMP = ['#80C288', '#91CD89', '#9EDC5E', '#A9E26E', '#B2E679', '#B8EC84', '#C4F096', '#CFF5A8'];
const ramp = (col: number) => RAMP[Math.floor(col)]!;
const BG = '#0A1712';

// Geometria (desenho deitado)
const CW = 134;                     // largura de cada coluna (célula + nome)
const STEP = 154, PADX = 20;        // distância entre colunas
const ROWY = { [-1]: 156, 0: 306, 1: 456 } as const;
const W = PADX * 2 + STEP * 7 + CW, H = 540;
// Desenho em pé (celular)
const VSTEP = 152, VCOLX = { [-1]: 84, 0: 240, 1: 396 } as const, VW = 480, VTOP = 70;
const VH = VTOP + VSTEP * 8 + 90;
/** Célula cresce com a quantidade (área proporcional). */
const R_MIN = 15, R_ADD = 17;
/** Em pé há espaço: o desvio entre negociação e pedido ganha uma linha própria. */
const vrow = (col: number) => (col === 2.5 ? 3 : col > 2.5 ? col + 1 : col);

const brl = (c: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(c / 100);
const fmt = (v: number) => new Intl.NumberFormat('pt-BR').format(v);

/**
 * Fluxo do funil ao vivo: cada etapa é uma célula que cresce com a quantidade,
 * e pontos de luz correm pelas ligações quando houve movimento na última hora.
 * Quando um número muda entre uma atualização e outra, a célula pulsa e mostra a diferença.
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
    const ro = new ResizeObserver(([e]) => setVertical((e?.contentRect.width ?? 1000) < 760));
    ro.observe(el);
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setStill(mq.matches);
    const onMq = () => setStill(mq.matches);
    mq.addEventListener('change', onMq);
    return () => { ro.disconnect(); mq.removeEventListener('change', onMq); };
  }, []);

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
  const node = (k: FlowNodeKey) => NODES.find((n) => n.key === k)!;
  // centro de cada célula
  const pos = useMemo(() => Object.fromEntries(NODES.map((nd) => [nd.key, vertical
    ? { x: VCOLX[nd.row], y: VTOP + vrow(nd.col) * VSTEP }
    : { x: PADX + CW / 2 + nd.col * STEP, y: ROWY[nd.row] }])) as Record<FlowNodeKey, { x: number; y: number }>, [vertical]);
  const linked = (k: FlowNodeKey) => !hover || k === hover || EDGES.some(([a, b]) => (a === hover && b === k) || (b === hover && a === k));

  /** Ligação: curva suave de centro a centro (as células ficam por cima). */
  const path = (a: FlowNodeKey, b: FlowNodeKey) => {
    const p = pos[a], q = pos[b];
    if (vertical) { const m = (p.y + q.y) / 2; return `M${p.x},${p.y} C${p.x},${m} ${q.x},${m} ${q.x},${q.y}`; }
    const m = (p.x + q.x) / 2;
    return `M${p.x},${p.y} C${m},${p.y} ${m},${q.y} ${q.x},${q.y}`;
  };
  const radius = (v: number) => R_MIN + R_ADD * Math.sqrt(v / max);

  const vbW = vertical ? VW : W, vbH = vertical ? VH : H;
  const color = (k: FlowNodeKey) => ramp(node(k).col);

  return (
    <div ref={box} className="flow-canvas relative overflow-hidden rounded-2xl border border-lime-300/10 text-white"
      style={{ background: `radial-gradient(120% 90% at 10% 0%, #17352B 0%, ${BG} 55%), ${BG}` }}>
      <div className="relative flex items-center justify-between gap-3 px-5 pt-4">
        <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-lime-200/80">
          <span className="relative flex h-2 w-2">
            {!still && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-lime-300 opacity-60" />}
            <span className="relative inline-flex h-2 w-2 rounded-full bg-lime-300" />
          </span>
          Fluxo ao vivo
        </p>
        <p className="hidden text-[11px] text-white/40 sm:block">Tamanho da célula = quantidade · luz correndo = movimento na última hora</p>
      </div>
      <svg viewBox={`0 0 ${vbW} ${vbH}`} className="block h-auto w-full" role="img" aria-label="Fluxo do funil: quantidade em cada etapa">
        <defs>
          <pattern id="flow-grid" width="28" height="28" patternUnits="userSpaceOnUse">
            <path d="M28 0H0V28" fill="none" stroke="rgba(207,245,168,.045)" strokeWidth="1" />
          </pattern>
          <radialGradient id="flow-fade" cx="50%" cy="50%" r="65%">
            <stop offset="0%" stopColor="#fff" stopOpacity="1" /><stop offset="100%" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
          <mask id="flow-mask"><rect width={vbW} height={vbH} fill="url(#flow-fade)" /></mask>
          <radialGradient id="flow-cell" cx="38%" cy="32%" r="75%">
            <stop offset="0%" stopColor="#fff" stopOpacity=".22" /><stop offset="100%" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
          <filter id="flow-glow" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="9" /></filter>
          {EDGES.map(([a, b]) => <path key={`p-${a}-${b}`} id={`flow-e-${a}-${b}`} d={path(a, b)} />)}
        </defs>
        <rect width={vbW} height={vbH} fill="url(#flow-grid)" mask="url(#flow-mask)" />

        {/* Fases: faixa fina em cima (deitado) ou na lateral (em pé) */}
        {!vertical && PHASES.map((ph) => {
          const x1 = PADX + ph.from * STEP, x2 = PADX + ph.to * STEP + CW;
          return (
            <g key={ph.label}>
              <line x1={x1} x2={x2} y1={56} y2={56} stroke="rgba(207,245,168,.22)" strokeWidth={1} />
              <line x1={x1} x2={x1 + 22} y1={56} y2={56} stroke={ramp(ph.from)} strokeWidth={2} />
              <text x={x1} y={43} fontSize={13} fontWeight={600} letterSpacing="1.8" fill="rgba(223,248,195,.55)">{ph.label.toUpperCase()}</text>
            </g>
          );
        })}
        {/* Espinha principal (linha de base atrás dos cartões) */}
        {!vertical
          ? <line x1={PADX + CW / 2} x2={PADX + CW / 2 + 7 * STEP} y1={ROWY[0]} y2={ROWY[0]} stroke="rgba(207,245,168,.03)" strokeWidth={2 * (R_MIN + R_ADD) + 30} strokeLinecap="round" />
          : <line y1={VTOP} y2={VTOP + 8 * VSTEP} x1={VCOLX[0]} x2={VCOLX[0]} stroke="rgba(207,245,168,.03)" strokeWidth={2 * (R_MIN + R_ADD) + 30} strokeLinecap="round" />}

        {/* Ligações */}
        {EDGES.map(([a, b]) => {
          const on = hover ? (a === hover || b === hover) : true;
          const active = data[a].value > 0 || data[b].hour > 0;
          return <path key={`l-${a}-${b}`} d={path(a, b)} fill="none" stroke={active ? color(b) : '#DFF8C3'}
            strokeOpacity={hover ? (on ? 0.7 : 0.05) : active ? 0.38 : 0.1} strokeWidth={hover && on ? 2 : 1.4}
            strokeDasharray={active ? undefined : '3 5'} className="transition-[stroke-opacity] duration-300" />;
        })}

        {/* Luz correndo pelas ligações: mais movimento na última hora = mais pontos */}
        {!still && EDGES.map(([a, b]) => {
          const n = data[b].hour > 0 ? Math.min(4, 1 + Math.ceil(Math.log2(1 + data[b].hour))) : data[a].value > 0 ? 1 : 0;
          if (!n) return null;
          const dur = data[b].hour > 0 ? 2.4 : 5;
          const dim = hover && a !== hover && b !== hover;
          return Array.from({ length: n }, (_, i) => (
            <g key={`c-${a}-${b}-${i}`} opacity={dim ? 0.1 : 1}>
              <circle r={6} fill={color(b)} opacity={0.25} filter="url(#flow-glow)">
                <animateMotion dur={`${dur}s`} repeatCount="indefinite" begin={`${(i * dur) / n}s`} calcMode="spline" keyTimes="0;1" keySplines="0.45 0 0.55 1"><mpath href={`#flow-e-${a}-${b}`} /></animateMotion>
              </circle>
              <circle r={2.4} fill="#F7FDEE">
                <animateMotion dur={`${dur}s`} repeatCount="indefinite" begin={`${(i * dur) / n}s`} calcMode="spline" keyTimes="0;1" keySplines="0.45 0 0.55 1"><mpath href={`#flow-e-${a}-${b}`} /></animateMotion>
                <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.15;0.85;1" dur={`${dur}s`} begin={`${(i * dur) / n}s`} repeatCount="indefinite" />
              </circle>
            </g>
          ));
        })}

        {/* Etapas */}
        {NODES.map((nd, i) => {
          const d = data[nd.key];
          const p = pos[nd.key];
          const c = color(nd.key);
          const href = hrefs[nd.key];
          const ch = delta[nd.key];
          const empty = d.value === 0;
          const spine = nd.row === 0;
          const sub = nd.key === 'conversations' && d.extra ? `${fmt(d.extra)} sem resposta`
            : nd.key === 'tasks' && d.extra ? `${fmt(d.extra)} atrasada${d.extra > 1 ? 's' : ''}`
            : d.cents ? brl(d.cents) : nd.when;
          const r = radius(d.value);
          const lit = hover === nd.key;
          return (
            <g key={nd.key} transform={`translate(${p.x},${p.y})`} opacity={linked(nd.key) ? 1 : 0.28}
              className={`transition-opacity duration-300 ${href ? 'cursor-pointer' : ''}`}
              onMouseEnter={() => setHover(nd.key)} onMouseLeave={() => setHover(null)}
              onClick={href ? () => router.push(href) : undefined}
              role={href ? 'link' : undefined} tabIndex={href ? 0 : undefined} aria-label={`${nd.label}: ${d.value} (${nd.when})`}
              onKeyDown={href ? (e) => { if (e.key === 'Enter') router.push(href); } : undefined}
              onFocus={() => setHover(nd.key)} onBlur={() => setHover(null)}>
              <g className={still ? '' : 'flow-float'} style={{ animationDelay: `${-i * 0.7}s` }}>
                {!empty && <circle r={r + 6} fill={c} opacity={lit ? 0.55 : 0.32} filter="url(#flow-glow)" />}
                {ch && !still && <circle key={ch.n} r={r} fill="none" stroke={c} strokeWidth={2} className="flow-ping" />}
                <circle r={r} fill={empty ? '#13241D' : c} fillOpacity={empty ? 1 : 0.16} stroke={c} strokeOpacity={empty ? 0.25 : lit ? 1 : 0.85} strokeWidth={1.5} />
                {!empty && <circle r={r} fill="url(#flow-cell)" />}
                {spine && !empty && <circle r={r + 5} fill="none" stroke={c} strokeOpacity={0.18} strokeWidth={1} strokeDasharray="2 4" />}
                <circle r={Math.max(3, r * 0.28)} fill={c} opacity={empty ? 0.25 : 0.95} />
                <text y={-r - 11} textAnchor="middle" className="tabular-nums" fontSize={24} fontWeight={700} stroke={BG} strokeWidth={5} paintOrder="stroke"
                  fill={empty ? 'rgba(255,255,255,.45)' : '#fff'}>{fmt(d.value)}</text>
                <text y={r + 22} textAnchor="middle" fontSize={15} fontWeight={600} stroke={BG} strokeWidth={5} paintOrder="stroke" fill="rgba(238,251,221,.85)">{nd.label}</text>
                <text y={r + 40} textAnchor="middle" fontSize={12.5} stroke={BG} strokeWidth={4} paintOrder="stroke"
                  fill={d.cents ? c : 'rgba(255,255,255,.42)'} fontWeight={d.cents ? 600 : 400}>{sub}</text>
                {ch && (
                  <text key={`d-${ch.n}`} x={r + 5} y={-r + 2} fontSize={15} fontWeight={700} stroke={BG} strokeWidth={4} paintOrder="stroke"
                    fill={ch.d > 0 ? '#CFF5A8' : '#FCA5A5'} className="flow-delta">
                    {ch.d > 0 ? `+${ch.d}` : ch.d}
                  </text>
                )}
              </g>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
