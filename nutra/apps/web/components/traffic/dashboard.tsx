'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { MarketingRow, TrafficDashboard as Data, TrafficTotals } from '@nutra/domain';

// ---------------------------------------------------------------------
// Formatação (tudo em centavos inteiros vindos do banco)
// ---------------------------------------------------------------------
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const brlShort = (c: number) => {
  const v = c / 100; const a = Math.abs(v);
  if (a >= 1e6) return `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (a >= 1e4) return `R$ ${(v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return brl(c);
};
const int = (v: number) => Math.round(v).toLocaleString('pt-BR');
const pct = (v: number | null) => (v === null || !isFinite(v) ? '—' : `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
const roasFmt = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}×`);
const div = (a: number, b: number) => (b > 0 ? a / b : null);
const isoDays = (from: string, to: string) => {
  const out: string[] = []; const d = new Date(`${from}T12:00:00Z`); const end = new Date(`${to}T12:00:00Z`);
  while (d <= end && out.length < 800) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
};
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

const C = { lime: '#B8EC84', cyan: '#67E8F9', violet: '#C4B5FD', amber: '#FCD34D', rose: '#FDA4AF', sky: '#7DD3FC', mint: '#6EE7B7' };
const PLATFORM: Record<string, { label: string; color: string }> = {
  meta: { label: 'Meta', color: C.cyan }, google: { label: 'Google', color: C.amber }, tiktok: { label: 'TikTok', color: C.rose },
  organic: { label: 'Orgânico', color: C.mint }, other: { label: 'Outros', color: C.violet }, none: { label: 'Sem origem', color: 'rgba(255,255,255,.35)' },
};

function useReducedMotion() {
  const [r, setR] = useState(false);
  useEffect(() => { const m = window.matchMedia('(prefers-reduced-motion: reduce)'); setR(m.matches); }, []);
  return r;
}

/** Número que "rola" até o valor (e rola de novo quando o valor muda no auto-refresh). */
function Count({ value, format }: { value: number; format: (v: number) => string }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(reduced ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (reduced) { setShown(value); return; }
    const start = performance.now(); const a = from.current; const dur = 1100;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / dur); const e = 1 - Math.pow(1 - k, 4);
      setShown(a + (value - a) * e);
      if (k < 1) raf = requestAnimationFrame(tick); else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced]);
  return <>{format(shown)}</>;
}

function Delta({ now, prev, invert = false }: { now: number | null; prev: number | null; invert?: boolean }) {
  if (now === null || prev === null || prev === 0) return <span className="text-[11px] text-white/30">sem base anterior</span>;
  const d = (now - prev) / Math.abs(prev);
  const good = invert ? d < 0 : d > 0;
  const flat = Math.abs(d) < 0.005;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] font-semibold ${flat ? 'text-white/40' : good ? 'text-lime-300' : 'text-rose-300'}`}>
      {flat ? '•' : d > 0 ? '▲' : '▼'} {Math.abs(d * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%
      <span className="font-normal text-white/30">vs anterior</span>
    </span>
  );
}

function Spark({ values, color }: { values: number[]; color: string }) {
  const max = Math.max(1, ...values);
  if (values.length < 2) return null;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${28 - (v / max) * 26}`).join(' ');
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-8 w-full" aria-hidden>
      <polyline points={`0,30 ${pts} 100,30`} fill={color} opacity={0.08} />
      <polyline points={pts} fill="none" stroke={color} strokeWidth={1.4} vectorEffect="non-scaling-stroke" className="td-draw" style={{ '--len': 400 } as React.CSSProperties} />
    </svg>
  );
}

