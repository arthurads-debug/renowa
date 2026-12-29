import Link from 'next/link';
import { redirect } from 'next/navigation';
import { adCampaignsPanel, executiveSummary, servicePeriod, profitReport, salesFunnelReport, trafficDashboard } from '@nutra/domain';
import { buildMenu, formatBRL, GOAL_METRICS, ROLES, type GoalMetric } from '@nutra/shared';
import { Icon } from '@/components/ui/icons';
import { Progress } from '@/components/ui/bars';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { DailyChart } from '@/components/traffic/dashboard';
import { DesktopHome, type HomeKpi } from '@/components/home/desktop-home';
import { MobileHome, todosOf } from '@/components/home/mobile-home';
import { CampaignTable, HourChart } from '@/components/home/ads-panel';
import { ITEM_ICON } from '@/components/ui/sidebar-nav-icons';
import { IntegrationMark, StatePill } from '@/components/ui/integration-card';
import { integrationHub } from '@/lib/integration-hub';
import { periodFrom, periodName } from '@/lib/period';
import { PeriodForm } from '@/components/ui/period-form';
import { AdsViewPicker } from '@/components/traffic/ads-view-picker';
import { adsView, type AdsView } from '@/lib/ads-view';
import { appContext, asCurrentUser, screenRole } from '@/lib/session';

export const metadata = { title: 'Início' };
export const dynamic = 'force-dynamic';

function greeting() {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Belem' }).format(new Date()));
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}
const longDate = () => new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Belem' }).format(new Date());

type Tone = 'good' | 'warn' | 'bad' | 'neutral';
const TONE: Record<Tone, string> = {
  good: 'text-leaf-600', warn: 'text-amber-600', bad: 'text-red-600', neutral: 'text-forest-900',
};

function Kpi({ label, value, sub, href, tone = 'neutral', icon }: { label: string; value: React.ReactNode; sub?: React.ReactNode; href?: string; tone?: Tone; icon: string }) {
  const body = (
    <>
      <div className="flex items-center justify-between">
        <p className="text-[13px] font-medium text-forest-500">{label}</p>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-forest-50 text-forest-600 transition max-lg:hidden group-hover:bg-leaf-600 group-hover:text-white"><Icon name={icon} /></span>
      </div>
      <p className={`mt-2 text-[26px] font-bold leading-tight max-lg:text-[19px] tracking-tight tabular-nums ${TONE[tone]}`}>{value}</p>
      {sub && <p className="mt-1 text-xs text-forest-500">{sub}</p>}
    </>
  );
  return href
    ? <Link href={href} className="card group block !p-4 transition hover:border-forest-200 hover:shadow-md">{body}</Link>
    : <div className="card !p-4">{body}</div>;
}

/** Indicador de anúncio (estilo UTMify): rótulo pequeno, número grande, explicação curta. */
function Metric({ label, value, sub, title }: { label: string; value: React.ReactNode; sub?: React.ReactNode; title?: string }) {
  return (
    <div className="min-w-0 px-4 py-3.5" title={title}>
      <p className="text-xs text-forest-500">{label}</p>
      <p className="mt-1 truncate text-xl font-bold tabular-nums text-forest-900">{value}</p>
      {sub && <p className="text-[11px] leading-tight text-forest-400 sm:truncate">{sub}</p>}
    </div>
  );
}
const per = (a: number, b: number) => (b > 0 ? a / b : null);
const brlOr = (v: number | null) => (v === null ? '—' : formatBRL(Math.round(v)));

