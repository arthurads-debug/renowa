import { redirect } from 'next/navigation';
import { goalProgress, realtimeSnapshot } from '@nutra/domain';
import { formatBRL } from '@nutra/shared';
import { appContext, asCurrentUser } from '@/lib/session';
import { NutraLogo } from '@/components/brand/logo';
import { LiveRefresh } from '@/components/ui/live-refresh';
import { CountUp, TvClock } from '@/components/tv/tv-live';

export const metadata = { title: 'Modo TV' };
export const dynamic = 'force-dynamic';

const TZ = 'America/Belem';
const hourNow = () => Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: TZ }).format(new Date()));
const isoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
const dayStr = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));
const compact = (c: number) => (c >= 100_000_00 ? `${(c / 100_000_00).toFixed(1).replace('.', ',')} mi` : c >= 100_000 ? `${Math.round(c / 100_000)} mil` : formatBRL(c));
const isMoney = (metric: string) => metric.endsWith('_cents');
const fmtMetric = (metric: string, v: number) => (isMoney(metric) ? formatBRL(v) : new Intl.NumberFormat('pt-BR').format(v));

/**
 * Painel para TV da operação, pensado para caber numa tela só (sem rolagem). Sem dados de clientes;
 * nomes (ranking) só para quem tem realtime.read.
 * Metas: as da equipe (sem pessoa) em vigor hoje, cadastradas em Equipe › Metas.
 */
