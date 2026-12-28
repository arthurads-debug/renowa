'use client';
import { useRef, useState } from 'react';
import { useChartWidth } from '@/components/ui/use-chart-width';

const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const short = (c: number) => {
  const v = c / 100; const a = Math.abs(v);
  if (a >= 1e6) return `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (a >= 1e3) return `R$ ${(v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return `R$ ${Math.round(v)}`;
};
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const css = (v: Record<string, string | number>) => v as React.CSSProperties;
const K = { forest: '#132B24', forest300: '#6F9A86', forest100: '#D6E4DD', leaf: '#44904F', lime: '#B8EC84' };

export interface Day { day: string; sold: number; orders: number; paid: number; spend: number }

/** Evolução: vendido (área), recebido (linha) e anúncio (barras), com leitura ao passar o mouse. */
export function TrendChart({ days }: { days: Day[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const W = useChartWidth(ref, 900); const H = W < 480 ? 220 : 300; const P = { l: W < 480 ? 58 : 60, r: 10, t: 14, b: 28 };
  const max = Math.max(100, ...days.map((d) => Math.max(d.sold, d.paid, d.spend)));
  const nice = (() => { const e = Math.pow(10, Math.floor(Math.log10(max))); const m = max / e; return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((c) => m <= c) ?? 10) * e; })();
  const iw = W - P.l - P.r;
  const x = (i: number) => P.l + (days.length <= 1 ? iw / 2 : (i / (days.length - 1)) * iw);
  const y = (v: number) => P.t + (1 - v / nice) * (H - P.t - P.b);
  const bw = Math.max(2, Math.min(18, (iw / Math.max(1, days.length)) * 0.5));
  const line = (k: 'sold' | 'paid') => days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join(' ');
  const area = `${line('sold')} L${x(days.length - 1)},${H - P.b} L${x(0)},${H - P.b} Z`;
  const step = Math.max(1, Math.ceil(days.length / (W < 480 ? 4 : 8)));
  const onMove = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect(); if (!r || !days.length) return;
    const i = Math.round(((((e.clientX - r.left) / r.width) * W - P.l) / iw) * (days.length - 1));
    setHover(Math.max(0, Math.min(days.length - 1, i)));
  };
  const h = hover !== null ? days[hover] : null;
  return (
    <div className="relative">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="w-full touch-none" style={{ height: H }} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label="Evolução diária">
        <defs><linearGradient id="rpSold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={K.lime} stopOpacity=".55" /><stop offset="1" stopColor={K.lime} stopOpacity="0" /></linearGradient></defs>
        {[0, 0.25, 0.5, 0.75, 1].map((g) => (
          <g key={g}>
            <line x1={P.l} x2={W - P.r} y1={y(nice * g)} y2={y(nice * g)} stroke={K.forest100} strokeDasharray={g ? '3 4' : undefined} />
            <text x={P.l - 8} y={y(nice * g) + 4} fill={K.forest300} fontSize={11} textAnchor="end">{short(nice * g)}</text>
          </g>
        ))}
        {days.map((d, i) => d.spend > 0 && (
          <rect key={`s${i}`} x={x(i) - bw / 2} y={y(d.spend)} width={bw} height={H - P.b - y(d.spend)} rx={2} fill={K.forest300} fillOpacity={0.35} className="td-grow" style={css({ '--d': `${i * 10}ms` })} />
        ))}
        {days.length > 1 ? <>
          <path d={area} fill="url(#rpSold)" className="td-fade" />
          <path d={line('sold')} fill="none" stroke={K.leaf} strokeWidth={2.4} strokeLinejoin="round" className="td-draw" style={css({ '--len': 5000 })} />
          <path d={line('paid')} fill="none" stroke={K.forest} strokeWidth={1.8} strokeDasharray="5 4" strokeLinejoin="round" />
        </> : days.map((d, i) => <circle key={i} cx={x(i)} cy={y(d.sold)} r={6} fill={K.leaf} />)}
        {days.map((d, i) => (i % step === 0 || i === days.length - 1) && (
          <text key={d.day} x={x(i)} y={H - 8} fill={K.forest300} fontSize={11} textAnchor={days.length === 1 ? 'middle' : i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle'}>{ddmm(d.day)}</text>
        ))}
        {h && hover !== null && <>
          <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke={K.forest300} strokeDasharray="2 3" />
          <circle cx={x(hover)} cy={y(h.sold)} r={5} fill="#fff" stroke={K.leaf} strokeWidth={2.4} />
          <circle cx={x(hover)} cy={y(h.paid)} r={4} fill="#fff" stroke={K.forest} strokeWidth={2} />
        </>}
      </svg>
      {h && hover !== null && (
        <div className="pointer-events-none absolute top-0 z-10 w-48 whitespace-nowrap rounded-xl border border-forest-100 bg-white px-3 py-2 text-xs shadow-soft"
          style={{ left: `clamp(0px, calc(${(x(hover) / W) * 100}% - 96px), calc(100% - 192px))` }}>
          <p className="font-semibold text-forest-900">{ddmm(h.day)}</p>
          {([['Vendido', brl(h.sold)], ['Recebido', brl(h.paid)], ['Anúncios', brl(h.spend)], ['Pedidos', String(h.orders)]] as const).map(([l, v]) => (
            <p key={l} className="flex justify-between gap-3 text-forest-500"><span>{l}</span><span className="shrink-0 tabular-nums text-forest-900">{v}</span></p>
          ))}
        </div>
      )}
    </div>
  );
}

/** Rosca com legenda (situação dos pagamentos, entregas). */
export function Donut({ items, center, sub }: { items: { label: string; value: number; color: string; note?: string }[]; center: string; sub: string }) {
  const total = Math.max(1, items.reduce((s, i) => s + i.value, 0));
  const R = 52; const C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div className="flex flex-wrap items-center gap-6">
      <svg viewBox="0 0 140 140" className="h-40 w-40 shrink-0 -rotate-90" role="img" aria-label={sub}>
        <circle cx="70" cy="70" r={R} fill="none" stroke={K.forest100} strokeOpacity={0.5} strokeWidth="18" />
        {items.filter((i) => i.value > 0).map((i) => {
          const len = (i.value / total) * C; const off = acc; acc += len;
          return <circle key={i.label} cx="70" cy="70" r={R} fill="none" stroke={i.color} strokeWidth="18" strokeDasharray={`${Math.max(0, len - 1.5)} ${C}`} strokeDashoffset={-off} />;
        })}
        <g className="rotate-90" style={{ transformOrigin: '70px 70px' }}>
          <text x="70" y="68" textAnchor="middle" fontSize="20" fontWeight="800" fill={K.forest}>{center}</text>
          <text x="70" y="86" textAnchor="middle" fontSize="10" fill={K.forest300}>{sub}</text>
        </g>
      </svg>
      <ul className="min-w-0 flex-1 space-y-2 text-sm max-sm:basis-full">{items.map((i) => (
        <li key={i.label} className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: i.color }} /><span className="truncate text-forest-700">{i.label}</span></span>
          <span className="shrink-0 tabular-nums text-forest-900">{i.value} <span className="text-xs text-forest-400">· {Math.round((i.value / total) * 100)}%{i.note ? ` · ${i.note}` : ''}</span></span>
        </li>))}
      </ul>
    </div>
  );
}

