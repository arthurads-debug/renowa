import { span } from '@/lib/span';
import Form from 'next/form';
import Link from 'next/link';
import { attendingNow, listActiveMembers, listProducts, sellerDashboard, sellerPanel, toCollect, ziveConversations, type Attending, type ToCollect, type SellerDashboard, type SellerPanel, type SellerTarget, type SellerTier } from '@nutra/domain';
import { businessDate, formatBRL, GOAL_METRICS, type GoalMetric } from '@nutra/shared';
import { CollectPanel } from '@/components/home/collect';
import { AttendingPanel } from '@/components/journey/attending';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { Icon } from '@/components/ui/icons';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { AskClaudia } from './ask-claudia';
import { SalesChart, SpendBars, type Point } from './charts';

export const metadata = { title: 'Meu painel' };
export const dynamic = 'force-dynamic';

const TZ = 'America/Belem';
function greeting() {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: TZ }).format(new Date()));
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}
const longDate = () => new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ }).format(new Date());

const fmt = (metric: string, v: number) => (GOAL_METRICS[metric as GoalMetric]?.money ? formatBRL(v) : v.toLocaleString('pt-BR'));
const pct = (a: number, b: number) => Math.round((a / Math.max(1, b)) * 100);
const compact = (cents: number) => {
  const r = cents / 100;
  return r >= 1_000_000 ? `${(r / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : r >= 1000 ? `${Math.round(r / 1000)}K` : formatBRL(cents);
};

/** Quanto do período já passou (0 a 1), para dizer se a meta está no ritmo. */
function elapsed(t: SellerTarget, today: string): number {
  if (t.period === 'day') {
    const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: TZ }).format(new Date()));
    return Math.min(1, Math.max(0.05, (h - 8) / 10)); // jornada comercial 8h–18h
  }
  const d = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
  return Math.min(1, (d(t.from, today) + 1) / (d(t.from, t.to) + 1));
}

const PERIOD = { day: 'Hoje', week: 'Esta semana', month: 'Este mês' } as const;

function GoalCard({ t, today }: { t: SellerTarget; today: string }) {
  const p = pct(t.actual, t.target);
  const done = t.actual >= t.target;
  const onPace = t.actual >= t.target * elapsed(t, today);
  const left = Math.max(0, t.target - t.actual);
  const R = 34, C = 2 * Math.PI * R;
  return (
    <div className="card flex items-center gap-4 !p-4">
      <svg viewBox="0 0 80 80" className="h-20 w-20 shrink-0 -rotate-90" aria-hidden>
        <circle cx="40" cy="40" r={R} fill="none" stroke="currentColor" strokeWidth="7" className="text-forest-50" />
        <circle cx="40" cy="40" r={R} fill="none" strokeWidth="7" strokeLinecap="round" stroke={done ? 'url(#g-done)' : 'url(#g-run)'}
          strokeDasharray={C} strokeDashoffset={C * (1 - Math.min(1, t.actual / Math.max(1, t.target)))} className="transition-[stroke-dashoffset] duration-700" />
        <defs>
          <linearGradient id="g-run"><stop offset="0" stopColor="#3F9142" /><stop offset="1" stopColor="#B9E769" /></linearGradient>
          <linearGradient id="g-done"><stop offset="0" stopColor="#9EDC5E" /><stop offset="1" stopColor="#D8F99B" /></linearGradient>
        </defs>
      </svg>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-forest-400">{PERIOD[t.period]}</p>
        <p className="mt-0.5 text-2xl font-extrabold tabular-nums text-forest-900">{p}%</p>
        <p className="truncate text-xs text-forest-500">{fmt(t.metric, t.actual)} de {fmt(t.metric, t.target)}</p>
        <p className={`mt-1 text-xs font-semibold ${done ? 'text-leaf-600' : onPace ? 'text-leaf-600' : 'text-amber-600'}`}>
          {done ? 'Meta batida!' : `Faltam ${fmt(t.metric, left)} · ${onPace ? 'no ritmo' : 'abaixo do ritmo'}`}
        </p>
      </div>
    </div>
  );
}

/** Trilha de faixas, como as placas dos gateways: barra até a próxima faixa e as placas conquistadas. */
function TierTrack({ tiers, title }: { tiers: SellerTier[]; title: string }) {
  const sorted = [...tiers].sort((a, b) => a.threshold - b.threshold);
  const actual = sorted[0]?.actual ?? 0;
  const reached = (t: SellerTier) => t.reachedAt !== null || t.actual >= t.threshold;
  const next = sorted.find((t) => !reached(t));
  const prev = [...sorted].reverse().find(reached);
  const base = prev?.threshold ?? 0;
  const p = next ? Math.min(100, Math.max(0, ((actual - base) / Math.max(1, next.threshold - base)) * 100)) : 100;
  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-lime-200/70">{title}</p>
          <p className="mt-1 text-3xl font-extrabold tabular-nums text-white">{formatBRL(actual)}</p>
        </div>
        <p className="text-right text-sm text-white/60">
          {next ? <>Próxima: <strong className="text-lime-200">{next.name}</strong> · faltam <strong className="text-white">{formatBRL(next.threshold - actual)}</strong></>
            : <strong className="text-lime-200">Todas as faixas conquistadas!</strong>}
        </p>
      </div>
      <div className="relative mt-4 h-3.5 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full bg-gradient-to-r from-leaf-500 via-lime-300 to-lime-200 shadow-[0_0_18px_#B9E769]" style={{ width: `${p}%` }} />
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-white/45"><span>{prev ? prev.name : 'R$ 0'}</span><span>{next ? `${compact(next.threshold)} · ${Math.round(p)}%` : ''}</span></div>
      <ul className="mt-4 flex flex-wrap gap-2">{sorted.map((t) => {
        const ok = reached(t);
        return (
          <li key={t.id} title={t.reward ? `Prêmio: ${t.reward}` : undefined}
            className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${ok ? 'border-lime-300/60 bg-lime-300/15 text-lime-100 shadow-[0_0_16px_-4px_#B9E769]' : 'border-white/10 text-white/40'}`}>
            <Icon name={ok ? 'trophy' : 'lock'} className="h-3.5 w-3.5" />
            <span className="font-semibold">{t.name}</span>
            {t.reward && <span className={ok ? 'text-lime-200/80' : 'text-white/30'}>· {t.reward}</span>}
          </li>);
      })}</ul>
    </div>
  );
}

