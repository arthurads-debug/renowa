import Link from 'next/link';
import { redirect } from 'next/navigation';
import { adCampaignsPanel, executiveSummary, servicePeriod, profitReport, trafficDashboard, type ExecutiveSummary } from '@nutra/domain';
import { buildMenu, formatBRL, GOAL_METRICS, ROLES, type GoalMetric } from '@nutra/shared';
import { Icon } from '@/components/ui/icons';
import { Progress } from '@/components/ui/bars';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { DailyChart } from '@/components/traffic/dashboard';
import { MobileHome, todosOf } from '@/components/home/mobile-home';
import { CampaignTable, HourChart } from '@/components/home/ads-panel';
import { ITEM_ICON } from '@/components/ui/sidebar-nav-icons';
import { IntegrationMark, StatePill } from '@/components/ui/integration-card';
import { integrationHub } from '@/lib/integration-hub';
import { periodFrom, periodName, type Period } from '@/lib/period';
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

/** Atalhos principais, na ordem em que a equipe mais usa (só os que o cargo pode abrir). */
const SHORTCUTS = [
  { key: 'pedidos', label: 'Pedidos', icon: 'logistica' },
  { key: 'atendimentos', label: 'Atendimentos', icon: 'comercial' },
  { key: 'clientes', label: 'Clientes', icon: 'equipe' },
  { key: 'rastreamento', label: 'Rastreamento', icon: 'logistica' },
  { key: 'mapa', label: 'Mapa de vendas', icon: 'globe' },
  { key: 'trafego', label: 'Tráfego', icon: 'marketing' },
  { key: 'fin-visao', label: 'Financeiro', icon: 'financeiro' },
  { key: 'tarefas', label: 'Tarefas', icon: 'check' },
] as const;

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

interface Alert { tone: 'bad' | 'warn'; text: string; href: string }

/** Pontos de atenção: o que precisa de alguém agora, do mais grave para o menos grave. */
function alertsOf(s: ExecutiveSummary, period: Period): Alert[] {
  const a: Alert[] = [];
  const f = s.finance, l = s.logistics, st = s.stock, sv = s.service, sa = s.sales, t = s.traffic;
  if (f?.overdueCount) a.push({ tone: 'bad', text: `${f.overdueCount} pedido(s) entregue(s) há mais de 7 dias sem pagamento · ${formatBRL(f.overdueCents)}`, href: '/financeiro/receber' });
  if (f?.payablesOverdueCount) a.push({ tone: 'bad', text: `${f.payablesOverdueCount} conta(s) a pagar vencida(s) · ${formatBRL(f.payablesOverdueCents)}`, href: '/financeiro/pagar' });
  if (st?.out) a.push({ tone: 'bad', text: `${st.out} produto(s) sem estoque`, href: '/estoque' });
  if (f && f.frustrationRate !== null && f.frustrationRate >= 20) a.push({ tone: 'bad', text: `Frustração em ${f.frustrationRate}% dos pedidos entregues (60 dias)`, href: '/financeiro/frustrados' });
  if (t?.roasMonth !== null && t?.roasMonth !== undefined && t.roasMonth < 1) a.push({ tone: 'bad', text: `ROAS (${periodName(period).toLowerCase()}) em ${t.roasMonth.toFixed(2)}: vendendo menos do que investe`, href: '/trafego' });
  if (f?.payablesTodayCount) a.push({ tone: 'warn', text: `${f.payablesTodayCount} conta(s) vencendo hoje · ${formatBRL(f.payablesTodayCents)}`, href: '/financeiro/pagar' });
  if (l?.incidentsOpen) a.push({ tone: 'warn', text: `${l.incidentsOpen} ocorrência(s) de entrega em aberto`, href: '/ocorrencias' });
  if (l?.stalled) a.push({ tone: 'warn', text: `${l.stalled} envio(s) parado(s) há mais de ${l.stalledDays} dias`, href: '/rastreamento' });
  if (st?.critical) a.push({ tone: 'warn', text: `${st.critical} produto(s) acabando antes da reposição chegar`, href: '/estoque' });
  if (sv?.queue) a.push({ tone: 'warn', text: `${sv.queue} conversa(s) na fila sem atendente`, href: '/atendimentos' });
  if (sa?.tasksOverdue) a.push({ tone: 'warn', text: `${sa.tasksOverdue} tarefa(s) atrasada(s)`, href: '/tarefas' });
  if (sa?.drafts) a.push({ tone: 'warn', text: `${sa.drafts} pedido(s) em rascunho esperando confirmação`, href: '/pedidos' });
  if (l?.awaitingShipment) a.push({ tone: 'warn', text: `${l.awaitingShipment} pedido(s) aguardando envio`, href: '/rastreamento' });
  return a;
}

