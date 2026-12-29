import Link from 'next/link';
import { conversationSummary, listActiveMembers, listConversations, listIntegrations, ziveConversations } from '@nutra/domain';
import { CONVERSATION_STATUS, formatDateTime, formatWa } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { StageBadge } from '@/components/journey/attending';
import { EmptyState, PageHeader, Stat } from '@/components/ui/page-header';
import { Tone } from '@/components/ui/status-badge';
import { Pager } from '@/components/ui/pager';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { ActionForm } from '@/components/ui/action-form';
import { claimAction } from './actions';

export const metadata = { title: 'Atendimentos' };
const LIMIT = 50;
const BOXES = { mine: 'Meus', queue: 'Fila', open: 'Abertos', pending: 'Aguardando cliente', closed: 'Encerrados', all: 'Todos', waiting: 'Sem atendimento', attending: 'Em atendimento', zivechatz: 'ZiveChatz' } as const;
const ZIVE_BOX = new Set<string>(['waiting', 'attending', 'zivechatz']);
type SP = { caixa?: string; q?: string; atendente?: string; p?: string };

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePermission('conversations.read');
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.p) || 1);
  const org = ctx.org.organizationId;
  const seeAll = ctx.permissions.has('conversations.read_all');
  const canReply = ctx.permissions.has('conversations.reply');
  const assignee = seeAll && sp.atendente && /^[0-9a-f-]{36}$/i.test(sp.atendente) ? sp.atendente : undefined;
  const { data, box } = await asCurrentUser(async (tx) => {
    const zive = await ziveConversations(tx, org);
    // com as conversas vindo da ZiveChatz, a tela abre nelas
    const box = (Object.keys(BOXES) as (keyof typeof BOXES)[]).find((k) => k === sp.caixa) ?? (zive > 0 ? 'zivechatz' : 'mine');
    const [summary, list, members, integ] = await Promise.all([
      conversationSummary(tx, org),
      listConversations(tx, org, { box, q: sp.q || undefined, assignee, limit: LIMIT, offset: (page - 1) * LIMIT }),
      seeAll ? listActiveMembers(tx, org) : Promise.resolve([]),
      ctx.permissions.has('integrations.read') ? listIntegrations(tx, org) : Promise.resolve([]),
    ]);
    return { box, data: { zive, summary, list, members, wa: integ.find((i) => i.provider === 'whatsapp_cloud') } };
  });
  const s = data.summary;
  const connected = data.wa?.status === 'connected';
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Comercial" title="Atendimentos"
        description="Conversas do WhatsApp com fila, responsável e histórico. Cada atendimento pode virar pedido sem sair da conversa.">
        <AutoRefresh seconds={20} />
        {ctx.permissions.has('conversations.assign') && <Link href="/atendimentos/configuracoes" className="btn-secondary">Distribuição</Link>}
      </PageHeader>

      {ZIVE_BOX.has(box) && data.zive > 0 && (
        <p className="rounded-2xl bg-forest-50 px-4 py-3 text-sm text-forest-700"><b className="text-forest-900">Conversas atendidas na ZiveChatz.</b> Aqui é só para acompanhar: mensagem nova aparece em cerca de um minuto, e a resposta continua sendo por lá.</p>
      )}
      {!connected && data.zive === 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>WhatsApp ainda não conectado.</b> Para as mensagens entrarem aqui e a equipe responder pelo Nutra, siga o passo a passo em{' '}
          <Link href="/admin/integracoes/whatsapp" className="font-semibold underline">Integrações</Link> (cerca de 15 minutos, uma vez só).
          Até lá, responda pelo próprio WhatsApp com o botão &quot;Abrir no WhatsApp&quot; de cada conversa.
          {ctx.org.isDemo && ' As conversas desta organização são fictícias.'}
        </div>
      )}

      {!ZIVE_BOX.has(box) && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Na fila (sem responsável)" value={s.queue} tone={s.queue > 0 ? 'warn' : 'default'} sub="esperando alguém assumir" />
        <Stat label="Meus em andamento" value={s.mine} sub={`${s.mineUnread} com mensagem nova`} />
        <Stat label="Esperando resposta" value={s.waitingReply} tone={s.waitingReply > 0 ? 'warn' : 'default'} sub={`${s.open} abertos · ${s.pending} aguardando cliente`} />
        <Stat label="Encerrados hoje" value={s.closedToday} />
      </div>}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <nav className="flex flex-wrap gap-1 rounded-xl bg-forest-50 p-1">{(Object.keys(BOXES) as (keyof typeof BOXES)[]).filter((k) => !ZIVE_BOX.has(k) || data.zive > 0).sort((a, b) => Number(ZIVE_BOX.has(b)) - Number(ZIVE_BOX.has(a))).map((k) => (
          <Link key={k} href={`?caixa=${k}`} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${box === k ? 'bg-white text-forest-900 shadow' : 'text-forest-400'}`}>
            {BOXES[k]}{k === 'queue' && s.queue > 0 && <span className="ml-1.5 rounded-full bg-amber-600 px-1.5 text-[11px] text-white">{s.queue}</span>}
          </Link>))}
        </nav>
        <form className="flex flex-wrap gap-2 max-sm:w-full">
          <input type="hidden" name="caixa" value={box} />
          {seeAll && (
            <select name="atendente" defaultValue={assignee ?? ''} className="input sm:w-44" aria-label="Atendente">
              <option value="">Todos os atendentes</option>{data.members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
            </select>
          )}
          <input name="q" defaultValue={sp.q} placeholder="Nome ou telefone" className="input min-w-0 max-sm:flex-1 sm:w-48" aria-label="Buscar" />
          <button className="btn-secondary">Buscar</button>
        </form>
      </div>

      {data.list.rows.length === 0 ? (
        <EmptyState title={box === 'queue' ? 'Fila vazia' : box === 'mine' ? 'Nenhum atendimento com você' : box === 'attending' ? 'Ninguém em atendimento agora' : box === 'waiting' ? 'Todos foram atendidos' : 'Nenhum atendimento aqui'}
          text={box === 'attending' ? 'Aparece aqui quem terminou o funil da ZiveChatz e a atendente respondeu, nas últimas 24 horas.' : box === 'waiting' ? 'Aparece aqui quem terminou o funil da ZiveChatz nas últimas 24 horas e ninguém atendeu.' : connected ? 'Novas conversas aparecem aqui assim que o cliente escrever.' : 'As conversas aparecem aqui quando o WhatsApp for conectado.'} />
      ) : (
        <>
          <ul className="divide-y divide-forest-50 overflow-hidden rounded-2xl border border-forest-100 bg-white">{data.list.rows.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-4 py-3 hover:bg-forest-50/40">
              <span className="on-lime grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-lime-200 to-lime-400 text-sm font-bold text-forest-800">
                {(c.customerName ?? c.contactName ?? '?').trim().charAt(0).toUpperCase()}
              </span>
              <Link href={`/atendimentos/${c.id}`} className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 font-semibold text-forest-900">
                  {c.customerName ?? c.contactName ?? formatWa(c.waId)}
                  <StageBadge stage={c.stage} />
                  {!c.customerId && <span className="text-[11px] font-normal text-forest-400">não cadastrado</span>}
                  {c.unread > 0 && c.status !== 'closed' && <span className="rounded-full bg-leaf-500 px-2 text-[11px] text-white">{c.unread}</span>}
                </p>
                <p className="truncate text-sm text-forest-500">{c.preview ?? '—'}</p>
              </Link>
              <div className="flex shrink-0 flex-col items-end gap-1 text-right">
                <span className="text-xs text-forest-400 max-sm:max-w-[74px]">{formatDateTime(c.lastMessageAt)}</span>
                <span className={`flex flex-wrap items-center justify-end gap-x-2 gap-y-1 ${c.source === 'zivechatz' && c.status === 'closed' ? 'max-sm:hidden' : 'max-sm:max-w-[120px]'}`}>
                  {c.source === 'zivechatz' && c.status === 'closed' ? <Tone tone="muted">ZiveChatz</Tone> : <Tone tone={c.status === 'closed' ? 'muted' : c.status === 'pending' ? 'info' : c.assigneeId ? 'ok' : 'warn'}>
                    {c.status !== 'closed' && !c.assigneeId ? 'Na fila' : CONVERSATION_STATUS[c.status] ?? c.status}
                  </Tone>}
                  {c.assigneeName && <span className="text-xs text-forest-500">{c.assigneeName}</span>}
                </span>
                {canReply && !c.assigneeId && c.status !== 'closed' && (
                  <ActionForm action={claimAction} submit="Assumir" submitClass="text-xs font-semibold text-leaf-600 hover:text-leaf-700" inline>
                    <input type="hidden" name="conversationId" value={c.id} />
                  </ActionForm>
                )}
              </div>
            </li>))}
          </ul>
          <Pager page={page} total={data.list.total} limit={LIMIT} params={{ caixa: box, q: sp.q, atendente: assignee }} />
        </>
      )}
    </div>
  );
}
