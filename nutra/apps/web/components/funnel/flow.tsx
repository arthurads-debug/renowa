import type { FunnelRateKey, FunnelStepKey, SalesFunnel } from '@nutra/shared';
import { Icon } from '@/components/ui/icons';

const int = (v: number) => v.toLocaleString('pt-BR');
/** 0,0712 → "7,1%"; de 20% para cima, sem casa quando é inteiro. */
export const ratePct = (v: number) => `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

export const STEP: Record<FunnelStepKey, { label: string; icon: string; area: 'Anúncios' | 'Atendimento' | 'Entrega' | 'Cobrança' }> = {
  seen: { label: 'Viram o anúncio', icon: 'eye', area: 'Anúncios' }, clicked: { label: 'Clicaram', icon: 'target', area: 'Anúncios' }, talked: { label: 'Conversaram', icon: 'comercial', area: 'Anúncios' },
  bought: { label: 'Compraram', icon: 'bag', area: 'Atendimento' }, sent: { label: 'Enviados', icon: 'box', area: 'Entrega' }, delivered: { label: 'Entregues', icon: 'logistica', area: 'Entrega' }, paid: { label: 'Pagos', icon: 'wallet', area: 'Cobrança' },
};
type NoteTone = 'bad' | 'up' | 'wait' | 'road' | '';
export interface Passage { rate: number | null; note: string; tone: NoteTone; hot: boolean }

/** O que aparece entre uma etapa e a seguinte: quantos passaram e, embaixo, se melhorou ou quem ainda está no caminho. */
export function passages(f: SalesFunnel): Passage[] {
  const by = Object.fromEntries(f.rates.map((r) => [r.key, r])) as Record<FunnelRateKey, SalesFunnel['rates'][number]>;
  const PRIOR: Partial<Record<FunnelStepKey, [FunnelStepKey, FunnelRateKey]>> = { clicked: ['seen', 'click'], talked: ['clicked', 'talk'], bought: ['talked', 'order'], delivered: ['sent', 'delivery'], paid: ['delivered', 'payment'] };
  return f.steps.slice(1).map((s, i): Passage => {
    if (s.key === 'sent') return { rate: f.orders ? s.count / f.orders : null, note: f.stages.waiting.n ? `${int(f.stages.waiting.n)} esperando envio` : '', tone: 'wait', hot: false };
    const link = PRIOR[s.key]; const r = link && link[0] === f.steps[i]!.key ? by[link[1]] : undefined;
    if (!r || r.rate === null || r.hits > r.base) return { rate: null, note: '', tone: '', hot: false };
    const hot = f.bottleneck?.key === r.key;
    if (!hot && s.key === 'delivered') return { rate: r.rate, note: f.stages.transit.n ? `${int(f.stages.transit.n)} a caminho` : '', tone: 'road', hot };
    if (!hot && s.key === 'paid') return { rate: r.rate, note: f.stages.collect.n ? `${int(f.stages.collect.n)} para cobrar` : '', tone: 'up', hot };
    if (!r.enough || r.prevRate === null) return { rate: r.rate, note: '', tone: '', hot };
    const d = Math.round((r.rate - r.prevRate) * 1000) / 10;
    const txt = Math.abs(d).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
    return { rate: r.rate, note: d === 0 ? 'igual a antes' : `${d > 0 ? '▲' : '▼'} ${txt} ${Math.abs(d) < 2 ? 'ponto' : 'pontos'}`, tone: hot ? 'bad' : d > 0 ? 'up' : '', hot };
  });
}

const W = 1078, MID = 128;
/** Meia altura de cada etapa. Escala reduzida (logaritmo): na escala real, os pedidos virariam um fio perto de quem viu o anúncio. */
function halves(f: SalesFunnel): number[] {
  const l = f.steps.map((s) => Math.log10(s.count + 1)); const max = Math.max(...l), min = Math.min(...l);
  let top = Infinity;
  return l.map((v) => (top = Math.min(top, max === min ? 60 : 19 + ((v - min) / (max - min)) * 100)));
}
function outline(h: number[], k: number): string {
  const cw = W / h.length; const p = h.map((v, i) => [cw * (i + .5), v * k] as const); const a = p[0]!, z = p.at(-1)!; const n = (v: number) => v.toFixed(1);
  let t = `M-60 ${n(MID - a[1] - 5 * k)}C${n(a[0] * .5)} ${n(MID - a[1] - 3 * k)} ${n(a[0] * .6)} ${n(MID - a[1])} ${n(a[0])} ${n(MID - a[1])}`;
  for (let i = 1; i < p.length; i++) { const m = n((p[i - 1]![0] + p[i]![0]) / 2); t += `C${m} ${n(MID - p[i - 1]![1])} ${m} ${n(MID - p[i]![1])} ${n(p[i]![0])} ${n(MID - p[i]![1])}`; }
  t += `L${W + 60} ${n(MID - z[1])}L${W + 60} ${n(MID + z[1])}L${n(z[0])} ${n(MID + z[1])}`;
  for (let i = p.length - 2; i >= 0; i--) { const m = n((p[i + 1]![0] + p[i]![0]) / 2); t += `C${m} ${n(MID + p[i + 1]![1])} ${m} ${n(MID + p[i]![1])} ${n(p[i]![0])} ${n(MID + p[i]![1])}`; }
  return `${t}C${n(a[0] * .6)} ${n(MID + a[1])} ${n(a[0] * .5)} ${n(MID + a[1] + 3 * k)} -60 ${n(MID + a[1] + 5 * k)}Z`;
}

/** Funil deitado do computador: vai afinando, e a passagem com gargalo fica em coral. */
function Wide({ f, pass }: { f: SalesFunnel; pass: Passage[] }) {
  const h = halves(f); const cw = W / f.steps.length; const hot = pass.findIndex((p) => p.hot); const x0 = cw * (hot + .5) - 70, x1 = cw * (hot + 1.5) + 70;
  const areas: { name: string; n: number }[] = [];
  for (const s of f.steps) { const a = STEP[s.key].area; if (areas.at(-1)?.name === a) areas.at(-1)!.n++; else areas.push({ name: a, n: 1 }); }
  const left = (i: number) => ({ left: `${((i + 1) / f.steps.length) * 100}%` });
  return (
    <div className="mt-6 hidden lg:block">
      <ol className="relative z-[1] flex">{f.steps.map((s) => (
        <li key={s.key} className="flex-1 text-center leading-tight">
          <span className="mx-auto mb-2 grid h-[34px] w-[34px] place-items-center rounded-xl bg-white/[.12] text-[#CFF5A8]"><Icon name={STEP[s.key].icon} className="h-[17px] w-[17px]" /></span>
          <b className="block text-[20px] font-bold tracking-tight tabular-nums xl:text-[25px]">{int(s.count)}</b><span className="fn-sub text-[12px] xl:text-[13.5px]">{STEP[s.key].label}</span>
        </li>))}</ol>
      <div className="relative mt-1">
        <svg viewBox={`0 0 ${W} 256`} className="block w-full overflow-visible" aria-hidden>
          <defs>
            <linearGradient id="fn-green" x1="0" x2={W} gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#2F7A4D" /><stop offset=".45" stopColor="#5DB56A" /><stop offset=".7" stopColor="#9EDC5E" /><stop offset="1" stopColor="#D6F8AE" /></linearGradient>
            <linearGradient id="fn-hot" x1={x0} x2={x1} gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#FF6B4A" stopOpacity="0" /><stop offset=".38" stopColor="#FF6B4A" /><stop offset=".66" stopColor="#FF7A55" /><stop offset="1" stopColor="#FF7A55" stopOpacity="0" /></linearGradient>
            <linearGradient id="fn-round" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".22" /><stop offset=".5" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#04120C" stopOpacity=".25" /></linearGradient>
            <filter id="fn-blur" x="-15%" y="-60%" width="130%" height="220%"><feGaussianBlur stdDeviation="16" /></filter>
            <clipPath id="fn-clip"><path d={outline(h, 1)} /></clipPath>
          </defs>
          <path d={outline(h, 1.06)} fill="url(#fn-green)" opacity=".28" filter="url(#fn-blur)" />
          <path d={outline(h, 1)} fill="url(#fn-green)" opacity=".34" /><path d={outline(h, .8)} fill="url(#fn-green)" opacity=".55" /><path d={outline(h, .58)} fill="url(#fn-green)" />
          <g clipPath="url(#fn-clip)">
            {hot >= 0 && <rect x={x0} width={x1 - x0} height="256" fill="url(#fn-hot)" opacity=".92" />}
            <rect x="-60" width={W + 120} height="256" fill="url(#fn-round)" />
            {f.orders > 0 && Array.from({ length: 14 }, (_, i) => <circle key={i} className="fn-dot" r={1.6 + (i % 3) * .7} cy={MID + (((i * 37) % 30) - 15)} fill="#F7FDEE" style={{ animationDelay: `${-i * .85}s` }} />)}
          </g>
        </svg>
        {pass.map((p, i) => p.rate !== null && <span key={i} className={`fn-rate ${p.hot ? 'is-hot' : ''}`} style={left(i)}>{ratePct(p.rate)}</span>)}
      </div>
      <div className="relative z-[1] -mt-1 h-[22px] text-[11px] xl:text-[12.5px]">{pass.map((p, i) => p.note && <span key={i} className={`fn-note ${p.tone ? `is-${p.tone}` : ''}`} style={left(i)}>{p.note}</span>)}</div>
      <div className="relative z-[1] mt-4 flex gap-2">{areas.map((a) => <span key={a.name} className="rounded-full bg-white/[.08] py-1.5 text-center text-[12.5px] font-semibold text-[#DCEBE0]" style={{ flex: a.n }}>{a.name}</span>)}</div>
    </div>
  );
}

/** No celular o funil fica em pé: uma faixa por etapa, com a passagem entre elas. */
function Tall({ f, pass }: { f: SalesFunnel; pass: Passage[] }) {
  const h = halves(f); const top = Math.max(...h);
  return (
    <ol className="mt-4 lg:hidden">{f.steps.map((s, i) => { const p = pass[i - 1]; return (
      <li key={s.key}>
        {p && <p className="flex min-h-[26px] items-center justify-center gap-2 py-1 text-xs">{p.rate !== null && <b className={p.hot ? 'rounded-full bg-[#FF6B4A] px-2.5 py-0.5 text-[13px] text-[#2B0A02]' : 'text-white'}>{ratePct(p.rate)}</b>}{p.note && <span className={`fn-tone ${p.tone ? `is-${p.tone}` : ''}`}>{p.note}</span>}{p.rate === null && !p.note && <span className="fn-sub">↓</span>}</p>}
        <div className="fn-band" style={{ width: `${46 + (h[i]! / top) * 54}%`, background: ['#2F7A4D', '#3B8A53', '#4A9B5C', '#5DB56A', '#80CB68', '#9EDC5E', '#C5F294'][i + 7 - f.steps.length], color: i + 7 - f.steps.length > 2 ? '#0E211B' : '#fff' }}>
          <b className="text-[17px] tabular-nums">{int(s.count)}</b><span className="text-xs font-medium">{STEP[s.key].label}</span>
        </div>
      </li>); })}</ol>
  );
}

export function FunnelFlow({ f }: { f: SalesFunnel }) {
  const pass = passages(f);
  return <><Wide f={f} pass={pass} /><Tall f={f} pass={pass} /></>;
}
