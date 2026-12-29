import Link from 'next/link';
import { JourneyTimeline } from '@/components/journey/timeline';
import { OriginChip } from '@/components/journey/live';
import { notFound } from 'next/navigation';
import { customerConversation, DomainError, getOrder, listActiveMembers, listCampaigns, listOrderCreatives, orderConversion, log123Shipment, log123Status, orderAdOrigin, orderLogistics, customerJourney } from '@nutra/domain';
import { ATTRIBUTION, AXIS_LABEL, CARRIERS, PAYMENT_METHOD, PAYMENT_METHODS, businessDate, INCIDENT_KIND, INCIDENT_STATUS, RETURN_REASON, RETURN_STATUS, STATUS_LABELS, formatBRL, formatDateTime, nextStatuses, type OrderAxis } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader } from '@/components/ui/page-header';
import { StatusBadge } from '@/components/ui/status-badge';
import { ActionForm } from '@/components/ui/action-form';
import { cancelOrderAction, changeValueAction, freightCostAction, paymentMethodAction, receiveAction, transitionAction } from '../actions';
import { setOrderAdCodeAction, setOrderCampaignAction, setOrderCreativeAction } from '../../trafego/actions';
import { CreativeOptions } from '@/components/orders/creative-options';
import { FacebookCard } from './facebook';
import { Log123Card } from './log123';
import { openIncidentAction, openReturnAction, setTrackingAction, trackingEventAction } from '../../rastreamento/actions';