function Kpi({ i, label, value, format, sub, color, spark, now, prev, invert }: {
  i: number; label: string; value: number | null; format: (v: number) => string; sub?: string; color: string;
  spark?: number[]; now?: number | null; prev?: number | null; invert?: boolean;
}) {
  return (
    <div className="td-card td-in relative overflow-hidden rounded-2xl p-4" style={{ '--i': i } as React.CSSProperties}>
      <span className="absolute inset-x-0 top-0 h-px" style={{ background: `linear-gradient(90deg, transparent, ${color}, transparent)` }} />
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[.14em] text-white/45">
        <span className="h-1.5 w-1.5 rounded-full td-pulse" style={{ background: color, boxShadow: `0 0 10px ${color}` }} />{label}
      </p>
      <p className="mt-2 text-[26px] font-bold leading-none tabular-nums text-white" style={{ textShadow: `0 0 24px ${color}33` }}>
        {value === null ? '—' : <Count value={value} format={format} />}
      </p>
      <div className="mt-1.5 min-h-[16px]">{now !== undefined ? <Delta now={now ?? null} prev={prev ?? null} invert={invert} /> : sub && <span className="text-[11px] text-white/35">{sub}</span>}</div>
      {spark && <div className="mt-2 -mx-1"><Spark values={spark} color={color} /></div>}
    </div>
  );
}

/** Arco do ROAS: 0× a 5×, com a linha do empate (1×). */
function RoasGauge({ roas, booked }: { roas: number | null; booked: number | null }) {
  const v = roas ?? 0; const k = Math.max(0, Math.min(1, v / 5));
  const R = 70; const L = Math.PI * R;
  const color = roas === null ? 'rgba(255,255,255,.3)' : v < 1 ? C.rose : v < 2 ? C.amber : C.lime;
  const breakA = Math.PI * (1 - 1 / 5);
  return (
    <div className="relative flex flex-col items-center">
      <svg viewBox="0 0 180 105" className="w-full max-w-[240px]" aria-label={`ROAS ${roasFmt(roas)}`}>
        <defs>
          <linearGradient id="tdg" x1="0" x2="1"><stop offset="0" stopColor={C.rose} /><stop offset=".3" stopColor={C.amber} /><stop offset="1" stopColor={C.lime} /></linearGradient>
          <filter id="tdglow"><feGaussianBlur stdDeviation="3" /></filter>
        </defs>
        <path d={`M ${90 - R} 95 A ${R} ${R} 0 0 1 ${90 + R} 95`} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth={12} strokeLinecap="round" />
        <path d={`M ${90 - R} 95 A ${R} ${R} 0 0 1 ${90 + R} 95`} fill="none" stroke="url(#tdg)" strokeWidth={12} strokeLinecap="round"
          strokeDasharray={L} strokeDashoffset={L * (1 - k)} filter="url(#tdglow)" opacity={0.5} style={{ transition: 'stroke-dashoffset 1.4s cubic-bezier(.2,.8,.2,1)' }} />
        <path d={`M ${90 - R} 95 A ${R} ${R} 0 0 1 ${90 + R} 95`} fill="none" stroke="url(#tdg)" strokeWidth={12} strokeLinecap="round"
          strokeDasharray={L} strokeDashoffset={L * (1 - k)} style={{ transition: 'stroke-dashoffset 1.4s cubic-bezier(.2,.8,.2,1)' }} />
        <line x1={90 + Math.cos(breakA) * (R - 12)} y1={95 - Math.sin(breakA) * (R - 12)} x2={90 + Math.cos(breakA) * (R + 12)} y2={95 - Math.sin(breakA) * (R + 12)}
          stroke="rgba(255,255,255,.55)" strokeWidth={1.5} strokeDasharray="2 2" />
        <text x={90 + Math.cos(breakA) * (R + 20)} y={95 - Math.sin(breakA) * (R + 20)} fill="rgba(255,255,255,.45)" fontSize={8} textAnchor="middle">1×</text>
        <text x={90 - R} y={104} fill="rgba(255,255,255,.35)" fontSize={8} textAnchor="middle">0×</text>
        <text x={90 + R} y={104} fill="rgba(255,255,255,.35)" fontSize={8} textAnchor="middle">5×+</text>
      </svg>
      <div className="absolute bottom-1 text-center">
        <p className="text-[34px] font-bold leading-none tabular-nums" style={{ color, textShadow: `0 0 28px ${color}66` }}>
          {roas === null ? '—' : <Count value={roas} format={(x) => roasFmt(x)} />}
        </p>
        <p className="mt-1 text-[11px] text-white/45">ROAS recebido · vendido {roasFmt(booked)}</p>
      </div>
    </div>
  );
}

