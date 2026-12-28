import Link from 'next/link';
import { attendingNow, flowSnapshot, journeyLive, realtimeSnapshot, ziveConversations, type LiveEvent } from '@nutra/domain';
import { LOGISTICS_STATUS, buildMenu, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { Bars, Progress } from '@/components/ui/bars';
import { LiveRefresh } from '@/components/ui/live-refresh';
import { FlowGraph, type FlowNodeKey } from '@/components/ui/flow-graph';
import { AttendingPanel } from '@/components/journey/attending';
import { JourneyLivePanel } from '@/components/journey/live';

/** Para onde cada etapa do fluxo leva (só telas que o cargo pode abrir). */
const FLOW_LINK: Record<FlowNodeKey, string> = {
  leads: 'atendimentos', conversations: 'atendimentos', customers: 'clientes', tasks: 'tarefas', deals: 'crm', won: 'crm',
  drafts: 'pedidos', confirmed: 'pedidos', to_ship: 'rastreamento', in_transit: 'rastreamento', delivered: 'rastreamento', received: 'pagamentos',
};

export const metadata = { title: 'Tempo real' };

export default async function Page() {
  const ctx = await requirePermission('realtime.read');
  const org = ctx.org.organizationId;
  const canConversations = ctx.permissions.has('conversations.read');
  const [s, flow, live, zive] = await asCurrentUser(async (tx) => [await realtimeSnapshot(tx, org), await flowSnapshot(tx, org), await journeyLive(tx, org),
    canConversations && await ziveConversations(tx, org) > 0 ? await attendingNow(tx, org) : null] as const);
  // o funil da ZiveChatz entra na mesma linha do tempo e na conta de quem espera a atendente
  const oldest = [live.waitingOldest, ...(zive?.rows ?? []).filter((r) => r.stage === 'waiting').map((r) => r.since.toISOString())].filter((x): x is string => !!x).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
  const journey = zive ? { ...live, waitingAttendant: live.waitingAttendant + zive.waiting, waitingOldest: oldest,
    feed: [...live.feed, ...zive.events.map((e): LiveEvent => ({ at: e.at.toISOString(), kind: e.kind, conversationId: e.conversationId, orderId: null, who: e.who, text: e.attendant, cents: null, origin: null }))]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 30) } : live;
  const menu = new Map(buildMenu(ctx.permissions).flatMap((x) => x.items).filter((i) => i.status === 'available').map((i) => [i.key, i.href]));
  const hrefs = Object.fromEntries(Object.entries(FLOW_LINK).flatMap(([k, m]) => (menu.has(m) ? [[k, menu.get(m)!]] : [])));
  const top = Math.max(1, ...s.ranking.map((r) => r.cents));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Principal" title="Tempo real" description={`O funil da empresa agora: de onde chegam os contatos até o dinheiro recebido. Gerado às ${formatDateTime(s.generatedAt)}.`}>
        <LiveRefresh />
        {ctx.permissions.has('realtime.tv') && <Link href="/tv" className="btn-secondary" target="_blank">Modo TV ↗</Link>}
      </PageHeader>
      {zive && <AttendingPanel data={zive} now={live.generatedAt} />}
      <FlowGraph data={flow.stages} hrefs={hrefs} />
      <JourneyLivePanel data={journey} canConversations={canConversations} canOrders={ctx.permissions.has('orders.read')} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Vendido hoje" value={formatBRL(s.cents)} />
        <Stat label="Pedidos hoje" value={s.orders} />
        <Stat label="Na última hora" value={s.lastHour} />
        <Stat label="Entregues hoje" value={s.deliveredToday} />
      </div>
      <section className="card">
        <h2 className="mb-3 text-lg font-bold text-forest-900">Por hora</h2>
        <Bars data={s.hourly.map((h) => h.cents)} format={(v) => formatBRL(v)} label={(i) => `${String(i).padStart(2, '0')}h`} />
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Ranking do dia</h2>
          {s.ranking.length === 0 ? <p className="text-sm text-forest-400">Nenhuma venda confirmada hoje.</p> :
            <ol className="space-y-3">{s.ranking.map((r, i) => (
              <li key={r.name + i}><div className="flex justify-between text-sm"><span className="font-semibold">{['🥇', '🥈', '🥉'][i] ?? `${i + 1}.`} {r.name}</span><span className="tabular-nums">{formatBRL(r.cents)} · {r.orders}</span></div><Progress value={r.cents} max={top} /></li>))}</ol>}
        </section>
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Últimos pedidos</h2>
          {s.recent.length === 0 ? <p className="text-sm text-forest-400">Nenhum pedido confirmado hoje.</p> :
            <ul className="divide-y divide-forest-50">{s.recent.map((r) => (
              <li key={r.number} className="flex items-center justify-between py-2 text-sm">
                <span><b>#{r.number}</b> <span className="text-forest-400">· {new Intl.DateTimeFormat('pt-BR', { timeStyle: 'short', timeZone: 'America/Belem' }).format(new Date(r.confirmedAt))} · {LOGISTICS_STATUS[r.logistics as keyof typeof LOGISTICS_STATUS] ?? r.logistics}</span></span>
                <span className="font-semibold tabular-nums">{formatBRL(r.totalCents)}</span>
              </li>))}</ul>}
        </section>
      </div>
    </div>
  );
}
