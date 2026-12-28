import { adCodesReport, listAdAccounts, whatsappNumbers, campaignUtmLink, campaignWhatsAppLink, capiSummary, listCampaigns, trackingSummary, type CapiOrderEvent } from '@nutra/domain';

const ORDER_EVENTS: [CapiOrderEvent, string][] = [
  ['OrderShipped', 'Enviados'], ['OrderDelivered', 'Entregues'], ['OrderCanceled', 'Cancelados ou frustrados'], ['OrderReturned', 'Devolvidos'],
];
import { ATTRIBUTION, CAMPAIGN_PLATFORM, formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate, periodFrom, periodName } from '@/lib/period';
import { AdCodes } from '@/components/traffic/ad-codes';
import { AutoTracking } from '@/components/traffic/auto-tracking';
import { AdsAutoSync } from '@/components/traffic/ads-auto-sync';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { EmptyState, PageHeader, Stat } from '@/components/ui/page-header';
import { PeriodForm } from '@/components/ui/period-form';
import { ActionForm } from '@/components/ui/action-form';
import { linkAdAction } from '../trafego/actions';
import { MarketingNav } from '../trafego/nav';
import { Icon } from '@/components/ui/icons';

export const metadata = { title: 'Tracking' };
type SP = { p?: string; de?: string; ate?: string; campanha?: string; fone?: string; url?: string; msg?: string };