/** Investido × faturado por dia, com linha desenhando e mira ao passar o mouse. */
function DailyChart({ days }: { days: { day: string; spend: number; revenue: number; orders: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 720; const H = 220; const P = { l: 8, r: 8, t: 16, b: 26 };
  const max = Math.max(1, ...days.map((d) => Math.max(d.spend, d.revenue)));
  const x = (i: number) => P.l + (days.length <= 1 ? (W - P.l - P.r) / 2 : (i / (days.length - 1)) * (W - P.l - P.r));
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b);
  const path = (k: 'spend' | 'revenue') => days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join(' ');
  const area = (k: 'spend' | 'revenue') => `${path(k)} L${x(days.length - 1)},${H - P.b} L${x(0)},${H - P.b} Z`;
  const svgRef = useRef<SVGSVGElement>(null);
  const onMove = (e: React.PointerEvent) => {
    const r = svgRef.current?.getBoundingClientRect(); if (!r || days.length === 0) return;
    const rel = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((rel - P.l) / (W - P.l - P.r)) * (days.length - 1));
    setHover(Math.max(0, Math.min(days.length - 1, i)));
  };
  const step = Math.max(1, Math.ceil(days.length / 8));
  const h = hover !== null ? days[hover] : null;
  return (
    <div className="relative">
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="h-[220px] w-full touch-none" onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img"
        aria-label="Investimento e faturamento por dia">
        <defs>
          <linearGradient id="tdRev" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={C.lime} stopOpacity=".35" /><stop offset="1" stopColor={C.lime} stopOpacity="0" /></linearGradient>
          <linearGradient id="tdSp" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={C.cyan} stopOpacity=".28" /><stop offset="1" stopColor={C.cyan} stopOpacity="0" /></linearGradient>
          <filter id="tdLineGlow"><feGaussianBlur stdDeviation="2.5" /></filter>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((g) => <line key={g} x1={P.l} x2={W - P.r} y1={y(max * g)} y2={y(max * g)} stroke="rgba(255,255,255,.06)" strokeDasharray="3 5" />)}
        {days.length > 1 && <>
          <path d={area('revenue')} fill="url(#tdRev)" className="td-in" />
          <path d={area('spend')} fill="url(#tdSp)" className="td-in" />
          <path d={path('revenue')} fill="none" stroke={C.lime} strokeWidth={5} opacity={0.35} filter="url(#tdLineGlow)" className="td-draw" style={{ '--len': 3000 } as React.CSSProperties} />
          <path d={path('revenue')} fill="none" stroke={C.lime} strokeWidth={2} className="td-draw" style={{ '--len': 3000 } as React.CSSProperties} />
          <path d={path('spend')} fill="none" stroke={C.cyan} strokeWidth={5} opacity={0.35} filter="url(#tdLineGlow)" className="td-draw" style={{ '--len': 3000, '--d': '200ms' } as React.CSSProperties} />
          <path d={path('spend')} fill="none" stroke={C.cyan} strokeWidth={2} className="td-draw" style={{ '--len': 3000, '--d': '200ms' } as React.CSSProperties} />
        </>}
        {days.map((d, i) => (i % step === 0 || i === days.length - 1) && (
          <text key={d.day} x={x(i)} y={H - 8} fill="rgba(255,255,255,.35)" fontSize={10} textAnchor="middle">{ddmm(d.day)}</text>
        ))}
        {h && hover !== null && <>
          <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke="rgba(255,255,255,.35)" strokeDasharray="2 3" />
          <circle cx={x(hover)} cy={y(h.revenue)} r={4.5} fill="#06110D" stroke={C.lime} strokeWidth={2} />
          <circle cx={x(hover)} cy={y(h.spend)} r={4.5} fill="#06110D" stroke={C.cyan} strokeWidth={2} />
        </>}
      </svg>
      {h && hover !== null && (
        <div className="pointer-events-none absolute top-2 rounded-xl border border-white/10 bg-[#0B1E18]/95 px-3 py-2 text-xs shadow-xl backdrop-blur"
          style={{ left: `clamp(0px, calc(${(x(hover) / W) * 100}% - 80px), calc(100% - 170px))` }}>
          <p className="font-semibold text-white">{ddmm(h.day)}</p>
          <p className="mt-1 flex justify-between gap-4 text-white/60"><span><span style={{ color: C.lime }}>●</span> Faturado</span><span className="tabular-nums text-white">{brl(h.revenue)}</span></p>
          <p className="flex justify-between gap-4 text-white/60"><span><span style={{ color: C.cyan }}>●</span> Investido</span><span className="tabular-nums text-white">{brl(h.spend)}</span></p>
          <p className="flex justify-between gap-4 text-white/60"><span>Pedidos</span><span className="tabular-nums text-white">{h.orders}</span></p>
        </div>
      )}
    </div>
  );
}

