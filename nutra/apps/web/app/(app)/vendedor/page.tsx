import Link from 'next/link';
import { sellerPanel, type SellerPanel, type SellerTarget, type SellerTier } from '@nutra/domain';
import { formatBRL, GOAL_METRICS, type GoalMetric } from '@nutra/shared';
import { Icon } from '@/components/ui/icons';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { AskClaudia } from './ask-claudia';

export const metadata = { title: 'Meu painel' };
export const dynamic = 'force-dynamic';

const TZ = 'America/Belem';
function greeting() {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: TZ }).format(new Date()));
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}
const longDate = () => new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ }).format(new Date());

/** Há quanto tempo o lead espera ("12 min", "3 h", "2 dias"). */
function waited(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} dias`;
}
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

export default async function Page() {
  const ctx = await requirePermission('conversations.reply');
  const org = ctx.org.organizationId;
  const [p, name] = await asCurrentUser(async (tx) => [
    await sellerPanel(tx, org),
    (await tx.query<{ n: string | null }>('select full_name as n from public.profiles where id = auth.uid()')).rows[0]?.n ?? null,
  ] as [SellerPanel, string | null]);
  const first = name?.trim().split(/\s+/)[0] ?? '';
  const u = p.urgent;
  const tracks = (['all', 'month'] as const).map((sc) => p.tiers.filter((t) => t.scope === sc)).filter((g) => g.length > 0);
  const followTotal = p.follow.unpaid + p.follow.drafts + p.follow.incidents + p.follow.awaitingShipment;
  const prompts = [
    u && u.count > 0 ? 'Quais leads urgentes devo atender primeiro e o que falar com cada um?' : 'Quais clientes eu deveria chamar hoje?',
    p.targets.length ? 'Quanto falta para eu bater minha meta e como chegar lá?' : 'Como estão minhas vendas este mês?',
    'Quais pedidos meus foram entregues e ainda não foram pagos?',
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="page-eyebrow">Meu painel</p>
          <h1 className="mt-1 text-2xl font-bold text-forest-900 sm:text-3xl">{greeting()}{first ? `, ${first}` : ''}</h1>
          <p className="text-sm capitalize text-forest-400">{longDate()}</p>
        </div>
        {p.rank.sellers > 1 && (
          <span className="inline-flex items-center gap-2 rounded-full border border-forest-100 bg-white px-3 py-1.5 text-sm text-forest-700">
            <Icon name="trophy" className="h-4 w-4 text-leaf-600" /> <strong>{p.rank.position}º</strong> de {p.rank.sellers} no mês
          </span>
        )}
      </header>

      {/* Leads urgentes: passaram pela automação e esperam uma pessoa */}
      {u && (
        <section className={`relative overflow-hidden rounded-3xl p-6 text-white sm:p-7 ${u.count > 0 ? 'bg-forest-900' : 'bg-forest-800'}`}>
          <span aria-hidden className={`absolute -right-16 -top-16 h-56 w-56 rounded-full blur-3xl ${u.count > 0 ? 'bg-lime-300/25' : 'bg-leaf-500/20'}`} />
          <div className="relative grid gap-6 lg:grid-cols-[minmax(0,260px)_1fr]">
            <div>
              <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-lime-200/80">
                {u.count > 0 && <span className="relative flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-lime-300 opacity-70" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-lime-300" /></span>}
                Atendimento urgente
              </p>
              <p className="mt-2 text-6xl font-extrabold tabular-nums leading-none">{u.count}</p>
              <p className="mt-2 text-sm text-white/60">{u.count === 1 ? 'lead passou' : 'leads passaram'} por todo o funil de automação e {u.count === 1 ? 'espera' : 'esperam'} uma pessoa responder.</p>
              {p.service && (
                <div className="mt-4 flex flex-wrap gap-2 text-xs">
                  <Link href="/atendimentos" className="rounded-full bg-white/10 px-3 py-1 hover:bg-white/15">{p.service.mineUnread} minhas com mensagem nova</Link>
                  <Link href="/atendimentos" className="rounded-full bg-white/10 px-3 py-1 hover:bg-white/15">{p.service.queue} na fila sem atendente</Link>
                </div>
              )}
            </div>
            {u.items.length === 0 ? (
              <div className="grid place-items-center rounded-2xl border border-white/10 p-6 text-center text-sm text-white/60">
                <div><Icon name="check" className="mx-auto h-6 w-6 text-lime-300" /><p className="mt-2">Ninguém esperando. Bom trabalho!</p></div>
              </div>
            ) : (
              <ul className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[.03]">{u.items.map((l) => (
                <li key={l.id}>
                  <Link href={`/atendimentos/${l.id}`} className="flex items-center gap-3 px-4 py-3 transition hover:bg-white/[.05]">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-lime-300/15 text-sm font-bold text-lime-200">{l.name.slice(0, 1).toUpperCase()}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2"><span className="truncate font-semibold">{l.name}</span>{!l.mine && <span className="rounded bg-white/10 px-1.5 text-[10px] uppercase tracking-wide text-white/60">fila</span>}</span>
                      {l.preview && <span className="block truncate text-xs text-white/50">{l.preview}</span>}
                    </span>
                    <span className="shrink-0 text-right text-xs"><span className="block font-semibold text-lime-200">{waited(l.since)}</span><span className="text-white/40">esperando</span></span>
                  </Link>
                </li>))}
              </ul>
            )}
          </div>
        </section>
      )}

      {/* Vendas */}
      <section className="grid gap-3 sm:grid-cols-3">
        <div className="card !p-4">
          <p className="text-[13px] font-medium text-forest-500">Vendi hoje</p>
          <p className="mt-1 text-[26px] font-bold tabular-nums text-forest-900">{formatBRL(p.sales.todayCents)}</p>
          <p className="text-xs text-forest-400">{p.sales.todayOrders} pedido{p.sales.todayOrders === 1 ? '' : 's'} · ontem {formatBRL(p.sales.yesterdayCents)}</p>
        </div>
        <div className="card !p-4">
          <p className="text-[13px] font-medium text-forest-500">Vendi no mês</p>
          <p className="mt-1 text-[26px] font-bold tabular-nums text-forest-900">{formatBRL(p.sales.monthCents)}</p>
          <p className="text-xs text-forest-400">{p.sales.monthOrders} pedido{p.sales.monthOrders === 1 ? '' : 's'} confirmados</p>
        </div>
        <div className="card !p-4">
          <p className="text-[13px] font-medium text-forest-500">Recebido no mês</p>
          <p className="mt-1 text-[26px] font-bold tabular-nums text-leaf-600">{formatBRL(p.sales.monthReceivedCents)}</p>
          <p className="text-xs text-forest-400">dos meus pedidos</p>
        </div>
      </section>

      {/* Metas */}
      <section>
        <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-forest-900"><Icon name="target" className="h-5 w-5 text-leaf-600" /> Minhas metas</h2>
        {p.targets.length === 0 ? (
          <p className="card text-sm text-forest-400">O proprietário ainda não definiu suas metas diária, semanal e mensal.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-3">{p.targets.map((t) => <GoalCard key={t.period} t={t} today={p.today} />)}</div>
        )}
      </section>

      {/* Faixas de faturamento */}
      {tracks.length > 0 && (
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-forest-900 via-forest-900 to-forest-800 p-6 sm:p-7">
          <span aria-hidden className="absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-lime-300/15 blur-3xl" />
          <h2 className="relative mb-5 flex items-center gap-2 text-lg font-bold text-white"><Icon name="trophy" className="h-5 w-5 text-lime-300" /> Faixas de faturamento</h2>
          <div className="relative space-y-8">
            {tracks.map((g) => <TierTrack key={g[0]!.scope} tiers={g} title={`${g[0]!.scope === 'month' ? 'Este mês' : 'Acumulado'} · ${g[0]!.metric === 'orders_received_cents' ? 'valor recebido' : 'vendas confirmadas'}`} />)}
          </div>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Pendências */}
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">O que acompanhar</h2>
          {followTotal === 0 ? <p className="text-sm text-forest-400">Nada pendente nos seus pedidos.</p> : (
            <div className="space-y-2">
              <FollowItem n={p.follow.unpaid} label={`Entregues sem pagamento · ${formatBRL(p.follow.unpaidCents)}`} href="/pedidos" tone="bad" />
              <FollowItem n={p.follow.incidents} label="Com ocorrência na entrega" href="/pedidos" tone="bad" />
              <FollowItem n={p.follow.drafts} label="Rascunhos para confirmar" href="/pedidos" />
              <FollowItem n={p.follow.awaitingShipment} label="Aguardando envio" href="/pedidos" />
            </div>
          )}
        </section>

        {/* Cláudia */}
        <section className="relative overflow-hidden rounded-3xl bg-forest-900 p-6 text-white">
          <span aria-hidden className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-lime-300/20 blur-3xl" />
          <div className="relative">
            <p className="flex items-center gap-2 text-lg font-bold"><Icon name="spark" className="h-5 w-5 text-lime-300" /> Cláudia</p>
            <p className="mb-4 mt-1 text-sm text-white/60">Sua assistente de vendas. Pergunte sobre seus clientes, pedidos e metas, ou peça para criar um pedido ou uma tarefa.</p>
            <AskClaudia prompts={prompts} />
          </div>
        </section>
      </div>
    </div>
  );
}
