import Link from 'next/link';
import type { ExecutiveSummary, ProfitReport } from '@nutra/domain';
import { EXPECTED_FRUSTRATION, forecast, formatBRL, type SalesFunnel } from '@nutra/shared';
import { passages, ratePct } from '@/components/funnel/flow';
import { PASSAGE } from '@/components/funnel/panels';
import { CountUp } from '@/components/ui/count-up';
import { Icon } from '@/components/ui/icons';
import type { Todo } from './mobile-home';
import { NewSale } from './new-sale';

const int = (v: number) => v.toLocaleString('pt-BR');
const n = (v: number, one: string, many: string) => `${int(v)} ${v === 1 ? one : many}`;
const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const card = 'rounded-[26px]';

/** Vendas somadas no período, em linha contínua. */
function SumLine({ days }: { days: { day: string; cents: number }[] }) {
  let sum = 0; const v = days.map((d) => (sum += d.cents));
  const x = (i: number) => 8 + (i / (v.length - 1)) * 684; const y = (c: number) => 168 - (c / sum) * 138; const f = (k: number) => k.toFixed(1);
  let p = `M${f(x(0))} ${f(y(v[0]!))}`; for (let i = 1; i < v.length; i++) { const m = f((x(i - 1) + x(i)) / 2); p += `C${m} ${f(y(v[i - 1]!))} ${m} ${f(y(v[i]!))} ${f(x(i))} ${f(y(v[i]!))}`; }
  return (
    <>
      <svg viewBox="0 0 700 176" className="mt-3 block w-full overflow-visible" role="img" aria-label={`Vendas somadas de ${dm(days[0]!.day)} a ${dm(days.at(-1)!.day)}`}>
        <defs><linearGradient id="dh-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#B8EC84" stopOpacity=".5" /><stop offset="1" stopColor="#B8EC84" stopOpacity="0" /></linearGradient>
          <linearGradient id="dh-line" x1="0" x2="700" y1="0" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#5DB56A" /><stop offset="1" stopColor="#E9FCD2" /></linearGradient></defs>
        {[30, 99, 168].map((g) => <path key={g} d={`M8 ${g}H692`} stroke="#fff" strokeOpacity=".09" />)}
        <path d={`${p}V174H8Z`} fill="url(#dh-area)" className="glow-fade" />
        <path d={p} fill="none" stroke="#B8EC84" strokeOpacity=".25" strokeWidth="10" strokeLinecap="round" className="glow-fade" />
        <path d={p} pathLength={1} fill="none" stroke="url(#dh-line)" strokeWidth="3.2" strokeLinecap="round" className="glow-line" />
        <circle cx="692" cy="30" r="12" fill="#CFF5A8" opacity=".28" className="glow-fade" /><circle cx="692" cy="30" r="5.5" fill="#fff" className="glow-fade" />
      </svg>
      <p className="m-sub mt-1 flex justify-between !text-[12.5px]"><span>{dm(days[0]!.day)}</span><span>soma até {dm(days.at(-1)!.day)}</span></p>
    </>
  );
}
/** Em um dia só, a linha não diz nada: mostra os últimos 14 dias, com o dia escolhido aceso. */
function DayBars({ days, day }: { days: { day: string; cents: number }[]; day: string }) {
  const max = Math.max(1, ...days.map((d) => d.cents));
  return (
    <>
      <div className="mt-6 flex h-[150px] items-end gap-2" role="img" aria-label="Vendas dos últimos 14 dias">
        {days.map((d) => <span key={d.day} className="group relative flex h-full flex-1 items-end" title={`${dm(d.day)}: ${formatBRL(d.cents)}`}>
          <i className={`td-grow w-full rounded-t-lg rounded-b-[3px] transition ${d.day.slice(0, 10) === day ? 'bg-[linear-gradient(180deg,#DFF8C3,#9EDC5E)]' : 'bg-white/20 group-hover:bg-white/35'}`} style={{ height: `${Math.max(2.5, (d.cents / max) * 100)}%` }} /></span>)}
      </div>
      <p className="m-sub mt-2 flex justify-between !text-[12.5px]"><span>{dm(days[0]!.day)}</span><span>últimos 14 dias</span><span>{dm(days.at(-1)!.day)}</span></p>
    </>
  );
}
function Spark({ v, color }: { v: number[]; color: string }) {
  if (v.length < 3 || v.every((x) => x === v[0])) return null;
  const mx = Math.max(...v), mn = Math.min(...v); const p = v.map((x, i) => `${i ? 'L' : 'M'}${(2 + (i * 116) / (v.length - 1)).toFixed(1)} ${(30 - ((x - mn) / (mx - mn)) * 24).toFixed(1)}`).join('');
  return <svg viewBox="0 0 120 34" className="w-[78px] shrink-0" aria-hidden><path d={`${p}V34H2Z`} fill={color} opacity=".13" /><path d={p} fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
/** Em grupos de no máximo 12 pontos, para a linha pequena ficar legível. */
const points = (v: number[]) => { const k = Math.ceil(v.length / 12); return k <= 1 ? v : Array.from({ length: Math.ceil(v.length / k) }, (_, i) => { const g = v.slice(i * k, i * k + k); return g.reduce((a, b) => a + b, 0) / g.length; }); };

export interface HomeKpi { icon: string; tone: string; label: string; value: string; sub: string; href: string; series?: number[]; color?: string }
function Kpi({ k }: { k: HomeKpi }) {
  return (
    <Link href={k.href} className="card block !px-5 !py-[18px]">
      <span className="flex items-center gap-2.5"><span className={`fn-tile is-${k.tone} !h-9 !w-9 !rounded-xl`}><Icon name={k.icon} className="h-[19px] w-[19px]" /></span><span className="text-[13.5px] leading-tight text-forest-500">{k.label}</span></span>
      <b className="mt-3 block whitespace-nowrap text-[27px] font-bold leading-tight tracking-tight tabular-nums text-forest-900 xl:text-[29px]">{k.value}</b>
      <span className="flex items-end justify-between gap-2"><span className="text-[12.5px] text-forest-500">{k.sub}</span>{k.series && <Spark v={points(k.series)} color={k.color ?? '#44904F'} />}</span>
    </Link>
  );
}

function TodoRow({ t }: { t: Todo }) {
  return (
    <li><Link href={t.href} className="group flex items-center gap-3.5 py-[11px]">
      <span className={`fn-tile is-${t.bad ? 'coral' : t.tone ?? 'leaf'}`}><Icon name={t.icon} className="h-5 w-5" /></span>
      <span className="min-w-0 flex-1"><b className="block text-[15px] font-semibold leading-snug text-forest-900">{t.title}</b><span className="block text-[13px] text-forest-500">{t.text}</span></span>
      {t.value && <b className="whitespace-nowrap text-[17px] tabular-nums text-forest-900">{t.value}</b>}
      <span className="text-forest-400 transition group-hover:translate-x-0.5"><Icon name="next" /></span>
    </Link></li>
  );
}

function MiniFunnel({ f, href }: { f: SalesFunnel; href: string }) {
  const NAME = { seen: 'Viram', clicked: 'Clicaram', talked: 'Conversaram', bought: 'Compraram', sent: 'Enviados', delivered: 'Entregues', paid: 'Pagos' } as const;
  const pass = passages(f); const rows = f.steps.map((s, i) => ({ ...s, p: pass[i - 1] })).filter((s) => !['seen', 'clicked', 'sent'].includes(s.key));
  const l = rows.map((r) => Math.log10(r.count + 1)); const max = Math.max(...l, .1);
  const tone = ['bg-[#1E4034] text-white', 'bg-[#377A41] text-white', 'bg-[#80C288] text-[#0E211B]', 'bg-[#B8EC84] text-[#132B24]'].slice(-rows.length);
  return (
    <Link href={href} className={`card block !p-[22px]`}>
      <span className="mb-3 flex items-center justify-between"><b className="fn-h">Funil de vendas</b><span className="flex items-center gap-1.5 text-[13px] font-semibold text-leaf-600">Abrir <Icon name="arrow" /></span></span>
      <span className="grid gap-1.5">{rows.map((r, i) => (
        <span key={r.key} className="grid grid-cols-[92px_1fr_48px] items-center gap-2.5 text-[13.5px] text-forest-700"><span>{NAME[r.key]}</span>
          <span className="flex justify-center"><i className={`grid h-[30px] min-w-[44px] place-items-center rounded-[9px] font-bold not-italic tabular-nums ${tone[i]}`} style={{ width: `${Math.max(14, (l[i]! / max) * 100)}%` }}>{int(r.count)}</i></span>
          <span className="text-right font-semibold tabular-nums text-forest-500">{i > 0 && r.p?.rate != null ? ratePct(r.p.rate) : ''}</span></span>))}</span>
      {f.bottleneck
        ? <span className="fn-alert is-coral"><Icon name="alert" className="h-[18px] w-[18px] shrink-0" /><span><b>Gargalo: {PASSAGE[f.bottleneck.key].from}.</b> Caiu de {ratePct(f.bottleneck.prevRate)} para {ratePct(f.bottleneck.rate)}.</span></span>
        : <span className="fn-alert is-leaf"><Icon name={f.verdict === 'few' ? 'pulse' : 'check'} className="h-[18px] w-[18px] shrink-0" /><span>{f.verdict === 'few' ? 'Ainda há poucos dados neste período para apontar um gargalo.' : 'Nenhuma etapa piorou em relação ao período anterior.'}</span></span>}
    </Link>
  );
}

/** Início no computador: vendas em destaque, lucro e entregas ao lado, o que precisa de alguém, o funil e quatro números. */
export function DesktopHome({ s, profit, label, period, todos, funnel, funnelHref, kpis }: {
  s: ExecutiveSummary; profit: ProfitReport | null; label: string; period: { from: string; to: string }; todos: Todo[]; funnel: SalesFunnel | null; funnelHref: string; kpis: HomeKpi[];
}) {
  const sa = s.sales, l = s.logistics, t = profit?.total; const oneDay = period.from === period.to;
  const f = t && profit ? forecast({ sold: t.sold, net: t.net, profit: t.profit, open: profit.open }, EXPECTED_FRUSTRATION) : null;
  const [whole, cents] = sa ? formatBRL(sa.month.cents).split(',') : ['', ''];
  // um dia em andamento contra um dia inteiro não é comparação justa
  const change = funnel && !oneDay && funnel.prevSoldCents > 0 && funnel.soldCents > 0 ? Math.round((funnel.soldCents / funnel.prevSoldCents - 1) * 100) : null;
  const share = f && t && t.sold > 0 ? f.profit / t.sold : null; const road = l ? l.inRoute + l.awaitingShipment : 0;
  const side = !!(l || f);
  return (
    <div className="hidden space-y-4 lg:block">
      {(sa || side) && <div className={`grid gap-4 ${sa && side ? 'grid-cols-[minmax(0,1fr)_minmax(290px,336px)]' : ''}`}>
        {sa && (
          <Link href="/pedidos" className="m-hero fn-hero block">
            <span className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
              <span><span className="m-sub block !text-[15px]">Vendido · {label.toLowerCase()}</span>
                <b className="mt-1 block whitespace-nowrap text-[46px] font-bold leading-[1.05] tracking-[-.045em] tabular-nums xl:text-[58px]">{oneDay || cents === undefined ? <CountUp key={label} value={sa.month.cents} money /> : <>{whole}<small className="text-[28px] tracking-tight text-[#B9D0C4]">,{cents}</small></>}</b></span>
              <span className="flex flex-wrap gap-1.5 whitespace-nowrap text-[13px] font-semibold leading-none"><span className="rounded-full bg-[#B8EC84] px-3 py-2 text-[#132B24]">{n(sa.month.orders, 'pedido', 'pedidos')}</span>
                {change !== null && <span className="rounded-full bg-white/[.13] px-3 py-2">{change === 0 ? 'igual ao período anterior' : `${change > 0 ? '▲' : '▼'} ${Math.abs(change)}% sobre o período anterior`}</span>}
                {change === null && t && t.units > 0 && <span className="rounded-full bg-white/[.13] px-3 py-2">{n(t.units, 'frasco', 'frascos')}</span>}</span>
            </span>
            <NewSale key={`d${label}`} count={sa.month.orders} />
            {!oneDay && sa.periodSeries.length > 1 && sa.month.cents > 0 ? <SumLine days={sa.periodSeries} /> : <DayBars days={sa.series} day={period.to} />}
          </Link>
        )}
        {side && <div className={`grid gap-4 ${sa ? '' : 'grid-cols-2'}`}>
          {f && t && (
            <Link href={`/relatorios?${new URLSearchParams({ por: 'custos', de: profit!.from, ate: profit!.to })}`} className={`m-lime on-lime flex items-center justify-between gap-2 p-[22px] ${card}`}>
              <span className="min-w-0"><span className="block text-sm">{f.profit < 0 ? 'Prejuízo previsto' : 'Lucro previsto'}</span><b className="block whitespace-nowrap text-[29px] font-bold leading-snug tracking-tight tabular-nums">{formatBRL(Math.abs(f.profit))}</b>
                <span className="block text-[12.5px] text-forest-500">{share === null ? 'sem vendas no período' : share > 0 ? `de cada R$ 100, sobram R$ ${Math.round(share * 100)}` : 'os custos passaram das vendas'}</span></span>
              {share !== null && share > 0 && <svg viewBox="0 0 84 84" className="w-[80px] shrink-0 text-[#132B24]" aria-hidden><circle cx="42" cy="42" r="34" fill="none" stroke="currentColor" strokeOpacity=".14" strokeWidth="10" /><circle cx="42" cy="42" r="34" fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" strokeDasharray={`${Math.min(1, share) * 213.6} 214`} transform="rotate(-90 42 42)" /><text x="42" y="48" textAnchor="middle" fontSize="18" fontWeight="750" fill="currentColor">{Math.round(share * 100)}%</text></svg>}
            </Link>
          )}
          {l && (
            <Link href="/rastreamento" className="card flex flex-col justify-between gap-3 !p-[22px]">
              <span className="flex items-start justify-between"><span><span className="block text-sm text-forest-500">A caminho agora</span><b className="text-[34px] font-bold leading-tight tracking-tight tabular-nums text-forest-900">{int(l.inRoute)} <small className="text-base font-medium tracking-normal text-forest-500">{l.inRoute === 1 ? 'pedido' : 'pedidos'}</small></b></span><span className="fn-tile is-sky"><Icon name="logistica" className="h-[22px] w-[22px]" /></span></span>
              <span className="flex h-[22px] gap-1" aria-hidden>{road === 0 ? <i className="flex-1 rounded-md bg-forest-50" /> : road <= 24 ? Array.from({ length: road }, (_, i) => <i key={i} className={`fn-part flex-1 rounded-md is-${i < l.inRoute ? 'sky' : 'amber'}`} />)
                : [['sky', l.inRoute], ['amber', l.awaitingShipment]].filter(([, v]) => v).map(([c, v]) => <i key={c} className={`fn-part rounded-md is-${c}`} style={{ flexGrow: Number(v) }} />)}</span>
              <span className="flex flex-wrap justify-between gap-x-3 text-[12.5px] text-forest-500"><span className="flex items-center gap-1.5"><i className="fn-key is-sky" />{int(l.inRoute)} a caminho</span><span className="flex items-center gap-1.5"><i className="fn-key is-amber" />{int(l.awaitingShipment)} esperando envio</span></span>
            </Link>
          )}
        </div>}
      </div>}
      <div className={`grid gap-4 ${funnel ? 'grid-cols-2' : ''}`}>
        <section className="card !px-[22px] !pb-3 !pt-[22px]">
          <h2 className="fn-h flex items-center gap-2.5">Precisa de você{todos.length > 0 && <span className="grid h-6 min-w-6 place-items-center rounded-full bg-[#F0603F] px-1.5 text-[12.5px] font-bold text-white">{todos.length}</span>}</h2>
          {todos.length === 0 ? <p className="flex items-center gap-2 py-4 text-sm text-leaf-600"><Icon name="check" />Tudo em dia. Nada precisa de você agora.</p> : <>
            <ul className="mt-1.5 divide-y divide-forest-100">{todos.slice(0, 3).map((x) => <TodoRow key={x.title + x.text} t={x} />)}</ul>
            {todos.length > 3 && <details className="border-t border-forest-100"><summary className="cursor-pointer py-3 text-[13px] font-semibold text-leaf-600">Ver mais {todos.length - 3}</summary><ul className="divide-y divide-forest-100">{todos.slice(3).map((x) => <TodoRow key={x.title + x.text} t={x} />)}</ul></details>}</>}
        </section>
        {funnel && <MiniFunnel f={funnel} href={funnelHref} />}
      </div>
      {kpis.length > 0 && <div className={`grid grid-cols-2 gap-4 ${kpis.length === 4 ? 'xl:grid-cols-4' : kpis.length === 3 ? 'xl:grid-cols-3' : ''}`}>{kpis.map((k) => <Kpi key={k.label} k={k} />)}</div>}
    </div>
  );
}