/** Funil de impressões até o dinheiro recebido, com a taxa entre as etapas. */
function Funnel({ t }: { t: TrafficTotals }) {
  const steps = [
    { label: 'Impressões', v: t.impressions, color: C.sky },
    { label: 'Cliques', v: t.clicks, color: C.cyan },
    { label: 'Conversas', v: t.conversations, color: C.violet },
    { label: 'Pedidos', v: t.orders, color: C.amber },
    { label: 'Entregues', v: t.delivered, color: C.mint },
  ];
  const max = Math.max(1, ...steps.map((s) => s.v));
  // escala log para impressões não esmagarem as outras etapas
  const w = (v: number) => (v <= 0 ? 4 : 12 + 88 * (Math.log10(v + 1) / Math.log10(max + 1)));
  return (
    <div className="space-y-2.5">
      {steps.map((s, i) => {
        const prev = i > 0 ? steps[i - 1]!.v : null;
        const rate = prev !== null ? div(s.v, prev) : null;
        return (
          <div key={s.label}>
            {i > 0 && <p className="mb-1 pl-1 text-[10px] uppercase tracking-[.14em] text-white/30">↳ {pct(rate)} {i === 1 ? '(CTR)' : ''}</p>}
            <div className="relative h-10 overflow-hidden rounded-xl bg-white/[.03]">
              <div className="td-growx absolute inset-y-0 left-0 rounded-xl" style={{ width: `${w(s.v)}%`, '--d': `${i * 120}ms`,
                background: `linear-gradient(90deg, ${s.color}55, ${s.color}22)`, boxShadow: `inset 0 0 0 1px ${s.color}55, 0 0 24px ${s.color}22` } as React.CSSProperties}>
                <span className="td-scan rounded-xl" />
              </div>
              <div className="relative flex h-full items-center justify-between px-3 text-sm">
                <span className="font-medium text-white/80">{s.label}</span>
                <span className="font-bold tabular-nums text-white"><Count value={s.v} format={int} /></span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Hours({ hours }: { hours: Data['hours'] }) {
  const max = Math.max(1, ...hours.map((h) => h.orders + h.conversations));
  const best = hours.reduce((a, h) => (h.orders > a.orders ? h : a), hours[0] ?? { h: 0, orders: 0, conversations: 0, revenueCents: 0 });
  return (
    <div>
      <div className="flex h-36 items-end gap-[3px]">
        {hours.map((h) => {
          const tot = h.orders + h.conversations;
          return (
            <div key={h.h} className="group relative flex h-full flex-1 flex-col justify-end" title={`${String(h.h).padStart(2, '0')}h · ${h.conversations} conversas · ${h.orders} pedidos · ${brl(h.revenueCents)}`}>
              <div className="td-grow flex w-full flex-col justify-end overflow-hidden rounded-t-[4px]" style={{ height: `${Math.max(3, (tot / max) * 100)}%`, '--d': `${h.h * 25}ms` } as React.CSSProperties}>
                <div style={{ flex: h.conversations || 0.0001, background: `${C.violet}66` }} />
                <div style={{ flex: h.orders || 0.0001, background: C.lime, boxShadow: `0 0 12px ${C.lime}88` }} />
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex justify-between text-[10px] text-white/30"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>23h</span></div>
      <p className="mt-3 text-xs text-white/50">
        <span style={{ color: C.lime }}>■</span> pedidos <span className="ml-2" style={{ color: C.violet }}>■</span> conversas
        {best.orders > 0 && <span className="ml-3">· pico de vendas às <strong className="text-white">{String(best.h).padStart(2, '0')}h</strong></span>}
      </p>
    </div>
  );
}

const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
function Weekdays({ weekdays }: { weekdays: Data['weekdays'] }) {
  const max = Math.max(1, ...weekdays.map((w) => w.orders));
  return (
    <div className="grid grid-cols-7 gap-1.5">
      {weekdays.map((w) => (
        <div key={w.d} className="text-center">
          <div className="mx-auto grid aspect-square w-full place-items-center rounded-lg text-xs font-bold tabular-nums text-white"
            style={{ background: `rgba(184,236,132,${0.06 + 0.5 * (w.orders / max)})`, boxShadow: w.orders === max && w.orders > 0 ? `0 0 18px ${C.lime}55` : undefined }}>
            {w.orders}
          </div>
          <p className="mt-1 text-[10px] text-white/40">{WD[w.d]}</p>
        </div>
      ))}
    </div>
  );
}

function Platforms({ rows }: { rows: MarketingRow[] }) {
  const items = rows.filter((r) => r.spendCents > 0 || r.revenueCents > 0);
  const total = items.reduce((a, r) => a + r.spendCents, 0);
  const R = 42; const L = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div className="flex items-center gap-5">
      <svg viewBox="0 0 110 110" className="h-28 w-28 shrink-0 -rotate-90" aria-hidden>
        <circle cx={55} cy={55} r={R} fill="none" stroke="rgba(255,255,255,.07)" strokeWidth={12} />
        {total > 0 && items.filter((r) => r.spendCents > 0).map((r) => {
          const part = r.spendCents / total; const off = acc; acc += part;
          const color = (PLATFORM[r.key] ?? PLATFORM.other!).color;
          return <circle key={r.key} cx={55} cy={55} r={R} fill="none" stroke={color} strokeWidth={12} strokeDasharray={`${part * L} ${L}`}
            strokeDashoffset={-off * L} style={{ filter: `drop-shadow(0 0 4px ${color})`, transition: 'stroke-dasharray 1s' }} />;
        })}
      </svg>
      <ul className="min-w-0 flex-1 space-y-2 text-sm">
        {items.length === 0 && <li className="text-white/40">Sem investimento no período.</li>}
        {items.map((r) => {
          const p = PLATFORM[r.key] ?? PLATFORM.other!;
          return (
            <li key={r.key} className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2 text-white/75"><span className="h-2 w-2 shrink-0 rounded-full" style={{ background: p.color, boxShadow: `0 0 8px ${p.color}` }} />{p.label}</span>
              <span className="text-right tabular-nums text-white">{brlShort(r.spendCents)} <span className="ml-1 text-xs text-white/40">{roasFmt(r.roas)}</span></span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Campaigns({ rows }: { rows: MarketingRow[] }) {
  const list = rows.filter((r) => r.key !== 'none').slice(0, 8);
  const maxSpend = Math.max(1, ...list.map((r) => r.spendCents));
  if (list.length === 0) return <p className="text-sm text-white/40">Nenhuma campanha com movimento no período.</p>;
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-[1fr_auto_auto_auto] gap-3 px-2 pb-1 text-[10px] uppercase tracking-[.14em] text-white/30">
        <span>Campanha</span><span className="w-24 text-right">Investido</span><span className="w-14 text-right">Pedidos</span><span className="w-16 text-right">ROAS</span>
      </div>
      {list.map((r, i) => {
        const p = PLATFORM[r.platform ?? 'other'] ?? PLATFORM.other!;
        const tone = r.roas === null ? 'text-white/40' : r.roas < 1 ? 'text-rose-300' : r.roas < 2 ? 'text-amber-200' : 'text-lime-300';
        return (
          <div key={r.key} className="td-in relative grid grid-cols-[1fr_auto_auto_auto] items-center gap-3 overflow-hidden rounded-xl px-2 py-2.5 hover:bg-white/[.04]" style={{ '--i': i } as React.CSSProperties}>
            <div className="td-growx absolute inset-y-1 left-0 rounded-lg" style={{ width: `${(r.spendCents / maxSpend) * 100}%`, background: `linear-gradient(90deg, ${p.color}1f, transparent)`, '--d': `${i * 80}ms` } as React.CSSProperties} />
            <span className="relative flex min-w-0 items-center gap-2"><span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: p.color }} />
              <span className="truncate text-sm text-white/85" title={r.label ?? ''}>{r.label ?? 'Sem nome'}</span></span>
            <span className="relative w-24 text-right text-sm tabular-nums text-white">{brlShort(r.spendCents)}</span>
            <span className="relative w-14 text-right text-sm tabular-nums text-white/80">{r.orders}</span>
            <span className={`relative w-16 text-right text-sm font-bold tabular-nums ${tone}`}>{roasFmt(r.roas)}</span>
          </div>
        );
      })}
    </div>
  );
}

function Panel({ i, title, hint, children, className = '' }: { i: number; title: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`td-card td-in rounded-2xl p-5 ${className}`} style={{ '--i': i } as React.CSSProperties}>
      <header className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold tracking-wide text-white">{title}</h2>
        {hint && <span className="text-[11px] text-white/35">{hint}</span>}
      </header>
      {children}
    </section>
  );
}

const PRESETS = [
  { label: 'Hoje', days: 1 }, { label: '7 dias', days: 7 }, { label: '30 dias', days: 30 }, { label: '90 dias', days: 90 },
];

export function TrafficDashboard({ data, today, accounts, lastSync, connectHref }: {
  data: Data; today: string; accounts: number; lastSync: string | null; connectHref: string | null;
}) {
  const t = data.totals; const p = data.prev;
  const days = useMemo(() => {
    const by = new Map(data.days.map((d) => [d.key.slice(0, 10), d]));
    return isoDays(data.from, data.to).map((day) => {
      const r = by.get(day);
      return { day, spend: r?.spendCents ?? 0, revenue: r?.revenueCents ?? 0, orders: r?.orders ?? 0, clicks: r?.clicks ?? 0, conversations: r?.conversations ?? 0 };
    });
  }, [data]);
  const net = t.attributedReceivedCents - t.spendCents; const prevNet = p.attributedReceivedCents - p.spendCents;
  const ticket = div(t.revenueCents, t.orders); const prevTicket = div(p.revenueCents, p.orders);
  const cpc = div(t.spendCents, t.clicks); const ctr = div(t.clicks, t.impressions); const cpm = t.impressions > 0 ? (t.spendCents / t.impressions) * 1000 : null;
  const cpl = div(t.spendCents, t.conversations); const conv = div(t.orders, t.conversations);
  const preset = (n: number) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - (n - 1)); return `?de=${d.toISOString().slice(0, 10)}&ate=${today}`; };
  const len = days.length;

  return (
    <div className="td-shell relative -mx-4 overflow-hidden rounded-none px-4 py-6 text-white sm:-mx-0 sm:rounded-3xl sm:px-6 lg:px-8">
      <div className="td-grid pointer-events-none absolute inset-0" />
      <div className="relative space-y-5">
        {/* Cabeçalho */}
        <div className="td-in flex flex-wrap items-end justify-between gap-4" style={{ '--i': 0 } as React.CSSProperties}>
          <div>
            <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.2em] text-lime-300/80">
              <span className="relative flex h-2 w-2"><span className="absolute inset-0 animate-ping rounded-full bg-lime-400 opacity-75" /><span className="relative h-2 w-2 rounded-full bg-lime-400" /></span>
              Painel de tráfego
            </p>
            <h2 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">{ddmm(data.from)} → {ddmm(data.to)}</h2>
            <p className="mt-1 text-xs text-white/45">
              {accounts > 0 ? `${accounts} conta(s) de anúncio importando` : 'Nenhuma conta de anúncio conectada'}
              {lastSync && ` · última importação ${lastSync}`} · comparado com {ddmm(data.prevFrom)} → {ddmm(data.prevTo)}
            </p>
          </div>
          <nav className="flex flex-wrap gap-1.5" aria-label="Período rápido">
            {PRESETS.map((x) => {
              const active = len === x.days && data.to === today;
              return <Link key={x.label} href={preset(x.days)} className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${active ? 'border-lime-300/60 bg-lime-300/15 text-lime-200 shadow-[0_0_18px_rgba(184,236,132,.25)]' : 'border-white/10 text-white/60 hover:border-white/25 hover:text-white'}`}>{x.label}</Link>;
            })}
          </nav>
        </div>

        {accounts === 0 && connectHref && (
          <Link href={connectHref} className="td-in flex items-center justify-between gap-3 rounded-2xl border border-cyan-300/30 bg-cyan-300/[.07] px-4 py-3 text-sm text-cyan-100" style={{ '--i': 1 } as React.CSSProperties}>
            Conecte a conta de anúncios para o investimento entrar sozinho todo dia. <span className="font-semibold">Conectar →</span>
          </Link>
        )}

        {/* Destaques */}
        <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr_1fr]">
          <section className="td-card td-in relative overflow-hidden rounded-2xl p-5" style={{ '--i': 1 } as React.CSSProperties}>
            <span className="td-scan" />
            <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-white/45">Retorno</p>
            <RoasGauge roas={t.roas} booked={t.roasBooked} />
            <div className="mt-2 text-center"><Delta now={t.roas} prev={p.roas} /></div>
          </section>
          <section className="td-card td-in relative overflow-hidden rounded-2xl p-5" style={{ '--i': 2 } as React.CSSProperties}>
            <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-white/45">Faturado com anúncios</p>
            <p className="mt-3 text-4xl font-bold tabular-nums" style={{ color: C.lime, textShadow: `0 0 30px ${C.lime}55` }}><Count value={t.attributedRevenueCents} format={brlShort} /></p>
            <Delta now={t.attributedRevenueCents} prev={p.attributedRevenueCents} />
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/10 pt-3 text-sm">
              <div><p className="text-[11px] text-white/40">Recebido</p><p className="font-semibold tabular-nums">{brlShort(t.attributedReceivedCents)}</p></div>
              <div><p className="text-[11px] text-white/40">Todas as vendas</p><p className="font-semibold tabular-nums">{brlShort(t.revenueCents)}</p></div>
            </div>
          </section>
          <section className="td-card td-in relative overflow-hidden rounded-2xl p-5" style={{ '--i': 3 } as React.CSSProperties}>
            <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-white/45">Investido</p>
            <p className="mt-3 text-4xl font-bold tabular-nums" style={{ color: C.cyan, textShadow: `0 0 30px ${C.cyan}55` }}><Count value={t.spendCents} format={brlShort} /></p>
            <Delta now={t.spendCents} prev={p.spendCents} invert />
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/10 pt-3 text-sm">
              <div><p className="text-[11px] text-white/40">Saldo (recebido − investido)</p>
                <p className={`font-semibold tabular-nums ${net < 0 ? 'text-rose-300' : 'text-lime-300'}`}>{brlShort(net)}</p></div>
              <div><p className="text-[11px] text-white/40">Período anterior</p><p className="font-semibold tabular-nums text-white/70">{brlShort(prevNet)}</p></div>
            </div>
          </section>
        </div>

        {/* Indicadores */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Kpi i={4} label="Pedidos" value={t.orders} format={int} color={C.amber} spark={days.map((d) => d.orders)} now={t.orders} prev={p.orders} />
          <Kpi i={5} label="CPA" value={t.cpaCents} format={brl} color={C.rose} now={t.cpaCents} prev={p.cpaCents} invert />
          <Kpi i={6} label="Ticket médio" value={ticket} format={brl} color={C.mint} now={ticket} prev={prevTicket} />
          <Kpi i={7} label="Conversas" value={t.conversations} format={int} color={C.violet} spark={days.map((d) => d.conversations)} now={t.conversations} prev={p.conversations} />
          <Kpi i={8} label="Custo por conversa" value={cpl} format={brl} color={C.violet} now={cpl} prev={div(p.spendCents, p.conversations)} invert />
          <Kpi i={9} label="Conversa → pedido" value={conv === null ? null : conv * 100} format={(v) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`} color={C.amber}
            now={conv} prev={div(p.orders, p.conversations)} />
          <Kpi i={10} label="Cliques" value={t.clicks} format={int} color={C.cyan} spark={days.map((d) => d.clicks)} now={t.clicks} prev={p.clicks} />
          <Kpi i={11} label="CPC" value={cpc} format={brl} color={C.cyan} now={cpc} prev={div(p.spendCents, p.clicks)} invert />
          <Kpi i={12} label="CTR" value={ctr === null ? null : ctr * 100} format={(v) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`} color={C.sky}
            now={ctr} prev={div(p.clicks, p.impressions)} />
          <Kpi i={13} label="CPM" value={cpm} format={brl} color={C.sky} now={cpm} prev={p.impressions > 0 ? (p.spendCents / p.impressions) * 1000 : null} invert />
          <Kpi i={14} label="Impressões" value={t.impressions} format={(v) => (v >= 1e4 ? `${(v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : int(v))} color={C.sky}
            now={t.impressions} prev={p.impressions} />
          <Kpi i={15} label="Frustrado" value={t.frustratedCents} format={brl} color={C.rose} sub="pedidos não pagos" />
        </div>

        {/* Gráfico + funil */}
        <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
          <Panel i={16} title="Investido × faturado por dia" hint="passe o mouse">
            <div className="mb-2 flex gap-4 text-xs text-white/55">
              <span><span style={{ color: C.lime }}>━</span> Faturado</span><span><span style={{ color: C.cyan }}>━</span> Investido</span>
            </div>
            <DailyChart days={days} />
          </Panel>
          <Panel i={17} title="Funil" hint="do anúncio à entrega">
            <Funnel t={t} />
          </Panel>
        </div>

        {/* Campanhas + plataformas + horários */}
        <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
          <Panel i={18} title="Campanhas" hint="ordenadas por investimento">
            <Campaigns rows={data.campaigns} />
          </Panel>
          <div className="space-y-4">
            <Panel i={19} title="Por plataforma"><Platforms rows={data.platforms} /></Panel>
            <Panel i={20} title="Dias da semana" hint="pedidos"><Weekdays weekdays={data.weekdays} /></Panel>
          </div>
        </div>

        <Panel i={21} title="Horários" hint="no fuso do negócio">
          <Hours hours={data.hours} />
        </Panel>

        <p className="text-[11px] leading-relaxed text-white/35">
          Faturado e ROAS contam só pedidos atribuídos a campanhas (primeiro toque: anúncio do WhatsApp, código #XXXXX ou origem informada pela equipe).
          ROAS principal sobre o recebido (dinheiro no caixa); o vendido aparece ao lado. Saldo não desconta custo de produto nem frete.
        </p>
      </div>
    </div>
  );
}