const DOW = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
/** Mapa de calor: dia da semana × hora dos pedidos confirmados. */
export function Heatmap({ cells }: { cells: { dow: number; h: number; n: number }[] }) {
  const [hover, setHover] = useState<{ dow: number; h: number; n: number } | null>(null);
  const max = Math.max(1, ...cells.map((c) => c.n));
  const at = (dow: number, h: number) => cells.find((c) => c.dow === dow && c.h === h)?.n ?? 0;
  const best = [...cells].sort((a, b) => b.n - a.n)[0];
  return (
    <div>
      <div className="overflow-x-auto">
        <div className="grid min-w-[620px] gap-[3px]" style={{ gridTemplateColumns: '34px repeat(24, minmax(0, 1fr))' }} onPointerLeave={() => setHover(null)}>
          <span />
          {Array.from({ length: 24 }, (_, h) => <span key={h} className="text-center text-[9px] text-forest-300">{h % 3 === 0 ? `${h}h` : ''}</span>)}
          {DOW.map((d, i) => (
            <div key={d} className="contents">
              <span className="pr-1 text-right text-[11px] leading-5 text-forest-400">{d}</span>
              {Array.from({ length: 24 }, (_, h) => {
                const n = at(i + 1, h);
                return <span key={h} onPointerEnter={() => setHover({ dow: i + 1, h, n })} className="h-5 rounded-[4px] transition-transform hover:scale-110"
                  style={{ background: n ? `rgba(68,144,79,${0.12 + (n / max) * 0.88})` : '#EEF4F1' }} />;
              })}
            </div>
          ))}
        </div>
      </div>
      <p className="mt-3 text-xs text-forest-400">
        {hover ? <>{DOW[hover.dow - 1]} às {hover.h}h: <strong className="text-forest-900">{hover.n} pedido{hover.n === 1 ? '' : 's'}</strong></>
          : best ? <>Horário mais forte: <strong className="text-forest-900">{DOW[best.dow - 1]} às {best.h}h</strong> ({best.n} pedidos). Passe o mouse para ver cada hora.</> : 'Sem pedidos no período.'}
      </p>
    </div>
  );
}