export default async function Home({ searchParams }: { searchParams: Promise<{ p?: string; de?: string; ate?: string }> }) {
  const ctx = await appContext();
  // Conta só de TV (sem nenhuma outra tela) vai direto para o painel.
  if (ctx.permissions.size === 1 && ctx.permissions.has('realtime.tv')) redirect('/tv');
  // Vendedor tem o painel dele: só o que precisa para vender e a Nina.
  if ((await screenRole(ctx)) === 'seller') redirect('/vendedor');
  const items = buildMenu(ctx.permissions).flatMap((s) => s.items).filter((i) => i.status === 'available');
  const byKey = new Map(items.map((i) => [i.key, i]));
  const shortcuts = SHORTCUTS.filter((s) => byKey.has(s.key)).map((s) => ({ ...s, href: byKey.get(s.key)!.href }));
  const org = ctx.org.organizationId;
  // tudo na tela é do período escolhido (padrão: hoje)
  const period = periodFrom(await searchParams, 'hoje');
  const canAds = ctx.permissions.has('marketing.read'); const canService = ctx.permissions.has('conversations.read');
  const canProfit = ctx.permissions.has('finance.read') && ctx.permissions.has('reports.read');
  const [[view, s, dash, campaigns, service, profit], hub] = await Promise.all([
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
      ] as const;
    }),
    ctx.permissions.has('integrations.read') ? integrationHub(ctx).then((h) => h.items) : Promise.resolve([]),
  ]);
  const todo = hub.filter((i) => i.state === 'ready' || i.state === 'pending' || i.state === 'error');
  const alerts = alertsOf(s, period);
  const sa = s.sales, t = s.traffic, f = s.finance;
  const hasPanel = !!(sa || t || f);
  const oneDay = period.from === period.to;
  const ads = dash?.totals;
  const linkClicks = campaigns.reduce((a, c) => a + c.linkClicks, 0);
  const chartDays = dash ? dash.days.map((d) => ({ day: d.key.slice(0, 10), spend: d.spendCents, revenue: d.revenueCents, orders: d.orders })) : [];

  return (
    <div className="space-y-6">
      <header className="hidden flex-wrap items-end justify-between gap-3 lg:flex">
        <div>
          <p className="page-eyebrow">{greeting()} · <span className="capitalize">{longDate()}</span></p>
          <h1 className="page-title mt-1">{ctx.org.organizationName}</h1>
          <p className="mt-1.5 text-sm text-forest-500">{hasPanel ? 'Como a operação está agora. Valores ao vivo, direto do banco.' : <>Você entrou como <b className="font-semibold text-forest-700">{ROLES[ctx.org.role].name}</b>.</>}</p>
        </div>
        <div className="flex items-center gap-2">
          {hasPanel && <AutoRefresh seconds={60} />}
          {byKey.has('visao-geral') && <Link href="/visao-geral" className="btn-secondary">Relatório completo <Icon name="arrow" /></Link>}
        </div>
      </header>

      {hasPanel && <PeriodForm {...period} />}
      {hasPanel && <MobileHome s={s} profit={profit} label={periodName(period)} todos={todosOf(s, profit, ctx.permissions.has('finance.manage'))} />}
      {hasPanel && view && <AdsViewPicker profiles={view.profiles} selected={view.selected} />}

      {hasPanel && (
        <section aria-label={`Resultado · ${periodName(period)}`} className="grid grid-cols-2 gap-3 xl:grid-cols-4">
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
        <section aria-labelledby="anuncios" className="space-y-3">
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

      {(dash || alerts.length > 0) && (
        <div className="grid gap-4 lg:grid-cols-3">
          {dash && (
            <section className="card lg:col-span-2">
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
          <section className={`card max-lg:hidden ${dash ? '' : 'lg:col-span-3'}`} aria-labelledby="saude">
            <h2 id="saude" className="font-semibold text-forest-900">Saúde da operação</h2>
            {alerts.length === 0
              ? <p className="mt-3 flex items-center gap-2 text-sm text-leaf-600"><Icon name="check" /> Tudo em dia. Nada precisa de você agora.</p>
              : <ul className="mt-3 space-y-1.5">
                  {alerts.slice(0, 7).map((x) => (
                    <li key={x.text}>
                      <Link href={x.href} className="flex items-start gap-2.5 rounded-lg px-2 py-1.5 text-[13px] text-forest-700 transition hover:bg-forest-50">
                        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${x.tone === 'bad' ? 'bg-red-500' : 'bg-amber-400'}`} aria-hidden />
                        <span className="flex-1">{x.text}</span>
                      </Link>
                    </li>
                  ))}
                  {alerts.length > 7 && <li className="px-2 text-xs text-forest-400">e mais {alerts.length - 7}</li>}
                </ul>}
          </section>
        </div>
      )}

      {canAds && <CampaignTable rows={campaigns} />}

      {(s.logistics || s.service || s.goals.length > 0) && (
        <h2 className="text-[13px] font-semibold uppercase tracking-wider text-forest-400">Agora</h2>
      )}
      {(s.logistics || s.service || s.goals.length > 0) && (
        <div className="grid gap-4 md:grid-cols-3">
          {s.logistics && (
            <Link href="/rastreamento" className="card group block transition hover:border-forest-200 hover:shadow-md">
              <h2 className="font-semibold text-forest-900">Entregas</h2>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-xs text-forest-500">Aguardando envio</dt><dd className="text-xl font-bold tabular-nums text-forest-900">{s.logistics.awaitingShipment}</dd></div>
                <div><dt className="text-xs text-forest-500">A caminho</dt><dd className="text-xl font-bold tabular-nums text-forest-900">{s.logistics.inRoute}</dd></div>
                <div><dt className="text-xs text-forest-500">Taxa de entrega (30d)</dt><dd className="text-xl font-bold tabular-nums text-leaf-600">{s.logistics.deliveryRate30d === null ? '—' : `${s.logistics.deliveryRate30d}%`}</dd></div>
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

      {shortcuts.length > 0 && (
        <section aria-labelledby="atalhos" className="space-y-3 max-lg:hidden">
          <h2 id="atalhos" className="text-[13px] font-semibold uppercase tracking-wider text-forest-400">Atalhos</h2>
          <div className="flex flex-wrap gap-2">
            {shortcuts.map((x) => (
              <Link key={x.key} href={x.href} className="inline-flex items-center gap-2 rounded-xl border border-forest-100 bg-white px-3.5 py-2 text-sm font-medium text-forest-800 transition hover:border-forest-200 hover:bg-forest-50">
                <span className="text-forest-500"><Icon name={x.icon} /></span>{x.label}
              </Link>
            ))}
          </div>
        </section>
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
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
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
