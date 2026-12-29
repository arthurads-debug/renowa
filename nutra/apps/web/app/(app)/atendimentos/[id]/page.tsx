import { StageBadge } from '@/components/journey/attending';
import Link from 'next/link';
import { JourneyTimeline } from '@/components/journey/timeline';
import { OriginChip } from '@/components/journey/live';
import { notFound } from 'next/navigation';
import {
  DomainError, aiStatus, listPublishedFlows, conversationFunnelRun, conversationOrders, conversationSettings, enabledFunnels, getConversation, listCampaigns, listCustomers, markConversationRead,
  whatsappConnection, customerJourney,
} from '@nutra/domain';
import { ATTRIBUTION, CONVERSATION_STATUS, MESSAGE_KIND, MESSAGE_STATUS, formatBRL, formatDateTime, formatWa } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { StatusBadge, Tone } from '@/components/ui/status-badge';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { aiSuggestAction, aiSummaryAction, assignAction, claimAction, createCustomerAction, linkCustomerAction, noteAction, replyAction, statusAction } from '../actions';
import { waReady } from '@/lib/whatsapp';
import { aiReady } from '@/lib/ai';
import { setConversationCampaignAction } from '../../trafego/actions';
import { startFunnelAction, stopFunnelAction } from '../../automacoes/actions';
import { startFlowAction } from '../../automacoes/fluxos/actions';

