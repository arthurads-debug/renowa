'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const short = (c: number) => {
  const v = c / 100;
  if (v >= 1e6) return `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (v >= 1e3) return `R$ ${(v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return `R$ ${Math.round(v)}`;
};
const css = (v: Record<string, string | number>) => v as React.CSSProperties;
const K = { forest: '#132B24', forest300: '#6F9A86', forest100: '#D6E4DD', leaf: '#44904F', lime: '#B8EC84' };

export interface Point { label: string; sold: number; paid: number; orders: number; spend: number | null }

/** Vendas × recebido no período (por hora em "Hoje"), com leitura ao passar o dedo ou o mouse. */
export function SalesChart({ points, height = 260 }: { points: Point[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [tipW, setTipW] = useState(176);
  useLayoutEffect(() => { const w = tipRef.current?.offsetWidth; if (w && w !== tipW) setTipW(w); });
  const [W, setW] = useState(760); // largura real: no celular o texto do gráfico não encolhe
  useEffect(() => { const el = ref.current; if (!el) return; const o = new ResizeObserver(() => setW(Math.max(260, Math.round(el.clientWidth)))); o.observe(el); return () => o.disconnect(); }, []);
  const H = height; const P = { l: W < 480 ? 58 : 52, r: 8, t: 14, b: 26 };
  const max = Math.max(100, ...points.map((p) => Math.max(p.sold, p.paid)));
  const nice = (() => { const e = Math.pow(10, Math.floor(Math.log10(max))); const m = max / e; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e; })();
  const x = (i: number) => P.l + (points.length <= 1 ? (W - P.l - P.r) / 2 : (i / (points.length - 1)) * (W - P.l - P.r));
  const y = (v: number) => P.t + (1 - v / nice) * (H - P.t - P.b);
  // curva suave (Catmull-Rom → Bézier), como os painéis de gateway
  const line = (k: 'sold' | 'paid') => points.map((p, i) => {
    if (i === 0) return `M${x(0).toFixed(1)},${y(p[k]).toFixed(1)}`;
    const p0 = points[Math.max(0, i - 2)]!, p1 = points[i - 1]!, p3 = points[Math.min(points.length - 1, i + 1)]!;
    const c1x = x(i - 1) + (x(i) - x(Math.max(0, i - 2))) / 6, c1y = y(p1[k]) + (y(p[k]) - y(p0[k])) / 6;
    const c2x = x(i) - (x(Math.min(points.length - 1, i + 1)) - x(i - 1)) / 6, c2y = y(p[k]) - (y(p3[k]) - y(p1[k])) / 6;
    return `C${c1x.toFixed(1)},${Math.min(H - P.b, c1y).toFixed(1)} ${c2x.toFixed(1)},${Math.min(H - P.b, c2y).toFixed(1)} ${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`;
  }).join(' ');
  const area = (k: 'sold' | 'paid') => `${line(k)} L${x(points.length - 1)},${H - P.b} L${x(0)},${H - P.b} Z`;
  const onMove = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect(); if (!r || points.length === 0) return;
    const i = Math.round(((((e.clientX - r.left) / r.width) * W - P.l) / (W - P.l - P.r)) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };
  const step = Math.max(1, Math.ceil(points.length / (W < 480 ? 5 : 7)));
  const h = hover !== null ? points[hover] : null;
  return (
    <div className="relative">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="w-full touch-none" style={{ height }} onPointerMove={onMove} onPointerLeave={() => setHover(null)}
        role="img" aria-label="Vendas e recebido no período">
        <defs>
          <linearGradient id="vdSold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={K.lime} stopOpacity=".6" /><stop offset="1" stopColor={K.lime} stopOpacity="0" /></linearGradient>
          <linearGradient id="vdPaid" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={K.leaf} stopOpacity=".22" /><stop offset="1" stopColor={K.leaf} stopOpacity="0" /></linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((g) => (
          <g key={g}>
            <line x1={P.l} x2={W - P.r} y1={y(nice * g)} y2={y(nice * g)} stroke={K.forest100} strokeOpacity={g === 0 ? 1 : 0.5} strokeDasharray={g === 0 ? undefined : '3 4'} />
            <text x={P.l - 8} y={y(nice * g) + 4} fill={K.forest300} fontSize={11} textAnchor="end">{short(nice * g)}</text>
          </g>
        ))}
        {points.length > 1 && <>
          <path d={area('sold')} fill="url(#vdSold)" className="td-fade" />
          <path d={area('paid')} fill="url(#vdPaid)" className="td-fade" />
          <path d={line('sold')} fill="none" stroke={K.leaf} strokeWidth={2.4} strokeLinecap="round" className="td-draw" style={css({ '--len': 4000 })} />
          <path d={line('paid')} fill="none" stroke={K.forest} strokeWidth={1.8} strokeDasharray="0" strokeLinecap="round" className="td-draw" style={css({ '--len': 4000, '--d': '180ms' })} />
        </>}
        {points.map((p, i) => (i % step === 0 || i === points.length - 1) && (
          <text key={i} x={x(i)} y={H - 6} fill={K.forest300} fontSize={11} textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}>{p.label}</text>
        ))}
        {h && hover !== null && <>
          <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke={K.forest300} strokeDasharray="2 3" />
          <circle cx={x(hover)} cy={y(h.sold)} r={5} fill="#fff" stroke={K.leaf} strokeWidth={2.4} />
          <circle cx={x(hover)} cy={y(h.paid)} r={4} fill="#fff" stroke={K.forest} strokeWidth={2} />
        </>}
      </svg>
      {h && hover !== null && (
        <div ref={tipRef} className="pointer-events-none absolute top-0 z-10 w-max min-w-[11rem] max-w-full whitespace-nowrap rounded-xl border border-forest-100 bg-white px-3 py-2 text-xs shadow-soft"
          style={{ left: `clamp(0px, calc(${(x(hover) / W) * 100}% - ${tipW / 2}px), calc(100% - ${tipW}px))` }}>
          <p className="font-semibold text-forest-900">{h.label}</p>
          <p className="mt-1 flex justify-between gap-4 text-forest-500"><span>Vendido</span><span className="shrink-0 tabular-nums text-forest-900">{brl(h.sold)}</span></p>
          <p className="flex justify-between gap-4 text-forest-500"><span>Recebido</span><span className="shrink-0 tabular-nums text-forest-900">{brl(h.paid)}</span></p>
          <p className="flex justify-between gap-4 text-forest-500"><span>Pedidos</span><span className="shrink-0 tabular-nums text-forest-900">{h.orders}</span></p>
          {h.spend !== null && <p className="flex justify-between gap-4 text-forest-500"><span>Anúncios</span><span className="shrink-0 tabular-nums text-forest-900">{brl(h.spend)}</span></p>}
        </div>
      )}
    </div>
  );
}

/** Barras: gasto com anúncio × recebido por dia (tráfego da vendedora). */
export function SpendBars({ points }: { points: Point[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(100, ...points.map((p) => Math.max(p.spend ?? 0, p.paid)));
  const h = hover !== null ? points[hover] : null;
  return (
    <div className="relative">
      <div className="flex h-36 items-end gap-[3px]" onPointerLeave={() => setHover(null)}>
        {points.map((p, i) => (
          <div key={i} className="flex h-full flex-1 items-end gap-px" onPointerEnter={() => setHover(i)}>
            <div className="td-grow flex-1 rounded-t bg-forest-300/70" style={css({ height: `${((p.spend ?? 0) / max) * 100}%`, '--d': `${i * 15}ms` })} />
            <div className="td-grow flex-1 rounded-t bg-leaf-500" style={css({ height: `${(p.paid / max) * 100}%`, '--d': `${i * 15 + 60}ms` })} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-forest-300"><span>{points[0]?.label}</span><span>{points.at(-1)?.label}</span></div>
      {h && (
        <div className="pointer-events-none absolute -top-2 right-0 z-10 max-w-full rounded-lg border border-forest-100 bg-white px-2.5 py-1.5 text-[11px] shadow-soft [&_span]:whitespace-nowrap">
          <strong className="text-forest-900">{h.label}</strong> · anúncios <span>{brl(h.spend ?? 0)}</span> · recebido <span>{brl(h.paid)}</span>
        </div>
      )}
    </div>
  );
}