function FollowItem({ n, label, href, tone = 'warn' }: { n: number; label: string; href: string; tone?: 'warn' | 'bad' }) {
  if (!n) return null;
  return (
    <Link href={href} className="flex items-center justify-between gap-3 rounded-xl border border-forest-100 px-4 py-3 text-sm transition hover:border-forest-200 hover:bg-forest-50/50">
      <span className="text-forest-700">{label}</span>
      <span className={`text-lg font-bold tabular-nums ${tone === 'bad' ? 'text-red-600' : 'text-amber-600'}`}>{n}</span>
    </Link>
  );
}


// ---------------------------------------------------------------------
// Período (Hoje abre por hora, como a Kiwify) e comparação com o período anterior
// ---------------------------------------------------------------------
const PERIODS = { hoje: 'Hoje', ontem: 'Ontem', '7d': '7 dias', '30d': '30 dias', mes: 'Este mês' } as const;
type PeriodKey = keyof typeof PERIODS;
const addDays = (iso: string, d: number) => { const t = new Date(`${iso}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
function range(k: PeriodKey, today: string): { from: string; to: string } {
  if (k === 'ontem') return { from: addDays(today, -1), to: addDays(today, -1) };
  if (k === '7d') return { from: addDays(today, -6), to: today };
  if (k === '30d') return { from: addDays(today, -29), to: today };
  if (k === 'mes') return { from: `${today.slice(0, 8)}01`, to: today };
  return { from: today, to: today };
}
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const div = (a: number, b: number) => (b > 0 ? a / b : null);
const money = (v: number | null) => (v === null ? '—' : formatBRL(Math.round(v)));
const pctTxt = (v: number | null) => (v === null ? '—' : `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);

function Delta({ now, before, invert = false }: { now: number; before: number; invert?: boolean }) {
  if (before <= 0) return now > 0 ? <span className="text-xs font-semibold text-leaf-600">novo</span> : null;
  const d = (now - before) / before;
  const good = invert ? d <= 0 : d >= 0;
  return <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${good ? 'bg-leaf-500/10 text-leaf-600' : 'bg-red-500/10 text-red-600'}`}>{d >= 0 ? '▲' : '▼'} {Math.abs(Math.round(d * 100))}%</span>;
}

function Kpi({ label, value, sub, children }: { label: string; value: string; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="card !p-4">
      <p className="flex items-center justify-between gap-2 text-[13px] font-medium text-forest-500"><span>{label}</span>{children}</p>
      <p className="mt-1 text-[22px] font-bold tabular-nums text-forest-900">{value}</p>
      {sub && <p className="text-xs text-forest-400">{sub}</p>}
    </div>
  );
}

const STATUS: Record<string, [string, string]> = {
  awaiting_shipment: ['Aguardando envio', 'bg-amber-500/10 text-amber-700'], posted: ['Postado', 'bg-sky-500/10 text-sky-700'],
  in_transit: ['Em trânsito', 'bg-sky-500/10 text-sky-700'], out_for_delivery: ['Saiu para entrega', 'bg-sky-500/10 text-sky-700'],
  delivered: ['Entregue', 'bg-leaf-500/10 text-leaf-700'], awaiting_pickup: ['Aguardando retirada', 'bg-amber-500/10 text-amber-700'],
  returning: ['Voltando', 'bg-red-500/10 text-red-600'], returned: ['Devolvido', 'bg-red-500/10 text-red-600'], incident: ['Ocorrência', 'bg-red-500/10 text-red-600'],
  stolen: ['Roubado', 'bg-red-500/10 text-red-600'],
};
function OrderBadge({ o }: { o: SellerDashboard['recent'][number] }) {
  if (o.commercial === 'draft') return <span className="rounded-full bg-forest-50 px-2 py-0.5 text-[11px] text-forest-500">Rascunho</span>;
  if (o.financial === 'received') return <span className="rounded-full bg-leaf-500/10 px-2 py-0.5 text-[11px] font-semibold text-leaf-700">Pago</span>;
  if (o.financial === 'frustrated') return <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-[11px] text-red-600">Frustrado</span>;
  const [t, c] = STATUS[o.logistics] ?? [o.logistics, 'bg-forest-50 text-forest-500'];
  return <span className={`rounded-full px-2 py-0.5 text-[11px] ${c}`}>{t}</span>;
}

export default async function Page({ searchParams }: { searchParams: Promise<{ p?: string; v?: string }> }) {
  const ctx = await requirePermission('conversations.reply');
  const org = ctx.org.organizationId;
  const sp = await searchParams;
  const period: PeriodKey = sp.p && sp.p in PERIODS ? (sp.p as PeriodKey) : 'hoje';
  const canTeam = ctx.permissions.has('team.read');
  const viewing = canTeam && sp.v && /^[0-9a-f-]{36}$/i.test(sp.v) && sp.v !== ctx.user.id ? sp.v : null;
  const today = businessDate();
  const { from, to } = range(period, today);
  const who = viewing ?? ctx.user.id;
  const [p, d, name, members, products, collect, attending] = await asCurrentUser(async (tx) => [
    viewing ? null : await sellerPanel(tx, org),
    await sellerDashboard(tx, org, { userId: viewing, from, to }),
    (await tx.query<{ n: string | null }>('select full_name as n from public.profiles where id = auth.uid()')).rows[0]?.n ?? null,
    canTeam ? await listActiveMembers(tx, org) : [],
    await listProducts(tx, org, true).catch(() => []),
    ctx.permissions.has('orders.read') ? await toCollect(tx, org, who) : null,
    ctx.permissions.has('conversations.read') && await ziveConversations(tx, org) > 0 ? await attendingNow(tx, org, who) : null,
  ] as [SellerPanel | null, SellerDashboard, string | null, { userId: string; name: string; role: string }[], Awaited<ReturnType<typeof listProducts>>, ToCollect | null, Attending | null]);
  const first = (viewing ? d.userName : name)?.trim().split(/\s+/)[0] ?? '';
  const qs = (o: { p?: string; v?: string | null }) => {
    const u = new URLSearchParams(); const pp = o.p ?? period; const vv = o.v === undefined ? viewing : o.v;
    if (pp !== 'hoje') u.set('p', pp); if (vv) u.set('v', vv);
    const s = u.toString(); return s ? `/vendedor?${s}` : '/vendedor';
  };

  const t = d.totals;
  const points: Point[] = d.series.map((s) => ({
    label: d.hourly ? `${String(s.k).padStart(2, '0')}h` : ddmm(addDays(d.from, s.k)), sold: s.sold, paid: s.paid, orders: s.orders, spend: s.spend,
  }));
  const ticket = div(t.soldCents, t.soldCount);
  const a = d.ads;
  const cpaOrder = div(a.spend, t.soldCount);
  const cpaPaid = div(a.spend, t.paidCount);
  const cpConv = div(a.spend, a.conversations);
  const roas = div(t.paidCents, a.spend);
  const c = d.commission;
  const rate = (c.rateBp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  const allTiers = d.tiers.filter((x) => x.scope === 'all');
  const monthTiers = d.tiers.filter((x) => x.scope === 'month');
  const stockRows = products.filter((x) => x.stock !== null).sort((x, y) => (x.stock ?? 0) - (y.stock ?? 0));
  const noStockCount = products.length - stockRows.length;

  const now = new Date().toISOString();
  // com a ZiveChatz, o quadro de atendimento já traz quem espera; o aviso antigo ficaria repetido
  const u = attending ? null : p?.urgent ?? null;
  // meta que combina com o período escolhido (hoje → do dia; mês → do mês; senão, a da semana)
  const goal = p?.targets.find((x) => x.period === (period === 'hoje' ? 'day' : period === 'mes' ? 'month' : 'week'));
  const followTotal = p ? (collect ? 0 : p.follow.unpaid) + p.follow.drafts + p.follow.incidents + p.follow.awaitingShipment : 0;
  const prompts = [
    (u && u.count > 0) || (attending && attending.waiting > 0) ? 'Quais leads urgentes devo atender primeiro e o que falar com cada um?' : 'Quais clientes eu deveria chamar hoje?',
    'Quanto falta para a próxima placa e como chegar lá?',
    'Quais pedidos meus foram entregues e ainda não foram pagos?',
  ];

  return (
    <div className="space-y-6">
      <header className={`flex flex-wrap items-end justify-between gap-3 ${viewing ? '' : 'max-lg:[&>:first-child]:hidden'}`}>
        <div>
          <p className="page-eyebrow">{viewing ? 'Painel da vendedora' : 'Meu painel'}</p>
          <h1 className="mt-1 text-2xl font-bold text-forest-900 sm:text-3xl">{viewing ? d.userName ?? 'Vendedora' : `${greeting()}${first ? `, ${first}` : ''}`}</h1>
          <p className="text-sm first-letter:uppercase text-forest-400">{longDate()}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AutoRefresh seconds={60} />
          {p && p.rank.sellers > 1 && (
            <span className="inline-flex items-center gap-2 rounded-full border border-forest-100 bg-white px-3 py-1.5 text-sm text-forest-700">
              <Icon name="trophy" className="h-4 w-4 text-leaf-600" /> <strong>{p.rank.position}º</strong> de {p.rank.sellers} no mês
            </span>
          )}
          {ctx.permissions.has('orders.create') && !viewing && (
            <Link href="/vendedor/pedido" className="btn inline-flex items-center gap-2"><Icon name="bag" className="h-4 w-4" /> Lançar pedido</Link>
          )}
        </div>
      </header>

      {/* Prioridade do dia: chegou na casa do cliente, cobra */}
      {collect && <CollectPanel data={collect} now={now} seller={viewing ? first : null} phones={ctx.permissions.has('customers.pii')} />}
      {attending && <AttendingPanel data={attending} now={now} />}

      {/* Filtros: período e, para gestores, de quem é o painel */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="seller-period inline-flex rounded-full border border-forest-100 bg-white p-1 text-sm" aria-label="Período">
          {(Object.keys(PERIODS) as PeriodKey[]).map((k) => (
            <Link key={k} href={qs({ p: k })} className={`rounded-full px-3 py-1.5 transition ${k === period ? 'bg-forest-900 font-semibold text-white' : 'text-forest-500 hover:text-forest-900'}`}>{PERIODS[k]}</Link>
          ))}
        </nav>
        {canTeam && members.length > 0 && (
          <Form action="/vendedor" className="flex items-center gap-2 text-sm">
            {period !== 'hoje' && <input type="hidden" name="p" value={period} />}
            <label className="text-forest-500" htmlFor="v">Ver painel de</label>
            <select id="v" name="v" defaultValue={viewing ?? ''} className="input !w-auto !py-1.5">
              <option value="">Mim</option>
              {members.filter((m) => m.userId !== ctx.user.id).map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
            </select>
            <button className="btn-secondary !py-1.5">Ver</button>
          </Form>
        )}
      </div>

      {/* Leads urgentes: passaram pela automação e esperam uma pessoa */}
      {u && u.count > 0 && (
        <section className="glow relative overflow-hidden rounded-3xl p-6 text-white sm:p-7">
          <div className="relative grid gap-6 lg:grid-cols-[minmax(0,260px)_1fr]">
            <div>
              <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-lime-200/80">
                <span className="relative flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-lime-300 opacity-70" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-lime-300" /></span>
                Atendimento urgente
              </p>
              <p className="mt-2 text-6xl font-extrabold tabular-nums leading-none">{u.count}</p>
              <p className="mt-2 text-sm text-white/60">{u.count === 1 ? 'lead passou' : 'leads passaram'} por todo o funil e {u.count === 1 ? 'espera' : 'esperam'} atendimento. O tempo conta desde o fim do funil.</p>
              {u.count > u.items.length && <Link href="/atendimentos?caixa=waiting" className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#CFF5A8] px-4 py-2.5 text-sm font-semibold text-[#132B24]">Ver todos os {u.count} <Icon name="arrow" className="h-4 w-4" /></Link>}
            </div>
            <ul className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[.03]">{u.items.map((l) => (
              <li key={l.id}>
                <Link href={`/atendimentos/${l.id}`} className="flex items-center gap-3 px-4 py-3 transition hover:bg-white/[.05]">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-lime-300/15 text-sm font-bold text-lime-200">{l.name.slice(0, 1).toUpperCase()}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2"><span className="truncate font-semibold">{l.name}</span>{!l.mine && <span className="rounded bg-white/10 px-1.5 text-[10px] uppercase tracking-wide text-white/60">fila</span>}</span>
                    {l.preview && <span className="block truncate text-xs text-white/50">{l.preview}</span>}
                  </span>
                  <span className="shrink-0 text-right text-xs"><span className="block font-semibold text-lime-200">{span((Date.now() - Date.parse(l.since)) / 1000)}</span><span className="text-white/60">esperando</span></span>
                </Link>
              </li>))}
            </ul>
          </div>
        </section>
      )}

      {/* Celular: vendas, comissão e meta logo no topo */}
      <section className="space-y-3 lg:hidden" aria-label="Resumo do período">
        <div className="m-hero">
          <p className="m-sub">Vendas · {PERIODS[period].toLowerCase()}</p>
          <p className="m-big flex flex-wrap items-center gap-x-3">{formatBRL(t.soldCents)}{t.prevSoldCents > 0 && <span className="m-sub !text-sm font-semibold">{t.soldCents >= t.prevSoldCents ? '▲' : '▼'} {Math.abs(Math.round(((t.soldCents - t.prevSoldCents) / t.prevSoldCents) * 100))}%</span>}</p>
          <span className="m-pill">{t.soldCount} pedido{t.soldCount === 1 ? '' : 's'}</span><span className="m-sub ml-2">recebido {formatBRL(t.paidCents)}</span>
          {goal && <><div className="m-bar mt-4"><i style={{ width: `${Math.min(100, pct(goal.actual, goal.target))}%` }} /></div>
            <p className="m-sub mt-1.5 flex justify-between gap-3 !text-xs"><span>Meta {PERIOD[goal.period].toLowerCase()}: {fmt(goal.metric, goal.actual)} de {fmt(goal.metric, goal.target)}</span><b className="text-white">{pct(goal.actual, goal.target)}%</b></p></>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <a href="#comissao" className="m-lime on-lime block rounded-[22px] p-4"><p className="text-[13px] text-forest-600">Comissão do mês</p><p className="whitespace-nowrap text-[21px] font-bold leading-[31px] tracking-tight tabular-nums">{formatBRL(c.month)}</p><p className="mt-1 text-xs text-forest-600">mais {formatBRL(c.forecast)} prevista</p></a>
          <Link href={viewing ? '#ultimos' : '/pedidos?mine=1&logistics=delivered'} className="card block"><p className="text-[13px] text-forest-500">Entregues</p><p className="text-[21px] font-bold leading-[31px] tabular-nums text-forest-900">{t.delivered} de {t.soldCount}</p><p className="mt-1 text-xs text-forest-500">vendidos no período</p></Link>
        </div>
      </section>

      {/* Vendas: número grande, comparação e gráfico (estilo Kiwify) + placa acumulada */}
      <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="card">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-lg:hidden">
              <p className="text-sm font-medium text-forest-500">Vendas · {PERIODS[period].toLowerCase()}</p>
              <p className="mt-1 flex items-center gap-3 text-4xl font-extrabold tabular-nums text-forest-900">{formatBRL(t.soldCents)} <Delta now={t.soldCents} before={t.prevSoldCents} /></p>
              <p className="mt-1 text-sm text-forest-400">{t.soldCount} pedido{t.soldCount === 1 ? '' : 's'} · recebido <strong className="text-leaf-600">{formatBRL(t.paidCents)}</strong> <span className="text-forest-300">· período anterior {formatBRL(t.prevSoldCents)}</span></p>
            </div>
            <div className="flex gap-4 text-xs text-forest-500">
              <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-full bg-leaf-500" /> Vendido</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-full bg-[rgb(var(--ink-line))]" /> Recebido</span>
            </div>
          </div>
          <div className="mt-4">{t.soldCount === 0 && t.paidCents === 0
            ? <div className="grid h-[220px] place-items-center rounded-2xl border border-dashed border-forest-100 text-sm text-forest-400">Nenhuma venda {period === 'hoje' ? 'hoje ainda' : 'no período'}. O gráfico aparece com a primeira venda.</div>
            : <SalesChart points={points} />}</div>
        </div>

        <div className="glow relative overflow-hidden rounded-3xl p-6">
          <h2 className="relative mb-5 flex items-center gap-2 text-base font-bold text-white"><Icon name="trophy" className="h-5 w-5 text-lime-300" /> Placas · pedidos pagos</h2>
          <div className="relative space-y-8">
            {allTiers.length > 0 ? <TierTrack tiers={allTiers} title="Acumulado recebido" />
              : <p className="text-sm text-white/60">Nenhuma placa ativa. O proprietário cadastra em Equipe › Premiações.</p>}
            {monthTiers.length > 0 && <TierTrack tiers={monthTiers} title="Este mês" />}
          </div>
        </div>
      </section>

      {/* Indicadores do período */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Ticket médio" value={money(ticket)} sub={`${t.soldCount} pedidos no período`} />
        <Kpi label="Pedidos pagos" value={String(t.paidCount)} sub={formatBRL(t.paidCents)}><Delta now={t.paidCents} before={t.prevPaidCents} /></Kpi>
        <Kpi label="Entregues" value={pctTxt(div(t.delivered, t.soldCount))} sub={`${t.delivered} de ${t.soldCount} do período`} />
        <Kpi label="Frustrados" value={pctTxt(div(t.frustrated, t.soldCount))} sub={`${t.frustrated} pedido${t.frustrated === 1 ? '' : 's'}`} />
      </section>

      {/* Comissão */}
      <section className="card scroll-mt-6" id="comissao">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-bold text-forest-900"><Icon name="wallet" className="h-5 w-5 text-leaf-600" /> Comissão</h2>
          <p className="text-xs text-forest-400">{c.rateBp > 0 ? `${rate}% sobre o valor recebido · liberada quando o pedido é pago` : 'Sem plano de comissão. O proprietário define em Equipe › Comissões.'}</p>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {([['Hoje', c.today], ['Semana', c.week], ['Mês', c.month], ['Total', c.all]] as const).map(([l, v]) => (
            <div key={l} className="rounded-2xl bg-forest-50/60 p-4">
              <p className="text-xs font-medium text-forest-500">{l}</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-forest-900">{formatBRL(v)}</p>
            </div>
          ))}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <p className="rounded-xl border border-leaf-500/30 px-4 py-3 text-sm"><span className="block text-xs text-forest-500">Liberada no período</span><strong className="tabular-nums text-leaf-600">{formatBRL(c.period)}</strong></p>
          <p className="rounded-xl border border-forest-100 px-4 py-3 text-sm"><span className="block text-xs text-forest-500">Prevista (a caminho, {c.forecastOrders} pedidos)</span><strong className="tabular-nums text-forest-900">{formatBRL(c.forecast)}</strong></p>
          <p className="rounded-xl border border-red-500/20 px-4 py-3 text-sm"><span className="block text-xs text-forest-500">Perdida (frustrado/estorno no período)</span><strong className="tabular-nums text-red-600">{formatBRL(c.lost)}</strong></p>
        </div>
      </section>

      {/* Tráfego da vendedora */}
      <section className="card">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-bold text-forest-900"><Icon name="marketing" className="h-5 w-5 text-leaf-600" /> Tráfego {viewing ? 'da vendedora' : 'das minhas campanhas'}</h2>
          <p className="text-xs text-forest-400">{a.campaigns} campanha{a.campaigns === 1 ? '' : 's'} ligada{a.campaigns === 1 ? '' : 's'}{canTeam && <> · <Link href="/trafego/campanhas#vendedoras" className="font-semibold text-leaf-600">ligar campanhas</Link></>}</p>
        </div>
        {a.campaigns === 0 ? (
          <p className="rounded-2xl border border-dashed border-forest-100 p-6 text-center text-sm text-forest-400">Nenhuma campanha do Facebook está ligada {viewing ? 'a esta vendedora' : 'a você'}. O gestor marca a dona de cada campanha em Tráfego › Campanhas; aí o gasto, o CPA e o ROAS aparecem aqui.</p>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Kpi label="Gasto" value={formatBRL(a.spend)}><Delta now={a.spend} before={a.prevSpend} invert /></Kpi>
              <Kpi label="CPA (pedido)" value={money(cpaOrder)} sub="gasto ÷ pedidos" />
              <Kpi label="CPA (pago)" value={money(cpaPaid)} sub="gasto ÷ pedidos pagos" />
              <Kpi label="Custo por conversa" value={money(cpConv)} sub={`${a.conversations} conversas`} />
              <Kpi label="ROAS" value={roas === null ? '—' : `${roas.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}×`} sub="recebido ÷ gasto" />
              <Kpi label="Lucro sobre anúncio" value={formatBRL(t.paidCents - a.spend)} sub="recebido − gasto" />
            </div>
            <div className="space-y-4">
              {!d.hourly && <div><p className="mb-2 text-xs text-forest-500"><span className="mr-3 inline-flex items-center gap-1"><span className="h-2 w-3 rounded bg-forest-300/70" /> anúncios</span><span className="inline-flex items-center gap-1"><span className="h-2 w-3 rounded bg-leaf-500" /> recebido</span></p><SpendBars points={points} /></div>}
              <ul className="divide-y divide-forest-100 text-sm">{a.byCampaign.map((x) => (
                <li key={x.name} className="flex items-center justify-between gap-3 py-2"><span className="truncate text-forest-700">{x.name}</span>
                  <span className="shrink-0 tabular-nums text-forest-900">{formatBRL(x.spend)} <span className="text-xs text-forest-400">· {x.conversations} conv.</span></span></li>))}
                {a.byCampaign.length === 0 && <li className="py-2 text-forest-400">Sem gasto nas campanhas no período.</li>}
              </ul>
            </div>
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Estoque */}
        <section className="card">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-forest-900"><Icon name="box" className="h-5 w-5 text-leaf-600" /> Estoque</h2>
          {stockRows.length === 0 ? <p className="text-sm text-forest-400">{products.length === 0 ? 'Nenhum produto ativo.' : 'Os produtos ainda não têm contagem de estoque.'}</p> : (
            <ul className="space-y-2 text-sm">{stockRows.slice(0, 8).map((x) => (
              <li key={x.id} className="flex items-center justify-between gap-3">
                <span className="truncate text-forest-700">{x.name}</span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${(x.stock ?? 0) <= 0 ? 'bg-red-500/10 text-red-600' : (x.stock ?? 0) <= 10 ? 'bg-amber-500/10 text-amber-700' : 'bg-leaf-500/10 text-leaf-700'}`}>
                  {(x.stock ?? 0) <= 0 ? 'Esgotado' : `${x.stock} un.`}</span>
              </li>))}
            </ul>)}
          {noStockCount > 0 && stockRows.length > 0 && <p className="mt-3 text-xs text-forest-400">{noStockCount} produto(s) sem contagem.</p>}
        </section>

        {/* Mais vendidos */}
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Mais vendidos · {PERIODS[period].toLowerCase()}</h2>
          {d.topProducts.length === 0 ? <p className="text-sm text-forest-400">Sem vendas no período.</p> : (
            <ul className="space-y-3 text-sm">{d.topProducts.map((x) => {
              const max = d.topProducts[0]!.qty;
              return (
                <li key={x.name}>
                  <div className="flex justify-between gap-3"><span className="truncate text-forest-700">{x.name}</span><span className="shrink-0 tabular-nums text-forest-900">{x.qty} · {formatBRL(x.cents)}</span></div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-forest-50"><div className="h-full rounded-full bg-gradient-to-r from-lime-300 to-leaf-500" style={{ width: `${(x.qty / Math.max(1, max)) * 100}%` }} /></div>
                </li>);
            })}</ul>)}
        </section>

        {/* Últimos pedidos */}
        <section className="card scroll-mt-6" id="ultimos">
          <h2 className="mb-3 flex items-center justify-between text-lg font-bold text-forest-900">Últimos pedidos {!viewing && <Link href="/pedidos?mine=1" className="text-xs font-semibold text-leaf-600">ver todos</Link>}</h2>
          {d.recent.length === 0 ? <p className="text-sm text-forest-400">Nenhum pedido ainda.</p> : (
            <ul className="divide-y divide-forest-100 text-sm">{d.recent.map((o) => (
              <li key={o.id}><Link href={`/pedidos/${o.id}`} className="flex items-center justify-between gap-3 py-2 hover:text-forest-900">
                <span className="min-w-0"><span className="block truncate text-forest-800">#{o.number} · {o.customer ?? 'Cliente'}</span><OrderBadge o={o} /></span>
                <span className="shrink-0 font-semibold tabular-nums text-forest-900">{formatBRL(o.totalCents)}</span>
              </Link></li>))}
            </ul>)}
        </section>
      </div>

      {/* Metas recorrentes */}
      {p && p.targets.length > 0 && (
        <section>
          <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-forest-900"><Icon name="target" className="h-5 w-5 text-leaf-600" /> Minhas metas</h2>
          <div className="grid gap-3 md:grid-cols-3">{p.targets.map((x) => <GoalCard key={x.period} t={x} today={p.today} />)}</div>
        </section>
      )}

      {p && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="card">
            <h2 className="mb-3 text-lg font-bold text-forest-900">O que acompanhar</h2>
            {followTotal === 0 ? <p className="text-sm text-forest-400">Nada pendente nos seus pedidos.</p> : (
              <div className="space-y-2">
                <FollowItem n={collect ? 0 : p.follow.unpaid} label={`Entregues sem pagamento · ${formatBRL(p.follow.unpaidCents)}`} href="/pedidos?mine=1" tone="bad" />
                <FollowItem n={p.follow.incidents} label="Com ocorrência na entrega" href="/pedidos?mine=1" tone="bad" />
                <FollowItem n={p.follow.drafts} label="Rascunhos para confirmar" href="/pedidos?mine=1&commercial=draft" />
                <FollowItem n={p.follow.awaitingShipment} label="Aguardando envio" href="/pedidos?mine=1" />
              </div>
            )}
          </section>
          <section className="glow relative overflow-hidden rounded-3xl p-6 text-white">
            <div className="relative">
              <p className="flex items-center gap-2 text-lg font-bold"><Icon name="spark" className="h-5 w-5 text-lime-300" /> Nina</p>
              <p className="mb-4 mt-1 text-sm text-white/60">Sua assistente de vendas. Pergunte sobre seus clientes, pedidos e metas, ou peça para criar um pedido ou uma tarefa.</p>
              <AskClaudia prompts={prompts} />
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
