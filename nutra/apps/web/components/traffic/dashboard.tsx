'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useChartWidth } from '@/components/ui/use-chart-width';
import Link from 'next/link';
import type { TrafficAd, TrafficDashboard as Data, TrafficTotals } from '@nutra/domain';

// ---------------------------------------------------------------------
// Formatação (centavos inteiros vindos do banco)
// ---------------------------------------------------------------------
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const brlShort = (c: number) => {
  const v = c / 100; const a = Math.abs(v);
  if (a >= 1e6) return `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (a >= 1e4) return `R$ ${(v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return brl(c);
};
const int = (v: number) => Math.round(v).toLocaleString('pt-BR');
const compact = (v: number) => (v >= 1e4 ? `${(v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : int(v));
const pct = (v: number | null, d = 1) => (v === null || !isFinite(v) ? '—' : `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: d })}%`);
const roasFmt = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}×`);
const div = (a: number, b: number) => (b > 0 ? a / b : null);
const isoDays = (from: string, to: string) => {
  const out: string[] = []; const d = new Date(`${from}T12:00:00Z`); const end = new Date(`${to}T12:00:00Z`);
  while (d <= end && out.length < 800) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
};
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const css = (v: Record<string, string | number>) => v as React.CSSProperties;

// Paleta da marca (tailwind.config.ts): forest, leaf, lime
const K = { forest: '#132B24', forest300: '#6F9A86', forest100: '#D6E4DD', leaf: '#44904F', lime: '#B8EC84', lime300: '#CFF5A8' };
const PLATFORM: Record<string, string> = { meta: 'Meta', google: 'Google', tiktok: 'TikTok', organic: 'Orgânico', other: 'Outros' };

function useReducedMotion() {
  const [r, setR] = useState(false);
  useEffect(() => { setR(window.matchMedia('(prefers-reduced-motion: reduce)').matches); }, []);
  return r;
}

/** Número que corre até o valor (e corre de novo quando o auto-refresh muda o valor). */
function Count({ value, format }: { value: number; format: (v: number) => string }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(reduced ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (reduced) { setShown(value); return; }
    const start = performance.now(); const a = from.current; let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / 1000); const e = 1 - Math.pow(1 - k, 4);
      setShown(a + (value - a) * e);
      if (k < 1) raf = requestAnimationFrame(tick); else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced]);
  return <>{format(shown)}</>;
}

/** Variação contra o período anterior. `invert` quando cair é bom (custos). */
function Delta({ now, prev, invert = false, dark = false }: { now: number | null; prev: number | null; invert?: boolean; dark?: boolean }) {
  if (now === null || prev === null || prev === 0) return <span className={`text-xs ${dark ? 'text-white/35' : 'text-forest-300'}`}>sem comparação</span>;
  const d = (now - prev) / Math.abs(prev);
  if (Math.abs(d) < 0.005) return <span className={`text-xs ${dark ? 'text-white/45' : 'text-forest-400'}`}>igual ao anterior</span>;
  const good = invert ? d < 0 : d > 0;
  const tone = dark ? (good ? 'text-lime-300' : 'text-amber-200') : (good ? 'text-leaf-600' : 'text-amber-700');
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-semibold tabular-nums ${tone}`}>
      {d > 0 ? '↑' : '↓'} {Math.abs(d * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%
    </span>
  );
}

function Spark({ values }: { values: number[] }) {
  if (values.length < 2 || values.every((v) => v === 0)) return null;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${27 - (v / max) * 24}`).join(' ');
  return (
    <svg viewBox="0 0 100 28" preserveAspectRatio="none" className="h-7 w-full" aria-hidden>
      <polyline points={pts} fill="none" stroke={K.leaf} strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" className="td-draw" style={css({ '--len': 400 })} />
    </svg>
  );
}