/** Um ponto por dia do período (dias sem movimento entram com zero). */
function fillDays(from: string, to: string, rows: { day: string; spend: number; revenue: number; orders: number }[]) {
  const by = new Map(rows.map((r) => [r.day, r]));
  const out: { day: string; spend: number; revenue: number; orders: number }[] = [];
  const d = new Date(`${from}T12:00:00Z`); const end = new Date(`${to}T12:00:00Z`);
  while (d <= end && out.length < 400) { const k = d.toISOString().slice(0, 10); out.push(by.get(k) ?? { day: k, spend: 0, revenue: 0, orders: 0 }); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}

export default async function Home({ searchParams }: { searchParams: Promise<{ p?: string; de?: string; ate?: string }> }) {
  const ctx = await appContext();
  // Conta só de TV (sem nenhuma outra tela) vai direto para o painel.
  if (ctx.permissions.size === 1 && ctx.permissions.has('realtime.tv')) redirect('/tv');
  // Vendedor tem o painel dele: só o que precisa para vender e a Nina.
  if ((await screenRole(ctx)) === 'seller') redirect('/vendedor');
  const items = buildMenu(ctx.permissions).flatMap((s) => s.items).filter((i) => i.status === 'available');
  const byKey = new Map(items.map((i) => [i.key, i]));
  const org = ctx.org.organizationId;
  // tudo na tela é do período escolhido (padrão: hoje)
  const period = periodFrom(await searchParams, 'hoje');
  const canAds = ctx.permissions.has('marketing.read'); const canService = ctx.permissions.has('conversations.read');
  const canProfit = ctx.permissions.has('finance.read') && ctx.permissions.has('reports.read');
  const [[view, s, dash, campaigns, service, profit, funnel, first], hub] = await Promise.all([
    asCurrentUser(async (tx) => {
      // contas de anúncio escolhidas para ver (todas, um perfil ou contas avulsas)
      const view: AdsView | null = canAds ? await adsView(tx, org) : null;
      const accounts = view?.selected ?? null;
      return [
        view,
        await executiveSummary(tx, org, ctx.permissions, period, accounts),
        canAds ? await trafficDashboard(tx, org, { from: period.from, to: period.to, accounts }) : null,
        canAds ? await adCampaignsPanel(tx, org, { from: period.from, to: period.to, accounts }) : [],
        canService ? await servicePeriod(tx, org, period.from, period.to) : null,
        canProfit ? await profitReport(tx, org, { from: period.from, to: period.to }) : null,
        ctx.permissions.has('reports.read') ? await salesFunnelReport(tx, org, period, canAds) : null,
        (await tx.query<{ n: string | null }>('select full_name as n from public.profiles where id = auth.uid()')).rows[0]?.n?.trim().split(/\s+/)[0] ?? '',
      ] as const;
    }),
    ctx.permissions.has('integrations.read') ? integrationHub(ctx).then((h) => h.items) : Promise.resolve([]),
  ]);
  const todo = hub.filter((i) => i.state === 'ready' || i.state === 'pending' || i.state === 'error');
  const sa = s.sales, t = s.traffic, f = s.finance;
  const hasPanel = !!(sa || t || f);
  const oneDay = period.from === period.to;
  const ads = dash?.totals;
  const linkClicks = campaigns.reduce((a, c) => a + c.linkClicks, 0);
  const chartDays = dash ? dash.days.map((d) => ({ day: d.key.slice(0, 10), spend: d.spendCents, revenue: d.revenueCents, orders: d.orders })) : [];

  const todos = todosOf(s, profit, ctx.permissions.has('finance.manage'));
  const filled = dash && !oneDay ? fillDays(period.from, period.to, chartDays) : [];
  const talks = dash && !oneDay ? new Map(dash.days.map((d) => [d.key.slice(0, 10), d.conversations])) : null;
  const kpis: HomeKpi[] = [
    ...(t ? [
      { icon: 'marketing', tone: 'leaf', label: 'Investido em anúncios', href: '/trafego', value: formatBRL(t.monthCents), sub: t.costPerOrderMonthCents !== null ? `${formatBRL(t.costPerOrderMonthCents)} por pedido` : t.monthCents ? 'nenhum pedido no período' : 'sem investimento no período', series: filled.map((d) => d.spend) },
      { icon: 'chart', tone: t.roasMonth !== null && t.roasMonth < 1 ? 'coral' : 'lime', label: 'Retorno dos anúncios', href: '/trafego', value: t.roasMonth === null ? '—' : `${t.roasMonth.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}×`, sub: 'vendido ÷ investido', series: filled.map((d) => d.revenue), color: '#7CBF3B' }] : []),
    ...(ads ? [{ icon: 'comercial', tone: 'sky', label: 'Conversas dos anúncios', href: '/trafego', value: ads.conversations.toLocaleString('pt-BR'), sub: ads.conversations ? `${brlOr(per(ads.spendCents, ads.conversations))} cada uma` : 'nenhuma no período', series: filled.map((d) => talks?.get(d.day) ?? 0), color: '#2F9BD8' }] : []),
    ...(f ? [{ icon: 'financeiro', tone: 'leaf', label: 'Recebido', href: '/financeiro/pagamentos', value: formatBRL(f.receivedMonthCents), sub: 'entrou no período, de qualquer pedido' }] : []),
  ];

  return (
    <div className="space-y-6 lg:space-y-4">
      <header className="hidden flex-wrap items-end justify-between gap-4 lg:flex">
        <div>
          <p className="flex items-center gap-3 text-[13px] text-forest-500"><span className="first-letter:uppercase">{longDate()}</span>{hasPanel && <AutoRefresh seconds={60} />}</p>
          <h1 className="page-title mt-1">{greeting()}{first ? `, ${first}` : ''}</h1>
          {!hasPanel && <p className="mt-1.5 text-sm text-forest-500">Você entrou como <b className="font-semibold text-forest-700">{ROLES[ctx.org.role].name}</b>.</p>}
        </div>
        {hasPanel && <div className="head-period"><PeriodForm {...period} /></div>}
      </header>

      {hasPanel && <div className="lg:hidden"><PeriodForm {...period} /></div>}
      {hasPanel && <MobileHome s={s} profit={profit} label={periodName(period)} todos={todos} />}
      {hasPanel && <DesktopHome s={s} profit={profit} label={periodName(period)} period={period} todos={todos} funnel={funnel} kpis={kpis}
        funnelHref={`/funil?${new URLSearchParams(period.preset === 'custom' ? { de: period.from, ate: period.to } : { p: period.preset })}`} />}
      {hasPanel && view && <AdsViewPicker profiles={view.profiles} selected={view.selected} />}

      {hasPanel && (
        <section aria-label={`Resultado · ${periodName(period)}`} className="grid grid-cols-2 gap-3 lg:hidden">
          {sa && <Kpi icon="logistica" label="Faturamento agendado" href="/pedidos" value={formatBRL(sa.month.cents)}
            sub={<>{sa.month.orders} pedido(s) · ticket {formatBRL(sa.month.ticketCents)}{sa.month.canceled ? ` · ${sa.month.canceled} cancelado(s)` : ''}</>} />}
          {t && <Kpi icon="marketing" label="Investido em anúncios" href="/trafego" value={formatBRL(t.monthCents)}
            sub={t.costPerOrderMonthCents !== null ? <>{formatBRL(t.costPerOrderMonthCents)} por pedido (CPA)</> : t.monthCents ? 'nenhum pedido no período' : 'sem investimento no período'} />}
          {t && <Kpi icon="check" label="ROAS" href="/trafego" tone={t.roasMonth === null ? 'neutral' : t.roasMonth >= 2 ? 'good' : t.roasMonth >= 1 ? 'warn' : 'bad'}
            value={t.roasMonth === null ? '—' : `${t.roasMonth.toFixed(2)}×`} sub="faturamento agendado ÷ investido" />}
          {f && <Kpi icon="financeiro" label="Recebido" href="/financeiro/pagamentos" tone={f.receivedMonthCents ? 'good' : 'neutral'} value={formatBRL(f.receivedMonthCents)}
            sub="pagamentos que entraram no período (de qualquer pedido)" />}
        </section>
      )}

      {(ads || service) && (
        <section aria-labelledby="anuncios" className="space-y-3 lg:pt-3">
          <h2 id="anuncios" className="text-[13px] font-semibold uppercase tracking-wider text-forest-400">Anúncios e atendimento · {periodName(period)}</h2>
          <div className="card grid grid-cols-2 divide-forest-50 !p-0 sm:grid-cols-4 xl:grid-cols-8 xl:divide-x">
            {ads && <>
              <Metric label="Conversas iniciadas" value={ads.conversations.toLocaleString('pt-BR')} sub="pelos anúncios" title="Conversas no WhatsApp que a Meta atribui aos anúncios" />
              <Metric label="Custo por conversa" value={brlOr(per(ads.spendCents, ads.conversations))} sub="investido ÷ conversas" />
              <Metric label="Cliques no link" value={linkClicks ? linkClicks.toLocaleString('pt-BR') : '—'} sub={`${ads.clicks.toLocaleString('pt-BR')} cliques no total`} />
              <Metric label="CPC" value={brlOr(per(ads.spendCents, linkClicks))} sub="por clique no link" />
              <Metric label="CTR" value={linkClicks && ads.impressions ? `${((linkClicks / ads.impressions) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%` : '—'} sub="cliques no link ÷ impressões" />
              <Metric label="CPM" value={brlOr(ads.impressions ? (ads.spendCents / ads.impressions) * 1000 : null)} sub="por mil impressões" />
              <Metric label="Impressões" value={ads.impressions.toLocaleString('pt-BR')} sub="vezes que os anúncios apareceram" />
            </>}
            {service && <Metric label="Atendimentos" value={service.attended.toLocaleString('pt-BR')}
              sub={`${service.started} nova(s) · ${service.closed} encerrada(s)`} title="Conversas no WhatsApp do Nutra com mensagem do cliente no período" />}
          </div>
        </section>
      )}

      {dash && (
            <section className="card">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-semibold text-forest-900">{oneDay ? 'Pedidos e conversas do WhatsApp por hora' : 'Investido × faturado por dia'}</h2>
                <span className="flex items-center gap-3 text-xs text-forest-500">
                  {oneDay ? <>
                    <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-lime-300" />Conversas</span>
                    <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-leaf-600" />Pedidos</span>
                  </> : <>
                    <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 rounded bg-[rgb(var(--ink-line))]" />Investido</span>
                    <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 rounded bg-leaf-500" />Faturado</span>
                  </>}
                </span>
              </div>
              {oneDay ? <><HourChart hours={dash.hours} />{dash.hours.every((h) => h.conversations === 0) && ads && ads.conversations > 0 && <p className="mt-2 text-xs text-forest-400">As {ads.conversations} conversas dos anúncios vêm da Meta sem a hora; por hora contam só as que chegam pelo WhatsApp oficial no Nutra.</p>}</> : <DailyChart days={fillDays(period.from, period.to, chartDays)} />}
            </section>
      )}

      {canAds && <CampaignTable rows={campaigns} />}

      {(s.logistics || s.service || s.goals.length > 0) && (
        <h2 className="text-[13px] font-semibold uppercase tracking-wider text-forest-400 lg:pt-3">Agora</h2>
      )}
      {(s.logistics || s.service || s.goals.length > 0) && (
        <div className="grid gap-4 md:grid-cols-3">
          {s.logistics && (
            <Link href="/rastreamento" className="card group block transition hover:border-forest-200 hover:shadow-md">
              <h2 className="font-semibold text-forest-900">Entregas</h2>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-xs text-forest-500">Aguardando envio</dt><dd className="text-xl font-bold tabular-nums text-forest-900">{s.logistics.awaitingShipment}</dd></div>
                <div><dt className="text-xs text-forest-500">A caminho</dt><dd className="text-xl font-bold tabular-nums text-forest-900">{s.logistics.inRoute}</dd></div>
                <div><dt className="text-xs text-forest-500">Taxa de entrega (30d)</dt><dd className="text-xl font-bold tabular-nums text-leaf-600">{s.logistics.deliveryRate30d === null ? '—' : `${s.logistics.deliveryRate30d.toLocaleString('pt-BR')}%`}</dd></div>
                <div><dt className="text-xs text-forest-500">Devoluções ativas</dt><dd className={`text-xl font-bold tabular-nums ${s.logistics.returnsActive ? 'text-amber-600' : 'text-forest-900'}`}>{s.logistics.returnsActive}</dd></div>
              </dl>
            </Link>
          )}
          {s.service && (
            <Link href="/atendimentos" className="card group block transition hover:border-forest-200 hover:shadow-md">
              <h2 className="font-semibold text-forest-900">Atendimento</h2>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-xs text-forest-500">Na fila</dt><dd className={`text-xl font-bold tabular-nums ${s.service.queue ? 'text-amber-600' : 'text-forest-900'}`}>{s.service.queue}</dd></div>
                <div><dt className="text-xs text-forest-500">Esperando resposta</dt><dd className="text-xl font-bold tabular-nums text-forest-900">{s.service.waitingReply}</dd></div>
                <div><dt className="text-xs text-forest-500">Abertas</dt><dd className="text-xl font-bold tabular-nums text-forest-900">{s.service.open}</dd></div>
                {sa && <div><dt className="text-xs text-forest-500">Tarefas abertas</dt><dd className={`text-xl font-bold tabular-nums ${sa.tasksOverdue ? 'text-amber-600' : 'text-forest-900'}`}>{sa.tasksOpen}</dd></div>}
              </dl>
            </Link>
          )}
          {s.goals.length > 0 && (
            <section className="card">
              <h2 className="font-semibold text-forest-900">Metas em andamento</h2>
              <ul className="mt-3 space-y-3">
                {s.goals.map((g) => {
                  const m = GOAL_METRICS[g.metric as GoalMetric];
                  const fmt = (v: number) => (m?.money ? formatBRL(v) : String(v));
                  return (
                    <li key={g.name + g.periodEnd}>
                      <div className="mb-1 flex justify-between gap-2 text-[13px]"><span className="truncate text-forest-700">{g.name}</span><span className="shrink-0 tabular-nums text-forest-500">{fmt(g.actual)} / {fmt(g.target)}</span></div>
                      <Progress value={g.actual} max={g.target} />
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      )}

      <nav className="grid grid-cols-2 gap-3 lg:hidden" aria-label="Mais do Início">
        {(['tempo-real', 'mapa', 'visao-geral', 'meu-painel'] as const).filter((k) => byKey.has(k)).map((k) => (
          <Link key={k} href={byKey.get(k)!.href} className="card flex min-h-[56px] items-center gap-3 text-sm font-bold text-forest-900"><Icon name={ITEM_ICON[k] ?? 'spark'} className="h-5 w-5 shrink-0" />{byKey.get(k)!.label}</Link>
        ))}
      </nav>

      {todo.length > 0 && (
        <section className="card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-forest-900">Integrações esperando você</h2>
              <p className="text-sm text-forest-500">{hub.length - todo.length} de {hub.length} funcionando</p>
            </div>
            <Link href="/admin/integracoes" className="btn-secondary">Abrir integrações <Icon name="arrow" /></Link>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {todo.map((i) => (
              <li key={i.key}>
                <Link href={i.href} className="flex items-center gap-3 rounded-xl border border-forest-50 p-2.5 transition hover:border-forest-100 hover:bg-forest-50/50">
                  <IntegrationMark k={i.key} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-forest-800">{i.name}</span>
                  <StatePill state={i.state} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
