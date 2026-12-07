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
const CW = 134, CH = 90;            // cartão
const STEP = 154, PADX = 20;        // distância entre colunas
const ROWY = { [-1]: 142, 0: 266, 1: 390 } as const;
const W = PADX * 2 + STEP * 7 + CW, H = 466;
// Desenho em pé (celular)
const VSTEP = 128, VCOLX = { [-1]: 78, 0: 220, 1: 362 } as const, VW = 440, VTOP = 24;
const VH = VTOP + VSTEP * 8 + CH + 30;
/** Em pé há espaço: o desvio entre negociação e pedido ganha uma linha própria. */
const vrow = (col: number) => (col === 2.5 ? 3 : col > 2.5 ? col + 1 : col);

const brl = (c: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(c / 100);
const fmt = (v: number) => new Intl.NumberFormat('pt-BR').format(v);

/**
 * Fluxo do funil ao vivo: cada etapa é um cartão (a barra embaixo mostra o tamanho em relação à maior etapa),
 * e pontos de luz correm pelas ligações quando houve movimento na última hora.
 * Quando um número muda entre uma atualização e outra, o cartão pulsa e mostra a diferença.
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
  // centro de cada cartão
  const pos = useMemo(() => Object.fromEntries(NODES.map((nd) => [nd.key, vertical
    ? { x: VCOLX[nd.row], y: VTOP + CH / 2 + vrow(nd.col) * VSTEP }
    : { x: PADX + CW / 2 + nd.col * STEP, y: ROWY[nd.row] }])) as Record<FlowNodeKey, { x: number; y: number }>, [vertical]);
  const linked = (k: FlowNodeKey) => !hover || k === hover || EDGES.some(([a, b]) => (a === hover && b === k) || (b === hover && a === k));

  /** Ligação: sai da borda do cartão e entra na borda do próximo, em curva suave. */
  const path = (a: FlowNodeKey, b: FlowNodeKey) => {
    const p = pos[a], q = pos[b];
    const sameLine = vertical ? Math.abs(p.y - q.y) < 1 : Math.abs(p.x - q.x) < 1;
    // cartões encavalados (desvio entre duas colunas): liga pela borda de cima/baixo (ou dos lados, em pé)
    if (!sameLine && (vertical ? Math.abs(q.y - p.y) < CH : Math.abs(q.x - p.x) < CW)) {
      if (vertical) {
        const dir = q.x > p.x ? 1 : -1, s = q.y > p.y ? CH / 4 : -CH / 4;
        const x1 = p.x + dir * CW / 2, x2 = q.x - dir * CW / 2, y1 = p.y + s, y2 = q.y - s, m = (x1 + x2) / 2;
        return `M${x1},${y1} C${m},${y1} ${m},${y2} ${x2},${y2}`;
      }
      const dir = q.y > p.y ? 1 : -1, s = q.x > p.x ? CW / 4 : -CW / 4;
      const y1 = p.y + dir * CH / 2, y2 = q.y - dir * CH / 2, x1 = p.x + s, x2 = q.x - s, m = (y1 + y2) / 2;
      return `M${x1},${y1} C${x1},${m} ${x2},${m} ${x2},${y2}`;
    }
    if (vertical) {
      if (sameLine) { const dir = q.x > p.x ? 1 : -1; const x1 = p.x + dir * CW / 2, x2 = q.x - dir * CW / 2; return `M${x1},${p.y} L${x2},${q.y}`; }
      const y1 = p.y + CH / 2, y2 = q.y - CH / 2, m = (y1 + y2) / 2;
      return `M${p.x},${y1} C${p.x},${m} ${q.x},${m} ${q.x},${y2}`;
    }
    if (sameLine) { const dir = q.y > p.y ? 1 : -1; const y1 = p.y + dir * CH / 2, y2 = q.y - dir * CH / 2; return `M${p.x},${y1} L${q.x},${y2}`; }
    const x1 = p.x + CW / 2, x2 = q.x - CW / 2, m = (x1 + x2) / 2;
    return `M${x1},${p.y} C${m},${p.y} ${m},${q.y} ${x2},${q.y}`;
  };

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
        <p className="hidden text-[11px] text-white/40 sm:block">Barra = tamanho em relação à maior etapa · luz correndo = movimento na última hora</p>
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
          <linearGradient id="flow-card" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#17352B" /><stop offset="100%" stopColor="#0E211B" />
          </linearGradient>
          <filter id="flow-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="10" /></filter>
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
          ? <line x1={PADX + CW / 2} x2={PADX + CW / 2 + 7 * STEP} y1={ROWY[0]} y2={ROWY[0]} stroke="rgba(207,245,168,.035)" strokeWidth={CH + 22} strokeLinecap="round" />
          : <line y1={VTOP + CH / 2} y2={VTOP + CH / 2 + 8 * VSTEP} x1={VCOLX[0]} x2={VCOLX[0]} stroke="rgba(207,245,168,.035)" strokeWidth={CW + 8} strokeLinecap="round" />}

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
          const share = d.value / max;
          const x0 = -CW / 2, y0 = -CH / 2;
          return (
            <g key={nd.key} transform={`translate(${p.x},${p.y})`} opacity={linked(nd.key) ? 1 : 0.28}
              className={`transition-opacity duration-300 ${href ? 'cursor-pointer' : ''}`}
              onMouseEnter={() => setHover(nd.key)} onMouseLeave={() => setHover(null)}
              onClick={href ? () => router.push(href) : undefined}
              role={href ? 'link' : undefined} tabIndex={href ? 0 : undefined} aria-label={`${nd.label}: ${d.value} (${nd.when})`}
              onKeyDown={href ? (e) => { if (e.key === 'Enter') router.push(href); } : undefined}
              onFocus={() => setHover(nd.key)} onBlur={() => setHover(null)}>
              <g className={still ? '' : 'flow-float'} style={{ animationDelay: `${-i * 0.55}s` }}>
                {!empty && <rect x={x0 + 8} y={y0 + 10} width={CW - 16} height={CH - 10} rx={16} fill={c} opacity={hover === nd.key ? 0.35 : 0.16} filter="url(#flow-glow)" />}
                {ch && !still && <rect key={ch.n} x={x0} y={y0} width={CW} height={CH} rx={16} fill="none" stroke={c} strokeWidth={2} className="flow-ping" />}
                <rect x={x0} y={y0} width={CW} height={CH} rx={16} fill="url(#flow-card)"
                  stroke={c} strokeOpacity={empty ? 0.14 : hover === nd.key ? 0.95 : spine ? 0.55 : 0.35} strokeWidth={1.2} />
                {/* marcador da etapa */}
                <circle cx={x0 + 15} cy={y0 + 17} r={3.2} fill={c} opacity={empty ? 0.3 : 1} />
                <text x={x0 + 25} y={y0 + 21} fontSize={12.5} fontWeight={600} fill="rgba(238,251,221,.78)">{nd.label}</text>
                <text x={x0 + 13} y={y0 + 50} className="tabular-nums" fontSize={27} fontWeight={700} fill={empty ? 'rgba(255,255,255,.35)' : '#fff'}>{fmt(d.value)}</text>
                <text x={x0 + 13} y={y0 + 68} fontSize={11.5} fill={d.cents ? c : 'rgba(255,255,255,.38)'} fontWeight={d.cents ? 600 : 400}>{sub}</text>
                {/* barra de volume */}
                <rect x={x0 + 13} y={y0 + CH - 11} width={CW - 26} height={3} rx={1.5} fill="rgba(255,255,255,.07)" />
                {!empty && <rect x={x0 + 13} y={y0 + CH - 11} width={Math.max(4, (CW - 26) * share)} height={3} rx={1.5} fill={c} />}
                {ch && (
                  <text key={`d-${ch.n}`} x={x0 + CW - 4} y={y0 - 6} textAnchor="end" fontSize={13} fontWeight={700} fill={ch.d > 0 ? '#CFF5A8' : '#FCA5A5'} className="flow-delta">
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