/** Anel do ROAS (0× a 5×) com a marca do empate (1×). */
function RoasRing({ roas }: { roas: number | null }) {
  const v = roas ?? 0; const R = 54; const L = 2 * Math.PI * R; const k = Math.max(0, Math.min(1, v / 5));
  const color = roas === null ? 'rgba(255,255,255,.25)' : v < 1 ? '#FCD34D' : K.lime;
  const a = (1 / 5) * 2 * Math.PI - Math.PI / 2; // posição do 1×
  return (
    <div className="relative mx-auto grid h-36 w-36 shrink-0 place-items-center sm:mx-0">
      <svg viewBox="0 0 128 128" className="absolute inset-0 h-full w-full" aria-hidden>
        <circle cx={64} cy={64} r={R} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth={6} />
        <circle cx={64} cy={64} r={R} fill="none" stroke={color} strokeWidth={6} strokeLinecap="round" transform="rotate(-90 64 64)"
          strokeDasharray={L} strokeDashoffset={L * (1 - k)} className="td-ring" style={css({ '--len': L })} />
        <line x1={64 + Math.cos(a) * (R - 7)} y1={64 + Math.sin(a) * (R - 7)} x2={64 + Math.cos(a) * (R + 7)} y2={64 + Math.sin(a) * (R + 7)}
          stroke="rgba(255,255,255,.5)" strokeWidth={1.5} />
      </svg>
      <div className="text-center">
        <p className="text-[28px] font-bold leading-none tabular-nums text-white">{roas === null ? '—' : <Count value={roas} format={roasFmt} />}</p>
        <p className="mt-1 font-mono text-[10px] uppercase tracking-[.18em] text-lime-200/60">ROAS</p>
      </div>
    </div>
  );
}

function HeroStat({ label, value, children }: { label: string; value: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-lime-100/55">{label}</p>
      <p className="mt-1.5 truncate text-[26px] font-bold max-lg:text-[20px] leading-tight tabular-nums text-white">{value}</p>
      <div className="mt-1">{children}</div>
    </div>
  );
}

function Kpi({ i, label, value, format, now, prev, invert, spark }: {
  i: number; label: string; value: number | null; format: (v: number) => string;
  now: number | null; prev: number | null; invert?: boolean; spark?: number[];
}) {
  return (
    <div className="card td-in flex flex-col p-4" style={css({ '--i': i })}>
      <p className="text-xs font-medium text-forest-400">{label}</p>
      <p className="mt-1.5 text-2xl font-bold tabular-nums text-forest-900">{value === null ? '—' : <Count value={value} format={format} />}</p>
      <div className="mt-0.5"><Delta now={now} prev={prev} invert={invert} /></div>
      {spark && <div className="mt-auto pt-2"><Spark values={spark} /></div>}
    </div>
  );
}

function Panel({ i, title, aside, children }: { i: number; title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="card td-in" style={css({ '--i': i })}>
      <header className="mb-4 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-forest-900">{title}</h3>
        {aside && <div className="text-xs text-forest-400">{aside}</div>}
      </header>
      {children}
    </section>
  );
}