export const metadata = { title: 'Atendimento' };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ order?: string }> }) {
  const ctx = await requirePermission('conversations.read');
  const { id } = await params;
  const { order: highlight } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const org = ctx.org.organizationId;
  const p = ctx.permissions;
  const data = await asCurrentUser(async (tx) => {
    let conv;
    try { conv = await getConversation(tx, org, id); } catch (e) { if (e instanceof DomainError && e.code === 'not_found') return null; throw e; }
    if (conv.conversation.assigneeId === ctx.user.id && conv.conversation.unread > 0) await markConversationRead(tx, org, id);
    const [orders, settings, customers, campaigns, wa, ai, funnelRun, funnels, journey, manualFlows] = await Promise.all([
      p.has('orders.read') ? conversationOrders(tx, org, id, conv.conversation.customerId) : Promise.resolve([]),
      p.has('conversations.assign') ? conversationSettings(tx, org) : Promise.resolve(null),
      !conv.conversation.customerId && p.has('customers.read') ? listCustomers(tx, org, { q: conv.conversation.waId.slice(-8), limit: 5 }) : Promise.resolve(null),
      listCampaigns(tx, org),
      whatsappConnection(tx, org),
      aiStatus(tx, org),
      conversationFunnelRun(tx, org, id),
      p.has('conversations.reply') ? enabledFunnels(tx, org) : Promise.resolve([]),
      customerJourney(tx, org, { conversationId: id }),
      p.has('conversations.reply') && p.has('automations.read') ? listPublishedFlows(tx, org, { manualOnly: true }) : Promise.resolve([]),
    ]);
    return { ...conv, orders, settings, suggestions: customers?.rows ?? [], campaigns, wa, ai, funnelRun, funnels, journey, manualFlows };
  });
  if (!data) notFound();
  const c = data.conversation;
  const mine = c.assigneeId === ctx.user.id;
  const canAssign = p.has('conversations.assign');
  const zive = c.source === 'zivechatz' && c.status === 'closed'; // atendida na ZiveChatz: aqui é só leitura
  const canAct = (mine || canAssign) && !zive;
  const name = c.customerName ?? c.contactName ?? formatWa(c.waId);
  const lastIn = c.lastInboundAt ? new Date(c.lastInboundAt).getTime() : 0;
  const windowOpen = Date.now() - lastIn < 24 * 3600 * 1000;
  const canSend = data.wa.status === 'connected' && data.wa.phoneNumberId !== null && await waReady(org);
  const canReply = p.has('conversations.reply') && c.status !== 'closed' && (mine || canAssign);
  const aiOn = aiReady() && data.ai.status === 'connected';
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Atendimento" title={name}
        description={`${formatWa(c.waId)} · ${zive ? 'atendida na ZiveChatz' : CONVERSATION_STATUS[c.status] ?? c.status}${c.assigneeName ? ` · com ${c.assigneeName}` : ' · na fila'}`}>
        <StageBadge stage={c.stage} />
        <AutoRefresh seconds={15} />
        <a href={`https://wa.me/${c.waId}`} target="_blank" rel="noopener noreferrer" className="btn-secondary">Abrir no WhatsApp ↗</a>
        <Link href="/atendimentos" className="btn-secondary max-lg:hidden">← Atendimentos</Link>
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="card flex flex-col p-0 lg:col-span-2">
          <ol className="max-h-[65vh] flex-1 space-y-2 overflow-y-auto bg-forest-50/40 p-4">
            {data.messages.length === 0 && <li className="text-center text-sm text-forest-400">Sem mensagens.</li>}
            {data.messages.map((m) => m.direction === 'internal' ? (
              <li key={m.id} className={`mx-auto max-w-[85%] rounded-xl px-3 py-2 text-center text-xs ${m.kind === 'note' ? 'border border-amber-200 bg-amber-50 text-amber-900' : 'text-forest-400'}`}>
                {m.kind === 'note' && <b>Nota interna · {m.authorName ?? '—'}: </b>}{m.body}
                <span className="ml-2 text-[10px] opacity-70">{formatDateTime(m.at)}</span>
              </li>
            ) : (
              <li key={m.id} className={`flex ${m.direction === 'out' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-sm shadow-sm ${m.direction === 'out' ? 'rounded-br-md bg-lime-200 text-forest-900' : 'rounded-bl-md bg-white text-forest-800'}`}>
                  {m.kind !== 'text' && <p className="text-[11px] font-semibold uppercase tracking-wide text-forest-400">{m.direction === 'out' && m.kind === 'interactive' ? 'Pergunta com botões' : MESSAGE_KIND[m.kind] ?? m.kind}</p>}
                  {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                  <p className="mt-1 text-right text-[10px] text-forest-400">
                    {formatDateTime(m.at)}{m.direction === 'out' && m.authorName && <> · {m.authorName}</>}
                    {m.direction === 'out' && m.status && <> · <span className={m.status === 'failed' ? 'text-red-600' : ''}>{MESSAGE_STATUS[m.status] ?? m.status}</span></>}
                  </p>
                  {m.error && <p className="text-[11px] text-red-600">{m.error}</p>}
                </div>
              </li>
            ))}
          </ol>
          <div className="space-y-3 border-t border-forest-50 p-4">
            {zive ? <p className="rounded-xl bg-forest-50 px-3 py-2 text-xs text-forest-500">Conversa atendida na ZiveChatz. Aqui é só para acompanhar; a resposta continua sendo por lá.</p> : canReply && canSend ? (
              <ActionForm action={replyAction} submit="Enviar pelo WhatsApp" reset className="space-y-2">
                <input type="hidden" name="conversationId" value={c.id} />
                <label className="label">Responder ao cliente
                  <textarea name="body" required maxLength={4096} rows={3} className="input mt-1" placeholder={windowOpen ? 'Escreva a resposta…' : 'O cliente não escreve há mais de 24 h: o WhatsApp só aceita modelos aprovados.'} disabled={!windowOpen} />
                </label>
              </ActionForm>
            ) : (
              <p className="rounded-xl bg-forest-50 px-3 py-2 text-xs text-forest-500">
                {!canSend ? <>Para responder por aqui, conecte o WhatsApp da empresa (<Link href="/admin/integracoes/whatsapp" className="font-semibold text-brand-700 hover:underline">passo a passo</Link>). Enquanto isso, use &quot;Abrir no WhatsApp&quot;.</>
                  : !mine && c.assigneeId ? 'Este atendimento está com outra pessoa.' : 'Assuma o atendimento para responder.'}
              </p>
            )}
            {!zive && lastIn > 0 && <p className="text-xs text-forest-400">{windowOpen ? 'Última mensagem do cliente há menos de 24 h: pode responder com texto livre.' : 'A última mensagem do cliente tem mais de 24 h.'}</p>}
            {p.has('ai.use') && (
              aiOn ? (
                <div className="flex flex-wrap gap-2">
                  <ActionForm action={aiSummaryAction} submit="Resumir com IA" submitClass="btn-secondary text-xs"><input type="hidden" name="conversationId" value={c.id} /></ActionForm>
                  <ActionForm action={aiSuggestAction} submit="Sugerir resposta com IA" submitClass="btn-secondary text-xs"><input type="hidden" name="conversationId" value={c.id} /></ActionForm>
                </div>
              ) : <p className="text-xs text-forest-400">IA desligada. <Link href="/admin/ia" className="font-semibold text-brand-700 hover:underline">Como ativar</Link></p>
            )}
            {(p.has('conversations.reply') || canAssign) && c.status !== 'closed' && (mine || canAssign || !c.assigneeId) && (
              <ActionForm action={noteAction} submit="Registrar nota" submitClass="btn-secondary" reset className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="conversationId" value={c.id} />
                <label className="label min-w-0 flex-1">Nota interna (só a equipe vê)
                  <textarea name="body" required maxLength={4000} rows={2} className="input mt-1" placeholder="Ex.: cliente pediu retorno depois das 14h" />
                </label>
              </ActionForm>
            )}
          </div>
        </section>

        <aside className="space-y-4">
          <section className="card space-y-3">
            <h2 className="font-semibold text-forest-900">Responsável</h2>
            <p className="text-sm text-forest-600">{c.assigneeName ?? 'Ninguém — está na fila'}</p>
            {!zive && !c.assigneeId && p.has('conversations.reply') && (
              <ActionForm action={claimAction} submit="Assumir atendimento"><input type="hidden" name="conversationId" value={c.id} /></ActionForm>
            )}
            {canAssign && !zive && data.settings && (
              <ActionForm action={assignAction} submit="Transferir" submitClass="btn-secondary" className="space-y-2">
                <input type="hidden" name="conversationId" value={c.id} />
                <select name="userId" defaultValue={c.assigneeId ?? ''} className="input" aria-label="Novo responsável">
                  <option value="">Devolver para a fila</option>
                  {data.settings.agents.map((a) => <option key={a.userId} value={a.userId}>{a.name} ({a.openNow} abertos)</option>)}
                </select>
                <input name="note" maxLength={300} placeholder="Motivo (opcional)" className="input" aria-label="Motivo" />
              </ActionForm>
            )}
            {canAct && (
              <div className="flex flex-wrap gap-2 border-t border-forest-50 pt-3">
                {(['open', 'pending', 'closed'] as const).filter((s) => s !== c.status).map((s) => (
                  <ActionForm key={s} action={statusAction} submit={s === 'closed' ? 'Encerrar' : s === 'pending' ? 'Aguardar cliente' : 'Reabrir'}
                    submitClass={s === 'closed' ? 'btn' : 'btn-secondary'} inline>
                    <input type="hidden" name="conversationId" value={c.id} /><input type="hidden" name="status" value={s} />
                  </ActionForm>
                ))}
              </div>
            )}
          </section>

          {(data.funnelRun || (canAct && data.funnels.length > 0)) && (() => {
            const fr = data.funnelRun;
            const active = fr && ['running', 'waiting_reply', 'waiting_time'].includes(fr.status);
            const label: Record<string, string> = { running: 'enviando mensagens', waiting_reply: 'esperando a resposta do cliente', waiting_time: 'numa espera',
              handed_off: 'passou para a atendente', done: 'concluiu', stopped: 'parado', failed: 'falhou' };
            return (
              <section className="card space-y-3">
                <h2 className="font-semibold text-forest-900">Funil automático</h2>
                {fr && (
                  <p className="text-sm text-forest-600">
                    <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${active ? 'animate-pulse bg-leaf-500' : 'bg-forest-200'}`} />
                    <b className="text-forest-900">{fr.funnelName}</b>: {label[fr.status] ?? fr.status}
                    {fr.detail && !active && <span className="block text-xs text-forest-400">{fr.detail}</span>}
                  </p>
                )}
                {active && canAct && (
                  <ActionForm action={stopFunnelAction} submit="Parar funil e assumir" submitClass="btn-secondary"><input type="hidden" name="conversationId" value={c.id} /></ActionForm>
                )}
                {active && <p className="text-xs text-forest-400">Ao responder o cliente por aqui, o funil para sozinho.</p>}
                {!active && canAct && data.funnels.length > 0 && (
                  <ActionForm action={startFunnelAction} submit="Colocar no funil" submitClass="btn-secondary" inline className="flex gap-1.5">
                    <input type="hidden" name="conversationId" value={c.id} />
                    <select name="funnelId" className="input min-w-0 flex-1" aria-label="Funil" defaultValue="">
                      <option value="" disabled>Escolha o funil</option>{data.funnels.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
                  </ActionForm>
                )}
              </section>
            );
          })()}

          {canAct && data.manualFlows.length > 0 && (
            <section className="card space-y-3">
              <h2 className="font-semibold text-forest-900">Fluxo de automação</h2>
              <ActionForm action={startFlowAction} submit="Colocar no fluxo" submitClass="btn-secondary" inline className="flex gap-1.5">
                <input type="hidden" name="conversationId" value={c.id} />
                <select name="flowId" className="input min-w-0 flex-1" aria-label="Fluxo" defaultValue="">
                  <option value="" disabled>Escolha o fluxo</option>{data.manualFlows.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
              </ActionForm>
              <p className="text-xs text-forest-400">Só fluxos ativos com o gatilho “Início manual”. Ao responder o cliente por aqui, o fluxo para sozinho.</p>
            </section>
          )}

          <section className="card space-y-2">
            <h2 className="font-semibold text-forest-900">Origem</h2>
            {c.origin.campaignId ? (
              <p className="text-sm"><b className="text-forest-900">{c.origin.campaignName}</b> <span className="font-mono text-xs text-forest-400">#{c.origin.campaignCode}</span>
                <span className="block text-xs text-forest-400">{ATTRIBUTION[c.origin.attribution ?? ''] ?? 'Atribuída'}</span></p>
            ) : <p className="text-sm text-forest-400">Não identificada</p>}
            {c.origin.adSourceId && <p className="flex flex-wrap items-center gap-1.5 text-xs text-forest-400">Chegou pelo anúncio <OriginChip origin={data.journey?.origin ?? null} /></p>}
            {canAct && p.has('conversations.reply') && data.campaigns.length > 0 && (
              <ActionForm action={setConversationCampaignAction} submit="Salvar origem" submitClass="btn-secondary" inline className="flex gap-1.5">
                <input type="hidden" name="conversationId" value={c.id} />
                <select name="campaignId" defaultValue={c.origin.campaignId ?? ''} className="input min-w-0 flex-1" aria-label="Campanha de origem">
                  <option value="">Sem origem</option>{data.campaigns.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
              </ActionForm>
            )}
          </section>

          {data.journey && <JourneyTimeline journey={data.journey} linkOrders={p.has('orders.read')} />}

          <section className="card space-y-3">
            <h2 className="font-semibold text-forest-900">Cliente</h2>
            {c.customerId ? (
              <>
                <p className="text-sm"><Link href={`/clientes/${c.customerId}`} className="font-semibold text-forest-900 hover:text-leaf-600">{c.customerName ?? 'Cliente'}</Link></p>
                {p.has('orders.create') && c.status !== 'closed' && (
                  <Link href={`/pedidos/novo?cliente=${c.customerId}&conversa=${c.id}`} className="btn w-full justify-center">+ Criar pedido neste atendimento</Link>
                )}
              </>
            ) : (
              <>
                <p className="text-sm text-forest-500">Contato ainda não está no cadastro de clientes.</p>
                {data.suggestions.length > 0 && canAct && (
                  <ActionForm action={linkCustomerAction} submit="Vincular" submitClass="btn-secondary" className="flex flex-wrap gap-2">
                    <input type="hidden" name="conversationId" value={c.id} />
                    <select name="customerId" required className="input min-w-0 flex-1" aria-label="Cliente parecido">
                      {data.suggestions.map((s) => <option key={s.id} value={s.id}>{s.name}{s.phone ? ` · ${s.phone}` : ''}</option>)}
                    </select>
                  </ActionForm>
                )}
                {p.has('customers.manage') && canAct && (
                  <ActionForm action={createCustomerAction} submit="Cadastrar cliente" className="space-y-2">
                    <input type="hidden" name="conversationId" value={c.id} />
                    <input name="name" required minLength={2} maxLength={160} defaultValue={c.contactName ?? ''} placeholder="Nome" className="input" aria-label="Nome" />
                    <input name="phone" defaultValue={c.waId} className="input" aria-label="Telefone" />
                  </ActionForm>
                )}
              </>
            )}
          </section>

          {p.has('orders.read') && (
            <section className="card space-y-2">
              <h2 className="font-semibold text-forest-900">Pedidos</h2>
              {data.orders.length === 0 ? <p className="text-sm text-forest-400">Nenhum pedido deste cliente.</p> : (
                <ul className="space-y-2">{data.orders.map((o) => (
                  <li key={o.id} className={`rounded-xl border px-3 py-2 text-sm ${o.id === highlight ? 'border-leaf-400 bg-lime-50' : 'border-forest-50'}`}>
                    <Link href={`/pedidos/${o.id}`} className="font-semibold text-forest-900 hover:text-leaf-600">#{o.number}</Link>
                    <span className="ml-2 tabular-nums text-forest-600">{formatBRL(o.totalCents)}</span>
                    <span className="ml-2 text-xs text-forest-400">{formatDateTime(o.createdAt)}</span>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <StatusBadge axis="commercial" status={o.commercial} /><StatusBadge axis="logistics" status={o.logistics} /><StatusBadge axis="financial" status={o.financial} />
                    </div>
                  </li>))}
                </ul>
              )}
            </section>
          )}
          <p className="text-xs text-forest-400">Conversa iniciada em {formatDateTime(c.createdAt)}{c.closedAt && <> · encerrada em {formatDateTime(c.closedAt)}</>}.
            {c.status === 'closed' && !zive && <> Se o cliente escrever de novo, o atendimento reabre {data.settings?.keepPrevious === false ? 'na fila' : 'com o mesmo responsável'}.</>}</p>
          <Tone tone="muted">Canal: WhatsApp{c.source === 'zivechatz' && ' (ZiveChatz)'}</Tone>
        </aside>
      </div>
    </div>
  );
}