function Breakdown({ title, total, by }: { title: string; total: number; by: Record<string, number> }) {
  const keys = Object.keys(by).sort((a, b) => (by[b] ?? 0) - (by[a] ?? 0));
  return (
    <div className="card">
      <h2 className="font-bold text-forest-900">{title}</h2>
      {total === 0 ? <p className="mt-2 text-sm text-forest-400">Nenhum no período.</p> : (
        <ul className="mt-3 space-y-2">{keys.map((k) => {
          const v = by[k] ?? 0; const pct = Math.round((v / total) * 100);
          return (
            <li key={k}>
              <div className="flex justify-between text-sm"><span className={k === 'none' ? 'text-forest-400' : 'text-forest-800'}>{ATTRIBUTION[k] ?? k}</span>
                <span className="tabular-nums text-forest-500">{v} · {pct}%</span></div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-forest-50"><div className={`h-full rounded-full ${k === 'none' ? 'bg-forest-200' : 'bg-leaf-500'}`} style={{ width: `${pct}%` }} /></div>
            </li>);
        })}</ul>
      )}
    </div>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePermission('tracking.read');
  const sp = await searchParams;
  const period = periodFrom(sp);
  const { from, to, preset } = period;
  const canManage = ctx.permissions.has('marketing.manage');
  const canMkt = ctx.permissions.has('marketing.read');
  const [s, campaigns, capi, codes, accounts, numbers] = await asCurrentUser(async (tx) => [
    await trackingSummary(tx, ctx.org.organizationId, { from, to }),
    await listCampaigns(tx, ctx.org.organizationId),
    ctx.permissions.has('marketing.read') ? await capiSummary(tx, ctx.org.organizationId) : null,
    canMkt ? await adCodesReport(tx, ctx.org.organizationId, { from, to }) : null,
    canMkt ? await listAdAccounts(tx, ctx.org.organizationId) : [],
    canMkt ? await whatsappNumbers(tx, ctx.org.organizationId) : [],
  ] as const);
  const metaAccounts = accounts.filter((a) => a.provider === 'meta' && a.enabled);
  const liveNumbers = numbers.filter((x) => x.status === 'connected');
  const sel = campaigns.find((c) => c.id === sp.campanha) ?? campaigns.find((c) => c.status === 'active');
  const phone = (sp.fone ?? '').replace(/\D/g, '');
  const wa = sel && phone.length >= 10 && phone.length <= 15 ? campaignWhatsAppLink(phone, sel.code, sp.msg?.trim() || undefined) : null;
  const utm = sel && sp.url ? campaignUtmLink(sp.url.trim(), sel) : null;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Marketing" title="Tracking"
        description="De onde vêm as conversas e os pedidos. A atribuição é automática pelo anúncio Click-to-WhatsApp ou pelo código #XXXXX na mensagem; a equipe pode informar a origem no atendimento ou no pedido.">
        <AutoRefresh seconds={60} />
      </PageHeader>
      <MarketingNav current="/tracking" permissions={ctx.permissions} />
      {ctx.permissions.has('marketing.manage') && <AdsAutoSync />}
      <PeriodForm from={from} to={to} preset={preset} />
      {capi && (
        <AutoTracking
          metaAds={{ connected: metaAccounts.length > 0, accounts: metaAccounts.map((a) => a.name), error: metaAccounts.find((a) => a.lastError)?.lastError ?? null }}
          whatsapp={{ connected: liveNumbers.length > 0, numbers: liveNumbers.map((x) => x.display ?? x.phoneNumberId) }}
          adConversations={s.conversationsBy.ad_referral ?? 0} sent={capi.sent} sentValueCents={capi.sentValueCents}
          waitingReason={capi.waiting > 0 ? capi.lastReason : null} />
      )}
      {codes && (
        <details className="group" open={codes.length > 0}>
          <summary className="card flex cursor-pointer list-none items-center justify-between gap-3 text-sm">
            <span><b className="text-forest-900">Plano B: código no anúncio</b>
              <span className="block text-forest-500">Só enquanto o WhatsApp oficial não está conectado: o código vai no nome do anúncio e na mensagem pronta, e quem atende cola a mensagem no pedido.</span></span>
            <Icon name="back" className="h-4 w-4 shrink-0 -rotate-90 text-forest-400 transition group-open:rotate-90" />
          </summary>
          <div className="mt-3"><AdCodes rows={codes} canManage={canManage} periodLabel={periodName(period)} /></div>
        </details>
      )}

      <section className="grid gap-3 sm:grid-cols-3">
        <Stat label="Conversas novas" value={s.conversations} sub={`${brDate(from)} a ${brDate(to)}`} />
        <Stat label="Pedidos confirmados" value={s.orders} sub={`${s.ordersFromConversation} vindos de atendimento`} />
        <Stat label="Pedidos sem origem" value={s.ordersBy.none ?? 0} tone={(s.ordersBy.none ?? 0) > s.orders / 2 ? 'warn' : 'default'}
          sub={s.orders ? `${Math.round(((s.ordersBy.none ?? 0) / s.orders) * 100)}% do total` : '—'} />
      </section>
      {capi && (
        <section className="card flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-bold text-forest-900">Vendas devolvidas para a Meta</h2>
            <p className="mt-1 max-w-2xl text-sm text-forest-500">
              Cada venda confirmada de uma conversa que veio de anúncio é enviada uma vez para a Meta, com o valor do pedido.
              Assim a Meta aprende quem compra e otimiza as campanhas para vendas, não só para conversas.
            </p>
            {capi.lastReason && (capi.waiting > 0 || capi.failed > 0) && <p className="mt-2 text-xs text-amber-700">{capi.lastReason}</p>}
          </div>
          <dl className="flex gap-6 text-sm">
            <div><dt className="text-xs text-forest-400">Enviadas (30 dias)</dt><dd className="text-lg font-bold tabular-nums text-forest-900">{capi.sent}</dd>
              <dd className="text-xs text-forest-400">{capi.sent ? formatBRL(capi.sentValueCents) : '—'}</dd></div>
            <div><dt className="text-xs text-forest-400">Aguardando</dt><dd className="text-lg font-bold tabular-nums text-forest-900">{capi.waiting}</dd></div>
            <div><dt className="text-xs text-forest-400">Com falha</dt><dd className={`text-lg font-bold tabular-nums ${capi.failed ? 'text-amber-700' : 'text-forest-900'}`}>{capi.failed}</dd>
              {capi.lastSentAt && <dd className="text-xs text-forest-400">último envio {formatDateTime(capi.lastSentAt)}</dd>}</div>
          </dl>
          <div className="w-full border-t border-forest-100 pt-3">
            <p className="text-xs text-forest-500">
              Depois da compra, a Meta também fica sabendo o que aconteceu com o pedido (sem repetir o valor), para separar quem compra e recebe de quem cancela ou devolve.
            </p>
            <ul className="mt-2 flex flex-wrap gap-2 text-xs">
              {ORDER_EVENTS.map(([k, label]) => (
                <li key={k} className="rounded-full border border-forest-100 bg-forest-50 px-3 py-1 text-forest-700">
                  {label} <b className="tabular-nums text-forest-900">{capi.orderEvents[k]}</b>
                </li>
              ))}
              {capi.orderEventsWaiting > 0 && <li className="rounded-full px-3 py-1 text-forest-500">aguardando {capi.orderEventsWaiting}</li>}
              {capi.orderEventsFailed > 0 && <li className="rounded-full px-3 py-1 text-amber-700">com falha {capi.orderEventsFailed}</li>}
            </ul>
          </div>
        </section>
      )}
      <section className="grid gap-4 lg:grid-cols-2">
        <Breakdown title="Conversas por forma de atribuição" total={s.conversations} by={s.conversationsBy} />
        <Breakdown title="Pedidos por forma de atribuição" total={s.orders} by={s.ordersBy} />
      </section>

      {s.unmappedAds.length > 0 && (
        <section className="card border-amber-200 bg-amber-50/40">
          <h2 className="font-bold text-forest-900">Anúncios sem campanha</h2>
          <p className="mt-1 text-sm text-forest-500">Conversas chegaram por estes anúncios Click-to-WhatsApp, mas o ID não está em nenhuma campanha. Ao ligar, as conversas já recebidas passam a contar.</p>
          <ul className="mt-4 divide-y divide-amber-100">{s.unmappedAds.map((a) => (
            <li key={a.sourceId} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0"><p className="font-semibold text-forest-900">{a.headline ?? 'Anúncio sem título'}</p>
                <p className="font-mono text-xs text-forest-400">ID {a.sourceId} · {a.conversations} conversa(s)</p></div>
              {canManage && campaigns.length > 0 && (
                <ActionForm action={linkAdAction} submit="Ligar" submitClass="btn-secondary" inline className="flex items-center gap-1.5">
                  <input type="hidden" name="adId" value={a.sourceId} />
                  <select name="campaignId" className="input w-56" aria-label="Campanha">{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                </ActionForm>
              )}
            </li>))}
          </ul>
        </section>
      )}

      <section className="card">
        <h2 className="font-bold text-forest-900">Gerar links de rastreio</h2>
        {campaigns.length === 0 ? <p className="mt-2 text-sm text-forest-400">Crie uma campanha para gerar links.</p> : (
          <>
            <form className="mt-4 grid items-end gap-3 sm:grid-cols-6">
              <input type="hidden" name="de" value={from} /><input type="hidden" name="ate" value={to} />
              <label className="label sm:col-span-2">Campanha<select name="campanha" defaultValue={sel?.id} className="input mt-1">
                {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name} (#{c.code})</option>)}</select></label>
              <label className="label sm:col-span-2">WhatsApp da empresa (com DDI)<input name="fone" defaultValue={sp.fone} inputMode="tel" placeholder="5591999999999" className="input mt-1" /></label>
              <label className="label sm:col-span-2">Mensagem inicial<input name="msg" defaultValue={sp.msg} maxLength={200} placeholder="Olá! Quero saber mais" className="input mt-1" /></label>
              <label className="label sm:col-span-4">Página de destino (para link com UTM)<input name="url" type="url" defaultValue={sp.url} placeholder="https://..." className="input mt-1" /></label>
              <button className="btn-secondary sm:col-span-2">Gerar</button>
            </form>
            {sel && (
              <div className="mt-5 space-y-3 text-sm">
                <p className="text-forest-500">{sel.name} · {CAMPAIGN_PLATFORM[sel.platform] ?? sel.platform} · código <b className="font-mono text-forest-900">#{sel.code}</b> — quem escrever esse código na conversa é atribuído a esta campanha.</p>
                {wa && <div><p className="label">Link do WhatsApp (use em bio, criativos, botões)</p><input readOnly value={wa} className="input mt-1 font-mono text-xs" /></div>}
                {utm && <div><p className="label">Link com UTM</p><input readOnly value={utm} className="input mt-1 font-mono text-xs" /></div>}
                {sp.url && !utm && <p className="text-red-600">Endereço inválido (use http:// ou https://).</p>}
                {sp.fone && !wa && <p className="text-red-600">Telefone inválido: informe só números com DDI e DDD (10 a 15 dígitos).</p>}
              </div>
            )}
          </>
        )}
      </section>
      {s.conversations === 0 && s.orders === 0 && <EmptyState title="Sem movimento no período" text="Quando o WhatsApp estiver conectado, as conversas chegam com a origem identificada automaticamente." />}
    </div>
  );
}