export const metadata = { title: 'Pedido' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('orders.read');
  const { id } = await params;
  const data = await asCurrentUser((tx) => getOrder(tx, ctx.org.organizationId, id))
    .catch((e) => { if (e instanceof DomainError || (e as { name?: string }).name === 'ZodError') notFound(); throw e; });
  const { order: o, items, history, valueChanges } = data;
  const confirmed = o.commercial === 'confirmed';
  const canLogi = confirmed && ctx.permissions.has('logistics.manage');
  const canOrigin = ctx.permissions.has('orders.manage');
  const canCreative = canOrigin || (ctx.permissions.has('orders.create') && o.sellerUserId === ctx.user.id);
  const [logi, members, campaigns, journey, adOrigin, l123, l123Ship, creatives, conversion, talk] = await asCurrentUser((tx) => Promise.all([
    orderLogistics(tx, ctx.org.organizationId, o.id),
    canLogi ? listActiveMembers(tx, ctx.org.organizationId) : Promise.resolve([]),
    canOrigin ? listCampaigns(tx, ctx.org.organizationId) : Promise.resolve([]),
    customerJourney(tx, ctx.org.organizationId, { orderId: o.id }),
    orderAdOrigin(tx, ctx.org.organizationId, o.id),
    log123Status(tx, ctx.org.organizationId),
    log123Shipment(tx, ctx.org.organizationId, o.id),
    canCreative ? listOrderCreatives(tx, ctx.org.organizationId) : Promise.resolve([]),
    canOrigin && confirmed && !ctx.org.isDemo ? orderConversion(tx, ctx.org.organizationId, o.id) : Promise.resolve(null),
    !o.conversationId && o.customerId && ctx.permissions.has('conversations.read') ? customerConversation(tx, ctx.org.organizationId, o.customerId) : Promise.resolve(o.conversationId),
  ]));
  const finished = ['delivered', 'returned', 'stolen'].includes(o.logistics);
  const canLose = canLogi && ['posted', 'in_transit', 'out_for_delivery', 'awaiting_pickup', 'incident', 'returning'].includes(o.logistics);
  const axes: { axis: OrderAxis; status: string; live: boolean }[] = [
    { axis: 'commercial', status: o.commercial, live: true },
    { axis: 'logistics', status: o.logistics, live: confirmed },
    { axis: 'financial', status: o.financial, live: confirmed },
  ];
  const canReceive = confirmed && ctx.permissions.has('finance.manage') && ['to_receive', 'partially_received'].includes(o.financial);
  const open = o.totalCents - o.receivedCents;
  const canEditDraft = o.commercial === 'draft' && ['orders.create', 'customers.manage', 'customers.pii'].every((p) => ctx.permissions.has(p))
    && (ctx.permissions.has('orders.manage') || o.sellerUserId === ctx.user.id);
  const canChangeValue = o.commercial !== 'canceled' && !['received', 'refunded'].includes(o.financial)
    && (ctx.permissions.has('orders.manage') || (o.commercial === 'draft' && ctx.permissions.has('orders.create') && o.sellerUserId === ctx.user.id));
  const canCancel = o.commercial !== 'canceled' && o.logistics === 'awaiting_shipment' && o.receivedCents === 0
    && (ctx.permissions.has('orders.manage') || (ctx.permissions.has('orders.create') && o.sellerUserId === ctx.user.id));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Pedido" title={`#${o.number}`} description={`${o.customerName ?? "Cliente"} · criado em ${formatDateTime(o.createdAt)}${o.sellerName ? ` · vendedor ${o.sellerName}` : ''}`}>
        <Link href="/pedidos" className="btn-secondary max-lg:hidden">← Pedidos</Link>
        {ctx.permissions.has('customers.read') && <Link href={`/clientes/${o.customerId}`} className="btn-secondary">Ver cliente</Link>}
      </PageHeader>
      {o.commercial === 'draft' && ctx.permissions.has('orders.create') && (
        <section className="card flex flex-wrap items-center justify-between gap-4 border-amber-200 bg-amber-50">
          <div><h2 className="font-bold text-forest-900">Este pedido é um rascunho</h2>
            <p className="mt-1 text-sm text-forest-600">Não conta na meta e não vai para envio enquanto não for confirmado. Confira os itens, o valor e o endereço.</p></div>
          <div className="flex flex-wrap items-start gap-2">
          {canEditDraft && <Link href={`/vendedor/pedido?rascunho=${o.id}`} className="btn-secondary">Editar rascunho</Link>}
          <ActionForm action={transitionAction} submit="Confirmar pedido" confirm={`Confirmar o pedido #${o.number}? Ele passa a contar na meta e segue para envio.`}>
            <input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="axis" value="commercial" /><input type="hidden" name="to" value="confirmed" />
          </ActionForm>
          </div>
        </section>
      )}
      <div className="grid gap-4 md:grid-cols-3">
        {axes.map(({ axis, status, live }) => {
          const next = live ? nextStatuses(axis, status).filter((n) => ctx.permissions.has(n.permission)) : [];
          return (
            <section key={axis} className="card">
              <p className="text-xs font-semibold uppercase tracking-wider text-forest-400">{AXIS_LABEL[axis]}</p>
              <div className="mt-2">{live ? <StatusBadge axis={axis} status={status} /> : <span className="text-sm text-forest-400">Disponível após confirmar</span>}</div>
              {next.length > 0 && (
                <ActionForm action={transitionAction} submit="Atualizar" submitClass="btn-secondary" className="mt-4 space-y-2">
                  <input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="axis" value={axis} />
                  <select name="to" className="input" aria-label={`Novo status ${AXIS_LABEL[axis]}`}>
                    {next.map((n) => <option key={n.to} value={n.to}>{STATUS_LABELS[axis][n.to] ?? n.to}</option>)}
                  </select>
                  <input name="note" placeholder="Observação (opcional)" className="input" />
                </ActionForm>
              )}
            </section>
          );
        })}
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="card overflow-x-auto lg:col-span-2">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Itens</h2>
          <table className="table">
            <thead><tr><th>Item</th><th className="text-right">Qtd.</th><th className="text-right">Unitário</th><th className="text-right">Total</th></tr></thead>
            <tbody>{items.map((i) => (
              <tr key={i.id}><td>{i.isKit && <span className="badge mr-2 bg-lime-200 text-forest-800">kit</span>}{i.description}{i.kitLabel && i.kitLabel !== i.description && <span className="block text-xs font-semibold text-leaf-700">{i.kitLabel}</span>}</td>
                <td className="text-right tabular-nums">{i.quantity}</td><td className="text-right tabular-nums">{formatBRL(i.unitPriceCents)}</td><td className="text-right tabular-nums">{formatBRL(i.totalCents)}</td></tr>))}
            </tbody>
          </table>
          <dl className="ml-auto mt-4 max-w-xs space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-forest-400">Subtotal</dt><dd className="tabular-nums">{formatBRL(o.subtotalCents)}</dd></div>
            <div className="flex justify-between"><dt className="text-forest-400">Desconto</dt><dd className="tabular-nums">− {formatBRL(o.discountCents)}</dd></div>
            <div className="flex justify-between"><dt className="text-forest-400">Frete cobrado</dt><dd className="tabular-nums">+ {formatBRL(o.shippingCents)}</dd></div>
            <div className="flex justify-between text-base font-bold text-forest-900"><dt>Valor da venda</dt><dd className="tabular-nums">{formatBRL(o.totalCents)}</dd></div>
            {o.cardFeeCents > 0 && <>
              <div className="flex justify-between"><dt className="text-forest-400">Taxa do parcelamento no cartão</dt><dd className="tabular-nums">+ {formatBRL(o.cardFeeCents)}</dd></div>
              <div className="flex justify-between"><dt className="text-forest-400">Cliente paga</dt><dd className="tabular-nums">{formatBRL(o.totalCents + o.cardFeeCents)}</dd></div>
              <p className="pb-1 text-xs text-forest-400">A taxa é do cartão: não entra no valor a receber, na meta nem na comissão.</p>
            </>}
            <div className="flex justify-between"><dt className="text-forest-400">Recebido</dt><dd className="tabular-nums text-leaf-600">{formatBRL(o.receivedCents)}</dd></div>
            {o.paidBy.map((p) => <div key={p.method} className="flex justify-between text-xs"><dt className="text-forest-400">Entrou por {PAYMENT_METHOD[p.method] ?? p.method}</dt><dd className="tabular-nums">{formatBRL(p.cents)}</dd></div>)}
          </dl>
          {canChangeValue && (
            <details className="mt-4 rounded-xl border border-forest-100 p-3">
              <summary className="cursor-pointer text-sm font-semibold text-forest-900">Alterar valor</summary>
              <ActionForm key={`${o.totalCents}-${o.cardFeeCents}`} action={changeValueAction} submit="Salvar valor" submitClass="btn-secondary" className="mt-3 grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="orderId" value={o.id} />
                <label className="label">Valor da venda (R$)<input name="totalCents" required inputMode="decimal" defaultValue={(o.totalCents / 100).toFixed(2).replace('.', ',')} className="input mt-1" />
                  <span className="mt-1 block text-xs font-normal text-forest-400">O que a empresa vai receber.</span></label>
                <label className="label">Taxa do cartão (R$)<input name="cardFeeCents" inputMode="decimal" defaultValue={(o.cardFeeCents / 100).toFixed(2).replace('.', ',')} className="input mt-1" />
                  <span className="mt-1 block text-xs font-normal text-forest-400">Só fica anotada, não entra na conta.</span></label>
                <label className="label sm:col-span-2">Motivo<input name="reason" required minLength={3} maxLength={255} placeholder="Ex.: desconto combinado, kit personalizado" className="input mt-1" /></label>
                {l123Ship && l123Ship.status !== 'queued' && <p className="text-xs text-amber-700 sm:col-span-2">Este pedido já foi para a 123log. O valor muda aqui no Nutra, mas lá continua o que foi enviado.</p>}
              </ActionForm>
            </details>
          )}
          {valueChanges.length > 0 && (
            <ul className="mt-4 space-y-1 text-xs text-forest-500">{valueChanges.map((v) => (
              <li key={v.id}><b className="text-forest-800">Valor de {formatBRL(v.oldTotalCents)} para {formatBRL(v.newTotalCents)}</b>
                {v.oldCardFeeCents !== v.newCardFeeCents && <> · taxa do cartão de {formatBRL(v.oldCardFeeCents)} para {formatBRL(v.newCardFeeCents)}</>} · {v.reason} · {v.actor ?? 'Nutra'}, {formatDateTime(v.at)}</li>))}
            </ul>
          )}
          {o.notes && <p className="mt-4 rounded-xl bg-forest-50 p-3 text-sm text-forest-600">{o.notes}</p>}
        </section>
        <div className="space-y-6">
          <section className="card">
            <h2 className="mb-2 text-lg font-bold text-forest-900">Origem</h2>
            {o.campaignId ? <p className="text-sm"><b className="text-forest-900">{o.campaignName}</b>
              <span className="block text-xs text-forest-400">{ATTRIBUTION[o.attribution ?? ''] ?? 'Atribuída'}</span></p>
              : <p className="text-sm text-forest-400">Não identificada</p>}
            {adOrigin && <p className="mt-1 text-xs text-forest-500">Criativo <b className="text-forest-800">{adOrigin.ad}</b> · conjunto {adOrigin.adset} <span className="font-mono">#{adOrigin.code}</span></p>}
            {journey?.origin?.adId && <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-forest-400">Criativo <OriginChip origin={journey.origin} /></p>}
            {talk && ctx.permissions.has('conversations.read') && <Link href={`/atendimentos/${talk}`} className="mt-1 inline-block text-xs font-semibold text-leaf-600 hover:underline">Ver conversa</Link>}
            {canCreative && (creatives.length > 0 || adOrigin) && (
              <ActionForm action={setOrderCreativeAction} submit="Salvar criativo" submitClass="btn-secondary" className="mt-3 space-y-2">
                <input type="hidden" name="orderId" value={o.id} />
                <label className="label">Qual criativo trouxe esta venda?
                  <select key={adOrigin?.key ?? ''} name="creative" defaultValue={adOrigin?.key ?? ''} className="input mt-1"><CreativeOptions list={creatives} current={adOrigin} /></select></label>
              </ActionForm>
            )}
            {canOrigin && (
              <details className="mt-3">
                <summary className="cursor-pointer text-xs font-semibold text-forest-600">Outras formas: código da mensagem ou só a campanha</summary>
              <ActionForm action={setOrderAdCodeAction} submit="Achar origem" submitClass="btn-secondary" inline className="mt-3 flex gap-1.5">
                <input type="hidden" name="orderId" value={o.id} />
                <input name="origin" maxLength={4000} placeholder="Cole a mensagem do cliente ou o código" className="input min-w-0 flex-1" aria-label="Mensagem do cliente ou código do anúncio" />
              </ActionForm>
              {campaigns.length > 0 && (
              <ActionForm action={setOrderCampaignAction} submit="Salvar" submitClass="btn-secondary" inline className="mt-3 flex gap-1.5">
                <input type="hidden" name="orderId" value={o.id} />
                <select name="campaignId" defaultValue={o.campaignId ?? ''} className="input min-w-0 flex-1" aria-label="Campanha de origem">
                  <option value="">Sem origem</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
              </ActionForm>
              )}
              </details>
            )}
          </section>
          {conversion && <FacebookCard orderId={o.id} c={conversion} totalCents={o.totalCents} canConnect={ctx.permissions.has('marketing.manage')} />}
          {journey && <JourneyTimeline journey={journey} linkOrders />}
          <section className="card">
            <h2 className="mb-2 text-lg font-bold text-forest-900">Entrega</h2>
            {o.shippingAddress ? (
              <p className="text-sm text-forest-600">{o.shippingAddress.street}, {o.shippingAddress.number}{o.shippingAddress.complement ? ` – ${o.shippingAddress.complement}` : ''}<br />
                {o.shippingAddress.district} · {o.shippingAddress.city}/{o.shippingAddress.state}<br />CEP {o.shippingAddress.zip}</p>
            ) : <p className="text-sm text-forest-400">{o.hasAddress ? 'Endereço oculto para o seu cargo.' : 'Sem endereço definido.'}</p>}
            {o.deliveredAt && <p className="mt-2 text-xs text-forest-400">Entregue em {formatDateTime(o.deliveredAt)}</p>}
          </section>
          <section className="card">
            <h2 className="text-lg font-bold text-forest-900">Forma de pagamento</h2>
            <p className="mb-3 mt-1 text-xs text-forest-400">O que foi combinado na venda, só para controle. Ao registrar o recebimento, dá para escolher outra.</p>
            {ctx.permissions.has('orders.manage') || ctx.permissions.has('finance.manage') || (ctx.permissions.has('orders.create') && o.sellerUserId === ctx.user.id) ? (
              <ActionForm action={paymentMethodAction} submit="Salvar" submitClass="btn-secondary" inline className="flex gap-1.5">
                <input type="hidden" name="orderId" value={o.id} />
                <select name="method" defaultValue={o.paymentMethod ?? ''} className="input min-w-0 flex-1" aria-label="Forma de pagamento combinada">
                  <option value="">Não informada</option>{PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD[m]}</option>)}</select>
              </ActionForm>
            ) : <p className="text-sm">{o.paymentMethod ? PAYMENT_METHOD[o.paymentMethod] : 'Não informada'}</p>}
          </section>
          {confirmed && ctx.permissions.has('finance.read') && (
            <section className="card">
              <h2 className="text-lg font-bold text-forest-900">Custo do frete</h2>
              <p className="mb-3 mt-1 text-xs text-forest-400">Quanto a empresa paga para entregar. Sai do lucro e não muda o valor cobrado do cliente.</p>
              {ctx.permissions.has('finance.manage') ? (
                <ActionForm action={freightCostAction} submit="Salvar" submitClass="btn-secondary" inline className="flex gap-1.5">
                  <input type="hidden" name="orderId" value={o.id} />
                  <input name="freightCents" inputMode="decimal" placeholder="Ex.: 24,90" aria-label="Custo do frete (R$)" className="input min-w-0 flex-1"
                    defaultValue={o.freightCostCents === null ? '' : (o.freightCostCents / 100).toFixed(2).replace('.', ',')} />
                </ActionForm>
              ) : <p className="text-sm">{o.freightCostCents === null ? 'Ainda não informado.' : formatBRL(o.freightCostCents)}</p>}
              {o.handlingCostCents !== null && <p className="mt-3 flex justify-between text-sm"><span className="text-forest-500">Logística da 123log</span><span className="tabular-nums">{formatBRL(o.handlingCostCents)}</span></p>}
            </section>
          )}
          {canLose && (
            <details className="card">
              <summary className="cursor-pointer font-semibold text-red-700">Pedido não vai ser entregue</summary>
              <div className="mt-3 space-y-4">{([
                ['returned', 'Devolvido', 'Perdemos o frete e a logística. O produto volta ao estoque.'],
                ['stolen', 'Roubado ou extraviado', 'Perdemos o produto, o frete e a logística.'],
              ] as const).map(([to, label, text]) => (
                <div key={to}><p className="mb-2 text-xs text-forest-500">{text}</p>
                  <ActionForm action={transitionAction} submit={`Marcar como ${label.toLowerCase()}`} submitClass="btn-secondary" confirm={`Marcar o pedido #${o.number} como ${label.toLowerCase()}? ${text} Ele sai do valor a receber.`}>
                    <input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="axis" value="logistics" /><input type="hidden" name="to" value={to} />
                  </ActionForm></div>))}
              </div>
            </details>
          )}
          {canCancel && (
            <details className="card">
              <summary className="cursor-pointer font-semibold text-red-700">Cancelar pedido</summary>
              <ActionForm action={cancelOrderAction} submit="Cancelar pedido" submitClass="btn-secondary text-red-600" className="mt-3 space-y-2"
                confirm={`Cancelar o pedido #${o.number}? Ele sai das metas e o envio é cancelado. Não dá para desfazer.`}>
                <input type="hidden" name="orderId" value={o.id} />
                <label className="label">Motivo<input name="reason" required minLength={3} maxLength={255} placeholder="Ex.: cliente desistiu" className="input mt-1" /></label>
                <p className="text-xs text-forest-400">Só antes do envio. Depois que a transportadora coleta, a 123log não cancela mais.</p>
              </ActionForm>
            </details>
          )}
          {canReceive && (
            <section className="card">
              <h2 className="mb-2 text-lg font-bold text-forest-900">Registrar recebimento</h2>
              <p className="mb-3 text-xs text-forest-400">Em aberto: {formatBRL(open)}{o.cardFeeCents > 0 && '. Registre sem a taxa do cartão.'}</p>
              <ActionForm action={receiveAction} submit="Registrar" className="space-y-2">
                <input type="hidden" name="orderId" value={o.id} />
                <input name="amountCents" required inputMode="decimal" defaultValue={(open / 100).toFixed(2).replace('.', ',')} className="input" aria-label="Valor recebido (R$)" />
                <div className="grid grid-cols-2 gap-2">
                  <select name="method" defaultValue={o.paymentMethod ?? 'pix'} className="input" aria-label="Como o dinheiro entrou">
                    {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD[m]}</option>)}</select>
                  <input type="date" name="paidAt" defaultValue={businessDate()} max={businessDate()} className="input" aria-label="Data do pagamento" />
                </div>
                <input name="note" placeholder="Observação (opcional)" className="input" />
              </ActionForm>
            </section>
          )}
        </div>
      </div>
      {(l123Ship || (l123.hasToken && confirmed && o.logistics === 'awaiting_shipment')) && (
        <Log123Card orderId={o.id} s={l123Ship} connected={l123.hasToken} canSend={canLogi || (confirmed && canOrigin)} canStop={ctx.permissions.has('logistics.manage') || canOrigin} born={Boolean(l123Ship && !l123Ship.number.startsWith('NUTRA-'))} />
      )}
      {confirmed && (
        <section className="card">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-forest-900">Rastreio</h2>
              <p className="mt-1 text-sm text-forest-600">{logi.carrier ?? 'Transportadora não informada'}{logi.trackingCode && <> · <span className="font-mono">{logi.trackingCode}</span></>}
                {logi.postedAt && <span className="text-forest-400"> · postado em {formatDateTime(logi.postedAt)}</span>}</p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              {logi.incident && <Link href="/ocorrencias" className="badge bg-red-100 text-red-700">Ocorrência: {INCIDENT_KIND[logi.incident.kind]} · {INCIDENT_STATUS[logi.incident.status]}</Link>}
              {logi.activeReturn && <Link href="/devolucoes" className="badge bg-amber-100 text-amber-800">Devolução: {RETURN_REASON[logi.activeReturn.reason]} · {RETURN_STATUS[logi.activeReturn.status]}</Link>}
            </div>
          </div>
          <div className="mt-4 grid gap-6 lg:grid-cols-2">
            <div>
              {logi.events.length === 0 ? <p className="text-sm text-forest-400">Nenhum evento de rastreio registrado.</p> : (
                <ol className="relative space-y-3 border-l border-forest-100 pl-5">{logi.events.map((e) => (
                  <li key={e.id} className="relative">
                    <span className="absolute -left-[26px] top-1 h-2.5 w-2.5 rounded-full bg-sky-500 ring-4 ring-white" />
                    <p className="text-sm text-forest-900">{e.description}{e.location && <span className="text-forest-400"> · {e.location}</span>}</p>
                    <p className="text-xs text-forest-400">{formatDateTime(e.occurredAt)} · {e.source === 'paylog' ? 'Paylog' : e.source === '123log' ? '123log' : e.author ?? 'equipe'}</p>
                  </li>))}
                </ol>
              )}
            </div>
            {canLogi && (
              <div className="space-y-4">
                <ActionForm action={setTrackingAction} submit="Salvar rastreio" submitClass="btn-secondary" className="grid gap-2 sm:grid-cols-2">
                  <input type="hidden" name="orderId" value={o.id} />
                  <label className="label">Transportadora<input name="carrier" list="carriers" defaultValue={logi.carrier ?? ''} className="input mt-1" /></label>
                  <datalist id="carriers">{CARRIERS.map((c) => <option key={c} value={c} />)}</datalist>
                  <label className="label">Código de rastreio<input name="code" defaultValue={logi.trackingCode ?? ''} className="input mt-1 font-mono" /></label>
                </ActionForm>
                {!finished && (
                  <ActionForm action={trackingEventAction} submit="Registrar evento" submitClass="btn-secondary" reset className="grid gap-2 sm:grid-cols-2">
                    <input type="hidden" name="orderId" value={o.id} />
                    <label className="label sm:col-span-2">Evento<input name="description" required minLength={2} placeholder="Ex.: Objeto em trânsito" className="input mt-1" /></label>
                    <label className="label">Local<input name="location" placeholder="Cidade/UF" className="input mt-1" /></label>
                    <label className="label">Quando<input type="datetime-local" name="occurredAt" className="input mt-1" /></label>
                  </ActionForm>
                )}
                {!logi.incident && !finished && (
                  <details className="rounded-xl border border-forest-100 p-3">
                    <summary className="cursor-pointer text-sm font-semibold text-red-700">Abrir ocorrência</summary>
                    <ActionForm action={openIncidentAction} submit="Abrir ocorrência" className="mt-3 grid gap-2 sm:grid-cols-2">
                      <input type="hidden" name="orderId" value={o.id} />
                      <label className="label">Tipo<select name="kind" className="input mt-1">{Object.entries(INCIDENT_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                      <label className="label">Responsável<select name="assigneeId" defaultValue="" className="input mt-1"><option value="">Sem responsável</option>{members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>
                      <label className="label sm:col-span-2">O que aconteceu<textarea name="description" required minLength={2} rows={2} className="input mt-1" /></label>
                      <label className="label">Prazo<input type="datetime-local" name="dueAt" className="input mt-1" /></label>
                      <label className="label flex items-center gap-2 self-end"><input type="checkbox" name="markOrder" defaultChecked className="h-4 w-4 accent-leaf-500" />Marcar o pedido como “Ocorrência”</label>
                    </ActionForm>
                  </details>
                )}
                {!logi.activeReturn && !['returned', 'stolen'].includes(o.logistics) && o.logistics !== 'awaiting_shipment' && (
                  <details className="rounded-xl border border-forest-100 p-3">
                    <summary className="cursor-pointer text-sm font-semibold text-amber-700">Abrir devolução</summary>
                    <ActionForm action={openReturnAction} submit="Abrir devolução" className="mt-3 grid gap-2 sm:grid-cols-2">
                      <input type="hidden" name="orderId" value={o.id} />
                      <label className="label">Motivo<select name="reason" className="input mt-1">{Object.entries(RETURN_REASON).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                      <label className="label">Observação<input name="notes" className="input mt-1" /></label>
                    </ActionForm>
                  </details>
                )}
              </div>
            )}
          </div>
        </section>
      )}
      <section className="card">
        <h2 className="mb-3 text-lg font-bold text-forest-900">Histórico</h2>
        {history.length === 0 ? <p className="text-sm text-forest-400">Sem movimentações.</p> : (
          <ol className="relative space-y-4 border-l border-forest-100 pl-5">{history.map((h) => (
            <li key={h.id} className="relative">
              <span className="absolute -left-[26px] top-1 h-2.5 w-2.5 rounded-full bg-leaf-500 ring-4 ring-white" />
              <p className="text-sm text-forest-900"><b>{AXIS_LABEL[h.axis as OrderAxis] ?? h.axis}:</b> {h.from ? `${STATUS_LABELS[h.axis as OrderAxis]?.[h.from] ?? h.from} → ` : ''}{STATUS_LABELS[h.axis as OrderAxis]?.[h.to] ?? h.to}
                {h.amountCents !== null && <> · {formatBRL(h.amountCents)}</>}</p>
              <p className="text-xs text-forest-400">{formatDateTime(h.at)}{h.actor ? ` · ${h.actor}` : ''}{h.note ? ` · ${h.note}` : ''}</p>
            </li>))}
          </ol>
        )}
      </section>
    </div>
  );
}