export default async function Tv() {
  const ctx = await appContext();
  const full = ctx.permissions.has('realtime.read');
  if (!ctx.permissions.has('realtime.tv') && !full) redirect('/sem-acesso');
  const org = ctx.org.organizationId;
  const [s, goals] = await asCurrentUser(async (tx) => [
    await realtimeSnapshot(tx, org),
    await goalProgress(tx, org).catch(() => []),
  ] as const);

  const today = isoToday();
  const active = goals.filter((g) => !g.userId && dayStr(g.periodStart) <= today && dayStr(g.periodEnd) >= today);
  // ordem: meta do dia em destaque; depois semana, mês e campanhas
  const rank = { daily: 0, weekly: 1, monthly: 2, none: 3 } as const;
  const ordered = [...active].sort((a, b) => rank[a.recurrence] - rank[b.recurrence]);
  const main = ordered[0] ?? null;
  const others = ordered.slice(1, 3);

  const nowH = hourNow();
  const firstH = Math.min(6, ...s.hourly.filter((h) => h.cents > 0).map((h) => h.hour));
  const best = s.hourly.reduce((a, h) => (h.cents > a.cents ? h : a), { hour: -1, orders: 0, cents: 0 });
  const avgTicket = s.orders ? Math.round(s.cents / s.orders) : 0;

  return (
    <main className="relative flex min-h-screen flex-col overflow-clip bg-[#050d0a] p-4 text-white sm:p-6 lg:h-screen lg:overflow-hidden xl:p-8">
      {/* fundo: grade fina + luzes da Aurora, que se movem devagar */}
      <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[.35]"
        style={{ backgroundImage: 'linear-gradient(rgba(158,220,94,.06) 1px, transparent 1px), linear-gradient(90deg, rgba(158,220,94,.06) 1px, transparent 1px)', backgroundSize: '48px 48px', maskImage: 'radial-gradient(ellipse at 50% 0%, #000 30%, transparent 75%)' }} />
      <div aria-hidden className="tv-glow pointer-events-none absolute -left-40 -top-40 h-[48rem] w-[48rem]" />
      <div aria-hidden className="tv-glow is-lime pointer-events-none absolute -bottom-48 right-0 h-[42rem] w-[42rem]" />

      <div className="relative flex min-h-0 flex-1 flex-col gap-5">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 items-center gap-3 sm:gap-5">
            <NutraLogo onDark size={36} />
            <span className="hidden h-8 w-px bg-white/15 sm:block" />
            <div className="min-w-0">
              <p className="truncate text-base font-semibold sm:text-xl">{ctx.org.organizationName}</p>
              <LiveRefresh dark />
            </div>
          </div>
          <TvClock />
        </header>

        {/* Números do dia */}
        <section className="grid shrink-0 grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:gap-5 lg:grid-cols-4">
          <Kpi label="Vendido hoje" accent><CountUp value={s.cents} money /></Kpi>
          <Kpi label="Pedidos confirmados"><CountUp value={s.orders} /></Kpi>
          <Kpi label="Ticket médio"><CountUp value={avgTicket} money /></Kpi>
          <Kpi label="Na última hora" hint={`${s.deliveredToday} entregues hoje`}><CountUp value={s.lastHour} /></Kpi>
        </section>

        <section className="grid min-h-0 flex-1 gap-3 sm:gap-5 lg:grid-cols-12 [&>*]:min-w-0">
          {/* Vendas por hora */}
          <div className="tv-card flex min-h-[260px] flex-col lg:min-h-0 lg:col-span-7 xl:col-span-8">
            <div className="mb-3 flex shrink-0 flex-wrap items-end justify-between gap-x-4 gap-y-2">
              <div>
                <p className="tv-label">Vendas por hora</p>
                <p className="mt-1 text-sm text-white/50">{best.hour >= 0 ? <>Melhor hora: <b className="text-lime-200">{String(best.hour).padStart(2, '0')}h</b> · {formatBRL(best.cents)}</> : 'Nenhuma venda confirmada hoje ainda'}</p>
              </div>
              <div className="flex gap-4 whitespace-nowrap text-xs text-white/50">
                <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-leaf-400" />por hora</span>
                <span className="flex items-center gap-1.5"><i className="h-0.5 w-4 rounded bg-lime-200" />acumulado</span>
              </div>
            </div>
            <div className="min-h-[200px] flex-1">
              <HourlyChart hourly={s.hourly.filter((h) => h.hour >= firstH)} nowH={nowH} />
              <HourlyChart narrow hourly={s.hourly.filter((h) => h.hour >= firstH)} nowH={nowH} />
            </div>
          </div>

          {/* Meta + ranking */}
          <div className="flex min-h-0 flex-col gap-5 lg:col-span-5 xl:col-span-4">
            <GoalCard goal={main} others={others} />
            <div className="tv-card flex min-h-0 flex-1 flex-col overflow-hidden">
              <p className="tv-label">{full && s.ranking.length ? 'Ranking de hoje' : 'Últimos pedidos'}</p>
              {full && s.ranking.length ? <Ranking rows={s.ranking} /> : <Recent rows={s.recent} />}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

function Kpi({ label, hint, accent = false, children }: { label: string; hint?: string; accent?: boolean; children: React.ReactNode }) {
  return (
    <div className={`tv-card relative min-w-0 overflow-hidden ${accent ? 'ring-1 ring-lime-300/30' : ''}`}>
      {accent && <div aria-hidden className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-lime-300 to-transparent" />}
      <p className="tv-label">{label}</p>
      <p className={`mt-3 whitespace-nowrap font-extrabold leading-none ${accent ? 'text-gradient text-3xl sm:text-4xl 2xl:text-5xl' : 'text-2xl text-white sm:text-3xl xl:text-4xl'}`} style={{ fontStretch: '110%' }}>{children}</p>
      {hint && <p className="mt-2 text-xs text-white/45">{hint}</p>}
    </div>
  );
}

type Goal = { id: string; name: string; metric: string; periodStart: Date | string; periodEnd: Date | string; target: number; actual: number; recurrence: 'none' | 'daily' | 'weekly' | 'monthly' };
const RHYTHM_LABEL = { daily: 'Meta do dia', weekly: 'Meta da semana', monthly: 'Meta do mês' } as const;
const goalLabel = (g: Goal) => (g.recurrence === 'none' ? g.name : RHYTHM_LABEL[g.recurrence]);

/** Janela que a meta mede agora (dias "AAAA-MM-DD"): o dia, a semana (seg–dom), o mês ou o período da campanha. */
function goalWindow(g: Goal): { from: string; to: string } {
  const t = isoToday();
  const d = new Date(`${t}T12:00:00Z`);
  if (g.recurrence === 'daily') return { from: t, to: t };
  if (g.recurrence === 'weekly') {
    const mon = new Date(d); mon.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const sun = new Date(mon); sun.setUTCDate(mon.getUTCDate() + 6);
    return { from: dayStr(mon), to: dayStr(sun) };
  }
  if (g.recurrence === 'monthly') {
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 12));
    return { from: `${t.slice(0, 8)}01`, to: dayStr(last) };
  }
  return { from: dayStr(g.periodStart), to: dayStr(g.periodEnd) };
}

function GoalCard({ goal, others }: { goal: Goal | null; others: Goal[] }) {
  if (!goal) {
    return (
      <div className="tv-card flex items-center gap-5">
        <Ring pct={0} />
        <div><p className="tv-label">Meta da equipe</p><p className="mt-2 text-lg text-white/70">Nenhuma meta da equipe em vigor.</p><p className="text-sm text-white/40">Cadastre em Equipe › Metas para acompanhar aqui.</p></div>
      </div>
    );
  }
  const pct = goal.target ? goal.actual / goal.target : 0;
  const daily = goal.recurrence === 'daily';
  const left = Math.max(0, goal.target - goal.actual);
  // Meta diária: o ritmo considera o dia comercial (8h às 20h); meta de período: dias corridos
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const hours = Number(parts.find((x) => x.type === 'hour')?.value ?? 0) + Number(parts.find((x) => x.type === 'minute')?.value ?? 0) / 60;
  const win = goalWindow(goal);
  const start = new Date(win.from + 'T03:00:00Z').getTime(); // meia-noite em Belém (UTC−3)
  const end = new Date(win.to + 'T23:59:59-03:00').getTime();
  const elapsed = daily ? Math.min(1, Math.max(0, (hours - 8) / 12))
    : Math.min(1, Math.max(0, (Date.now() - start) / Math.max(1, end - start)));
  const onPace = pct >= elapsed;
  const daysLeft = Math.max(1, Math.ceil((end - Date.now()) / 86_400_000));
  return (
    <div className="tv-card flex flex-col gap-4">
      <div className="flex items-center gap-5 max-[359px]:flex-col max-[359px]:items-start">
        <Ring pct={pct} pace={elapsed} />
        <div className="min-w-0">
          <p className="tv-label">{goal.recurrence === 'none' ? `Meta · ${goal.name}` : goalLabel(goal)}</p>
          <p className="mt-1 text-2xl font-bold max-[359px]:text-lg">{fmtMetric(goal.metric, goal.actual)} <span className="text-base font-medium text-white/40">de {fmtMetric(goal.metric, goal.target)}</span></p>
          <p className={`mt-1 text-sm font-semibold ${pct >= 1 ? 'text-lime-200' : onPace ? 'text-leaf-300' : 'text-amber-300'}`}>
            {pct >= 1 ? 'Meta batida!' : onPace ? 'No ritmo da meta' : 'Abaixo do ritmo'}
          </p>
          {pct < 1 && (daily
            ? <p className="text-xs text-white/45">Faltam {fmtMetric(goal.metric, left)} hoje</p>
            : <p className="text-xs text-white/45">Faltam {fmtMetric(goal.metric, left)} · {isMoney(goal.metric) ? `${compact(Math.ceil(left / daysLeft))}/dia` : `${Math.ceil(left / daysLeft)}/dia`} em {daysLeft} {daysLeft === 1 ? 'dia' : 'dias'}</p>)}
        </div>
      </div>
      {others.map((g) => {
        const p = Math.min(1, g.target ? g.actual / g.target : 0);
        return (
          <div key={g.id}>
            <div className="mb-1 flex justify-between text-xs text-white/55"><span>{goalLabel(g)}</span><span>{fmtMetric(g.metric, g.actual)} / {fmtMetric(g.metric, g.target)}</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full origin-left animate-grow rounded-full bg-gradient-to-r from-leaf-400 to-lime-300" style={{ width: `${p * 100}%` }} /></div>
          </div>
        );
      })}
    </div>
  );
}

/** Anel de progresso; o tracinho marca onde deveria estar pelo tempo decorrido. */
function Ring({ pct, pace }: { pct: number; pace?: number }) {
  const R = 52, C = 2 * Math.PI * R, p = Math.min(1, Math.max(0, pct));
  const a = ((pace ?? 0) * 360 - 90) * (Math.PI / 180);
  return (
    <svg viewBox="0 0 128 128" className="h-32 w-32 shrink-0">
      <defs><linearGradient id="ring" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#80C288" /><stop offset="1" stopColor="#CFF5A8" /></linearGradient></defs>
      <circle cx="64" cy="64" r={R} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="10" />
      <circle cx="64" cy="64" r={R} fill="none" stroke="url(#ring)" strokeWidth="10" strokeLinecap="round" transform="rotate(-90 64 64)"
        strokeDasharray={C} className="tv-ring" style={{ strokeDashoffset: C * (1 - p), ['--ring-c' as string]: C, filter: p > 0 ? 'drop-shadow(0 0 6px rgba(158,220,94,.55))' : undefined }} />
      {pace !== undefined && <line x1={64 + 42 * Math.cos(a)} y1={64 + 42 * Math.sin(a)} x2={64 + 62 * Math.cos(a)} y2={64 + 62 * Math.sin(a)} stroke="rgba(255,255,255,.55)" strokeWidth="2" />}
      <text x="64" y="70" textAnchor="middle" className="fill-white text-[26px] font-extrabold">{Math.round(pct * 100)}%</text>
    </svg>
  );
}

/** Barras por hora (valor) + linha do acumulado do dia. SVG com proporção fixa: sempre aparece. */
function HourlyChart({ hourly, nowH, narrow = false }: { narrow?: boolean; hourly: { hour: number; orders: number; cents: number }[]; nowH: number }) {
  const W = narrow ? 320 : 1100, H = narrow ? 220 : 480, PL = 8, PR = 8, PT = 26, PB = 28;
  const cw = (W - PL - PR) / Math.max(1, hourly.length), bw = cw * 0.62;
  const ni = Math.max(0, hourly.reduce((a, h, i) => (h.hour <= nowH ? i : a), 0));
  const id = narrow ? 'Cel' : '';
  const max = Math.max(1, ...hourly.map((h) => h.cents));
  let run = 0;
  const cum = hourly.map((h) => (run += h.cents));
  const total = Math.max(1, run);
  const y = (v: number, m: number) => PT + (H - PT - PB) * (1 - v / m);
  const line = cum.map((c, i) => `${i ? 'L' : 'M'}${PL + cw * i + cw / 2},${y(c, total)}`).filter((_, i) => i <= ni).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={narrow ? 'h-[220px] w-full sm:hidden' : 'h-full w-full max-sm:hidden'} preserveAspectRatio="none" role="img" aria-label="Vendas por hora de hoje">
      <defs>
        <linearGradient id={`bar${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#91CD89" /><stop offset="1" stopColor="#44904F" stopOpacity=".35" /></linearGradient>
        <linearGradient id={`barNow${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#E3FAC8" /><stop offset="1" stopColor="#9EDC5E" stopOpacity=".5" /></linearGradient>
        <linearGradient id={`area${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#CFF5A8" stopOpacity=".18" /><stop offset="1" stopColor="#CFF5A8" stopOpacity="0" /></linearGradient>
      </defs>
      {[0.25, 0.5, 0.75, 1].map((f) => <line key={f} x1={PL} x2={W - PR} y1={y(max * f, max)} y2={y(max * f, max)} stroke="rgba(255,255,255,.06)" strokeDasharray="4 6" />)}
      {hourly.map((h, i) => {
        const x = PL + cw * i + (cw - bw) / 2, top = y(h.cents, max), hh = H - PB - top;
        const now = h.hour === nowH;
        return (
          <g key={h.hour}>
            {now && <rect x={PL + cw * i} y={PT - 18} width={cw} height={H - PT - PB + 18} fill="rgba(158,220,94,.07)" rx="6" />}
            {h.cents > 0 && <rect x={x} y={top} width={bw} height={hh} rx="4" fill={now ? `url(#barNow${id})` : `url(#bar${id})`} className="tv-bar" style={{ animationDelay: `${i * 35}ms` }} />}
            {h.cents > 0 && h.cents === max && <text x={x + bw / 2} y={top - 6} textAnchor="middle" className="fill-lime-200 text-[13px] font-bold">{compact(h.cents)}</text>}
            {(!narrow || now || (h.hour % 4 === 0 && Math.abs(h.hour - nowH) > 1)) && <text x={PL + cw * i + cw / 2} y={H - 8} textAnchor="middle" className={now ? 'fill-lime-200 text-[13px] font-bold' : 'fill-white/35 text-[12px]'}>{String(h.hour).padStart(2, '0')}</text>}
          </g>
        );
      })}
      {run > 0 && (
        <>
          <path d={`${line} L${PL + cw * ni + cw / 2},${H - PB} L${PL + cw / 2},${H - PB} Z`} fill={`url(#area${id})`} />
          <path d={line} fill="none" stroke="#E3FAC8" strokeWidth="2.5" strokeLinejoin="round" className="tv-line" pathLength={1} />
          <circle cx={PL + cw * ni + cw / 2} cy={y(cum[ni]!, total)} r="5" fill="#E3FAC8" className="tv-dot" />
        </>
      )}
    </svg>
  );
}