/** Investido × faturado por dia, com a linha se desenhando e leitura ao passar o mouse. */
export function DailyChart({ days }: { days: { day: string; spend: number; revenue: number; orders: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const W = useChartWidth(ref, 720); const H = W < 480 ? 210 : 280; const P = { l: 4, r: 4, t: 12, b: 24 };
  const max = Math.max(1, ...days.map((d) => Math.max(d.spend, d.revenue)));
  const x = (i: number) => P.l + (days.length <= 1 ? (W - P.l - P.r) / 2 : (i / (days.length - 1)) * (W - P.l - P.r));
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b);
  const path = (k: 'spend' | 'revenue') => days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join(' ');
  const area = (k: 'spend' | 'revenue') => `${path(k)} L${x(days.length - 1)},${H - P.b} L${x(0)},${H - P.b} Z`;
  const onMove = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect(); if (!r || days.length === 0) return;
    const i = Math.round(((((e.clientX - r.left) / r.width) * W - P.l) / (W - P.l - P.r)) * (days.length - 1));
    setHover(Math.max(0, Math.min(days.length - 1, i)));
  };
  const step = Math.max(1, Math.ceil(days.length / (W < 480 ? 4 : 6)));
  const h = hover !== null ? days[hover] : null;
  const hasRevenue = days.some((d) => d.revenue > 0);
  return (
    <div className="relative">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="w-full touch-none" style={{ height: H }} onPointerMove={onMove} onPointerLeave={() => setHover(null)}
        role="img" aria-label="Investido e faturado por dia">
        <defs>
          <linearGradient id="tdRev" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={K.lime} stopOpacity=".55" /><stop offset="1" stopColor={K.lime} stopOpacity="0" /></linearGradient>
          <linearGradient id="tdSp" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={K.forest300} stopOpacity=".18" /><stop offset="1" stopColor={K.forest300} stopOpacity="0" /></linearGradient>
        </defs>
        {[0, 0.5, 1].map((g) => <line key={g} x1={P.l} x2={W - P.r} y1={y(max * g)} y2={y(max * g)} stroke={K.forest100} strokeOpacity={0.6} />)}
        {days.length > 1 && <>
          <path d={area('spend')} fill="url(#tdSp)" className="td-fade" />
          {hasRevenue && <path d={area('revenue')} fill="url(#tdRev)" className="td-fade" />}
          <path d={path('spend')} fill="none" stroke={K.forest} strokeWidth={1.6} strokeLinejoin="round" className="td-draw" style={css({ '--len': 3000 })} />
          {hasRevenue && <path d={path('revenue')} fill="none" stroke={K.leaf} strokeWidth={2.2} strokeLinejoin="round" className="td-draw" style={css({ '--len': 3000, '--d': '150ms' })} />}
        </>}
        {days.map((d, i) => (i % step === 0 || i === days.length - 1) && (
          <text key={d.day} x={x(i)} y={H - 6} fill={K.forest300} fontSize={11} textAnchor={i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle'}>{ddmm(d.day)}</text>
        ))}
        {h && hover !== null && <>
          <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke={K.forest300} strokeDasharray="2 3" />
          <circle cx={x(hover)} cy={y(h.spend)} r={4} fill="#fff" stroke={K.forest} strokeWidth={2} />
          {hasRevenue && <circle cx={x(hover)} cy={y(h.revenue)} r={4} fill="#fff" stroke={K.leaf} strokeWidth={2} />}
        </>}
      </svg>
      {h && hover !== null && (
        <div className="pointer-events-none absolute top-0 z-10 w-40 whitespace-nowrap rounded-xl border border-forest-100 bg-white px-3 py-2 text-xs shadow-soft"
          style={{ left: `clamp(0px, calc(${(x(hover) / W) * 100}% - 80px), calc(100% - 160px))` }}>
          <p className="font-semibold text-forest-900">{ddmm(h.day)}</p>
          <p className="mt-1 flex justify-between gap-3 text-forest-500"><span>Investido</span><span className="shrink-0 tabular-nums text-forest-900">{brl(h.spend)}</span></p>
          <p className="flex justify-between gap-3 text-forest-500"><span>Faturado</span><span className="shrink-0 tabular-nums text-forest-900">{brl(h.revenue)}</span></p>
          <p className="flex justify-between gap-3 text-forest-500"><span>Pedidos</span><span className="shrink-0 tabular-nums text-forest-900">{h.orders}</span></p>
        </div>
      )}
    </div>
  );
}

/** Funil do anúncio à entrega; as taxas de mídia (CTR, CPC, CPM) ficam na própria etapa. */
function Funnel({ t }: { t: TrafficTotals }) {
  const cpm = t.impressions > 0 ? (t.spendCents / t.impressions) * 1000 : null;
  const cpc = div(t.spendCents, t.clicks);
  const steps = [
    { label: 'Impressões', v: t.impressions, note: cpm === null ? null : `CPM ${brl(cpm)}` },
    { label: 'Cliques', v: t.clicks, note: `CTR ${pct(div(t.clicks, t.impressions), 2)}${cpc === null ? '' : ` · CPC ${brl(cpc)}`}` },
    { label: 'Conversas', v: t.conversations, note: `${pct(div(t.conversations, t.clicks))} dos cliques` },
    { label: 'Pedidos', v: t.orders, note: `${pct(div(t.orders, t.conversations))} das conversas` },
    { label: 'Entregues', v: t.delivered, note: `${pct(div(t.delivered, t.orders))} dos pedidos` },
  ];
  const max = Math.max(1, ...steps.map((s) => s.v));
  // escala logarítmica: impressões não esmagam as etapas seguintes
  const w = (v: number) => (v <= 0 ? 0 : 6 + 94 * (Math.log10(v + 1) / Math.log10(max + 1)));
  return (
    <ol className="space-y-4">
      {steps.map((s, i) => (
        <li key={s.label}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="text-forest-600">{s.label}</span>
            <span className="font-semibold tabular-nums text-forest-900"><Count value={s.v} format={compact} /></span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-forest-50">
            <div className="td-growx h-full rounded-full" style={css({ width: `${w(s.v)}%`, '--d': `${200 + i * 110}ms`, background: `linear-gradient(90deg, ${K.lime300}, ${K.leaf})` })} />
          </div>
          {s.note && <p className="mt-1 font-mono text-[10.5px] text-forest-300">{s.note}</p>}
        </li>
      ))}
    </ol>
  );
}

type Row = { key: string; name: string; sub: string | null; spendCents: number; orders: number; profitCents: number; roas: number | null };

function Ranking({ rows, empty }: { rows: Row[]; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.spendCents));
  if (rows.length === 0) return <p className="py-6 text-center text-sm text-forest-400">{empty}</p>;
  return (
    <div className="-mx-1">
      <div className="grid grid-cols-[1fr_84px_52px_84px_52px] gap-3 px-1 pb-2 text-[11px] font-medium text-forest-300">
        <span /><span className="text-right">Investido</span><span className="text-right">Vendas</span><span className="text-right">Lucro</span><span className="text-right">ROAS</span>
      </div>
      <ul className="divide-y divide-forest-50">
        {rows.map((r, i) => (
          <li key={r.key} className="grid grid-cols-[1fr_84px_52px_84px_52px] items-center gap-3 px-1 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm text-forest-900" title={r.name}>{r.name}</p>
              <div className="mt-1.5 flex items-center gap-2">
                <div className="h-1 flex-1 overflow-hidden rounded-full bg-forest-50">
                  <div className="td-growx h-full rounded-full bg-lime-400" style={css({ width: `${(r.spendCents / max) * 100}%`, '--d': `${300 + i * 90}ms` })} />
                </div>
                {r.sub && <span className="max-w-[45%] shrink-0 truncate text-[10.5px] text-forest-300" title={r.sub}>{r.sub}</span>}
              </div>
            </div>
            <span className="text-right text-sm tabular-nums text-forest-800">{brlShort(r.spendCents)}</span>
            <span className="text-right text-sm tabular-nums text-forest-800">{r.orders}</span>
            <span className={`text-right text-sm font-semibold tabular-nums ${r.orders === 0 && r.profitCents <= 0 ? 'text-forest-300' : r.profitCents < 0 ? 'text-amber-700' : 'text-leaf-600'}`}>{brlShort(r.profitCents)}</span>
            <span className={`text-right text-sm tabular-nums ${r.roas === null ? 'text-forest-300' : r.roas < 1 ? 'text-amber-700' : 'text-forest-800'}`}>{roasFmt(r.roas)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Campanhas ou criativos (anúncios), os 6 que mais investiram, com lucro já descontado o custo dos produtos e do frete. */
function Performance({ campaigns, ads }: { campaigns: Data['campaigns']; ads: TrafficAd[] }) {
  const [view, setView] = useState<'c' | 'a'>('c');
  const cRows: Row[] = campaigns.filter((r) => r.key !== 'none' && (r.spendCents > 0 || r.orders > 0)).slice(0, 6).map((r) => ({
    key: r.key, name: r.label ?? 'Sem nome', sub: PLATFORM[r.platform ?? 'other'] ?? r.platform, spendCents: r.spendCents, orders: r.orders, profitCents: r.profitCents, roas: r.roas,
  }));
  const aRows: Row[] = ads.slice(0, 6).map((a) => ({
    key: a.adId, name: a.name ?? `Anúncio ${a.adId}`, sub: [a.adset, a.campaign].filter(Boolean).join(' · ') || null,
    spendCents: a.spendCents, orders: a.orders, profitCents: a.profitCents, roas: a.roas,
  }));
  return (
    <section className="card td-in" style={css({ '--i': 8 })}>
      <header className="mb-4 flex items-center justify-between gap-3">
        <div className="tabs !p-0.5" role="tablist" aria-label="Ver por">
          <button type="button" role="tab" className="tab !py-1 text-[13px]" aria-current={view === 'c' ? 'page' : undefined} aria-selected={view === 'c'} onClick={() => setView('c')}>Campanhas</button>
          <button type="button" role="tab" className="tab !py-1 text-[13px]" aria-current={view === 'a' ? 'page' : undefined} aria-selected={view === 'a'} onClick={() => setView('a')}>Criativos</button>
        </div>
        <span className="text-xs text-forest-400">os que mais investiram</span>
      </header>
      {view === 'c'
        ? <Ranking rows={cRows} empty="Nenhuma campanha com movimento no período." />
        : <Ranking rows={aRows} empty="Os criativos aparecem após a próxima importação da Meta ou quando chegar conversa de anúncio." />}
    </section>
  );
}

const WD = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const WD_FULL = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
/** Quando as pessoas chamam e compram: barras por hora + faixa dos dias da semana. */
function Rhythm({ hours, weekdays }: { hours: Data['hours']; weekdays: Data['weekdays'] }) {
  const metric = (h: { conversations: number; orders: number }) => h.conversations + h.orders;
  const total = hours.reduce((a, h) => a + metric(h), 0);
  if (total === 0 || !hours[0] || !weekdays[0]) return <p className="py-10 text-center text-sm text-forest-400">Aparece quando chegarem conversas ou pedidos no período.</p>;
  const max = Math.max(1, ...hours.map(metric));
  const peak = hours.reduce((a, h) => (metric(h) > metric(a) ? h : a), hours[0]);
  const wmax = Math.max(1, ...weekdays.map(metric));
  const best = weekdays.reduce((a, w) => (metric(w) > metric(a) ? w : a), weekdays[0]);
  return (
    <div>
      <div className="flex h-28 items-end gap-[3px]">
        {hours.map((h) => (
          <div key={h.h} className="flex h-full flex-1 items-end" title={`${String(h.h).padStart(2, '0')}h · ${h.conversations} conversas · ${h.orders} pedidos`}>
            <div className={`td-grow w-full rounded-t-[3px] ${h.h === peak.h ? 'bg-leaf-500' : 'bg-lime-300'}`}
              style={css({ height: `${Math.max(2, (metric(h) / max) * 100)}%`, '--d': `${h.h * 20}ms` })} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between font-mono text-[10px] text-forest-300"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>23h</span></div>
      <div className="mt-5 grid grid-cols-7 gap-1.5">
        {weekdays.map((w) => (
          <div key={w.d} className="text-center" title={`${WD_FULL[w.d]}: ${w.conversations} conversas · ${w.orders} pedidos`}>
            <div className="h-6 rounded-md" style={{ background: `rgba(68,144,79,${0.06 + 0.6 * (metric(w) / wmax)})` }} />
            <p className="mt-1 font-mono text-[10px] text-forest-300">{WD[w.d]}</p>
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs text-forest-500">
        Mais movimento às <strong className="font-semibold text-forest-900">{String(peak.h).padStart(2, '0')}h</strong>; o melhor dia é <strong className="font-semibold text-forest-900">{WD_FULL[best.d]}</strong>.
      </p>
    </div>
  );
}

const PRESETS = [{ label: 'Hoje', days: 1 }, { label: '7 dias', days: 7 }, { label: '30 dias', days: 30 }, { label: '90 dias', days: 90 }];

export function TrafficDashboard({ data, today, accounts, lastSync, connectHref }: {
  data: Data; today: string; accounts: number; lastSync: string | null; connectHref: string | null;
}) {
  const t = data.totals; const p = data.prev;
  const days = useMemo(() => {
    const by = new Map(data.days.map((d) => [d.key.slice(0, 10), d]));
    return isoDays(data.from, data.to).map((day) => {
      const r = by.get(day);
      return { day, spend: r?.spendCents ?? 0, revenue: r?.revenueCents ?? 0, orders: r?.orders ?? 0, conversations: r?.conversations ?? 0 };
    });
  }, [data]);
  const cpl = div(t.spendCents, t.conversations);
  const preset = (n: number) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - (n - 1)); return `?de=${d.toISOString().slice(0, 10)}&ate=${today}`; };

  return (
    <div className="space-y-4">
      {/* Período */}
      <div className="td-in flex flex-wrap items-center justify-between gap-3" style={css({ '--i': 0 })}>
        <div className="flex items-center gap-2.5 text-sm text-forest-500">
          <span className="relative flex h-2 w-2"><span className="absolute inset-0 animate-ping rounded-full bg-leaf-400 opacity-60" /><span className="relative h-2 w-2 rounded-full bg-leaf-500" /></span>
          <span><strong className="font-semibold text-forest-900">{ddmm(data.from)} – {ddmm(data.to)}</strong>
            <span className="hidden sm:inline">{accounts > 0 ? ` · ${accounts} conta(s) de anúncio` : ''}{lastSync ? ` · importado ${lastSync}` : ''}</span></span>
        </div>
        <nav className="tabs" aria-label="Período rápido">
          {PRESETS.map((x) => (
            <Link key={x.label} href={preset(x.days)} className="tab" aria-current={days.length === x.days && data.to === today ? 'page' : undefined}>{x.label}</Link>
          ))}
        </nav>
      </div>

      {accounts === 0 && connectHref && (
        <Link href={connectHref} className="td-in flex items-center justify-between gap-3 rounded-2xl border border-lime-300 bg-lime-50 px-4 py-3 text-sm text-forest-800" style={css({ '--i': 1 })}>
          Conecte a conta de anúncios para o investimento entrar sozinho todo dia. <span className="shrink-0 whitespace-nowrap font-semibold text-leaf-700">Conectar →</span>
        </Link>
      )}

      {/* Resultado do período */}
      <section className="card-dark td-in" style={css({ '--i': 1 })}>
        <div className="td-grid pointer-events-none absolute inset-0" />
        <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center sm:gap-8">
          <RoasRing roas={t.roas} />
          <div className="grid flex-1 grid-cols-2 gap-5 sm:grid-cols-3 sm:gap-6">
            <HeroStat label="Faturado com anúncios" value={<Count value={t.attributedRevenueCents} format={brlShort} />}>
              <Delta dark now={t.attributedRevenueCents} prev={p.attributedRevenueCents} />
            </HeroStat>
            <HeroStat label="Investido" value={<Count value={t.spendCents} format={brlShort} />}>
              <Delta dark invert now={t.spendCents} prev={p.spendCents} />
            </HeroStat>
            <HeroStat label="Lucro dos anúncios" value={<span className={t.profitCents < 0 ? 'text-amber-200' : 'text-lime-300'}><Count value={t.profitCents} format={brlShort} /></span>}>
              <Delta dark now={t.profitCents} prev={p.profitCents === 0 ? null : p.profitCents} />
            </HeroStat>
          </div>
        </div>
        <p className="relative mt-5 border-t border-white/10 pt-3 text-xs text-white/40">
          ROAS sobre o recebido · lucro = vendido − custo dos produtos e do frete − investido (antes de comissões) · comparado com {ddmm(data.prevFrom)} – {ddmm(data.prevTo)}
        </p>
      </section>

      {/* Indicadores essenciais */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi i={2} label="Pedidos" value={t.orders} format={int} now={t.orders} prev={p.orders} spark={days.map((d) => d.orders)} />
        <Kpi i={3} label="Custo por pedido" value={t.cpaCents} format={brl} now={t.cpaCents} prev={p.cpaCents} invert />
        <Kpi i={4} label="Conversas" value={t.conversations} format={int} now={t.conversations} prev={p.conversations} spark={days.map((d) => d.conversations)} />
        <Kpi i={5} label="Custo por conversa" value={cpl} format={brl} now={cpl} prev={div(p.spendCents, p.conversations)} invert />
      </div>

      {/* Evolução + funil */}
      <div className="grid gap-4 lg:grid-cols-[1.7fr_1fr]">
        <Panel i={6} title="Investido × faturado" aside={
          <span className="flex items-center gap-3">
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 rounded bg-[rgb(var(--ink-line))]" />Investido</span>
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 rounded bg-leaf-500" />Faturado</span>
          </span>}>
          <DailyChart days={days} />
        </Panel>
        <Panel i={7} title="Funil" aside="do anúncio à entrega"><Funnel t={t} /></Panel>
      </div>

      {/* Campanhas + ritmo */}
      <div className="grid gap-4 lg:grid-cols-[1.7fr_1fr]">
        <Performance campaigns={data.campaigns} ads={data.ads} />
        <Panel i={9} title="Quando chamam e compram" aside="fuso do negócio"><Rhythm hours={data.hours} weekdays={data.weekdays} /></Panel>
      </div>
    </div>
  );
}