function Ranking({ rows }: { rows: { name: string; orders: number; cents: number }[] }) {
  if (!rows.length) return <p className="mt-6 text-white/50">Ainda sem vendas confirmadas hoje.</p>;
  const top = Math.max(1, ...rows.map((r) => r.cents));
  return (
    <ol className="mt-4 flex flex-1 flex-col justify-between gap-3">
      {rows.slice(0, 5).map((r, i) => (
        <li key={r.name + i} className="flex items-center gap-3">
          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl text-sm font-extrabold ${i === 0 ? 'bg-lime-300 text-forest-950 shadow-[0_0_18px_rgba(158,220,94,.6)]' : i < 3 ? 'bg-leaf-500/40 text-lime-100' : 'bg-white/10 text-white/60'}`}>{i + 1}</span>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2"><span className="truncate text-lg font-semibold">{r.name}</span><span className="text-sm font-bold text-lime-200">{formatBRL(r.cents)}</span></div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full origin-left animate-grow rounded-full bg-gradient-to-r from-leaf-500 to-lime-300" style={{ width: `${(r.cents / top) * 100}%`, animationDelay: `${i * 90}ms` }} /></div>
            <p className="mt-0.5 text-xs text-white/40">{r.orders} {r.orders === 1 ? 'pedido' : 'pedidos'}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Recent({ rows }: { rows: { number: number; totalCents: number; confirmedAt: string }[] }) {
  if (!rows.length) return <p className="mt-6 text-white/50">Ainda sem vendas confirmadas hoje.</p>;
  return (
    <ul className="mt-4 space-y-2">{rows.slice(0, 5).map((r) => (
      <li key={r.number} className="flex justify-between rounded-xl bg-white/5 px-3 py-2"><span className="text-white/70">Pedido #{r.number}</span><span className="font-bold text-lime-200">{formatBRL(r.totalCents)}</span></li>))}
    </ul>
  );
}
