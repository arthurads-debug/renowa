import Link from 'next/link';
import { originLabel, type JourneyLive, type JourneyOrigin, type LiveEvent } from '@nutra/domain';
import { formatBRL } from '@nutra/shared';
import { Stat } from '@/components/ui/page-header';

/** "agora", "há 5 min", "há 2 h". */
export function ago(at: string, now: string): string {
  const s = Math.max(0, Math.round((new Date(now).getTime() - new Date(at).getTime()) / 1000));
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  return `há ${Math.floor(s / 3600)} h`;
}

/** Selo com o criativo de origem; sem origem, diz isso claramente. */
export function OriginChip({ origin, empty = 'sem anúncio de origem' }: { origin: JourneyOrigin | null; empty?: string }) {
  const label = originLabel(origin);
  if (!label) return <span className="rounded-full bg-forest-50 px-2 py-0.5 text-[11px] font-medium text-forest-400">{empty}</span>;
  const sub = [origin?.adset, origin?.platformCampaign ?? origin?.campaign].filter(Boolean).join(' · ');
  return (
    <span className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-lime-200 px-2 py-0.5 text-[11px] font-semibold text-forest-900" title={sub || undefined}>
      <span aria-hidden>◆</span><span className="truncate">{label}</span>
    </span>
  );
}

const DOT: Record<LiveEvent['kind'], string> = {
  contact: 'bg-leaf-500', funnel: 'bg-lime-400', answer: 'bg-lime-400', handoff: 'bg-forest-700', attendant: 'bg-forest-700', sale: 'bg-leaf-600', meta: 'bg-forest-300',
};

function sentence(e: LiveEvent): React.ReactNode {
  const who = e.who ?? 'Um contato';
  switch (e.kind) {
    case 'contact': return <><b>{who}</b> chamou no WhatsApp</>;
    case 'funnel': return <><b>{who}</b> entrou no funil “{e.text}”</>;
    case 'answer': return <><b>{who}</b> respondeu {e.text?.startsWith('Outra resposta') ? `“${e.text.replace(/^Outra resposta: /, '')}”` : <>“{e.text}”</>}</>;
    case 'handoff': return <><b>{who}</b> passou para {e.text ? <b>{e.text}</b> : 'a atendente'}</>;
    case 'attendant': return <><b>{e.text || 'Atendente'}</b> começou a atender {who}</>;
    case 'sale': {
      const [seller, num] = (e.text ?? '').split('|');
      return <>Venda <b>#{num}</b> de <b>{formatBRL(e.cents ?? 0)}</b>{e.who ? <> para {e.who}</> : null}{seller ? <> · fechada por {seller}</> : null}</>;
    }
    case 'meta': return <>Venda <b>#{e.text}</b> enviada para a Meta otimizar a campanha</>;
  }
}

export function JourneyLivePanel({ data, canConversations, canOrders }: { data: JourneyLive; canConversations: boolean; canOrders: boolean }) {
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
  const top = Math.max(1, ...data.creatives.map((c) => Math.max(c.cents, c.contacts)));
  return (
    <section className="space-y-4" aria-labelledby="jornada-ao-vivo">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="jornada-ao-vivo" className="text-lg font-bold text-forest-900">Jornada ao vivo</h2>
          <p className="text-sm text-forest-500">Do clique no anúncio até a venda: quem chegou, onde está e de qual criativo veio.</p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="No funil agora" value={data.inFunnel} sub="recebendo as mensagens automáticas" />
        <Stat label="Esperando a atendente" value={data.waitingAttendant} tone={data.waitingAttendant > 0 ? 'warn' : 'default'}
          sub={data.waitingOldest ? `o mais antigo ${ago(data.waitingOldest, data.generatedAt)}` : 'ninguém esperando'} />
        <Stat label="Contatos de anúncio hoje" value={`${data.contactsTodayAd} de ${data.contactsToday}`}
          sub={data.contactsToday ? `${pct(data.contactsTodayAd, data.contactsToday)}% com criativo identificado` : 'nenhum contato hoje'} />
        <Stat label="Vendido de anúncio hoje" value={formatBRL(data.salesTodayAdCents)}
          sub={`${data.salesTodayAd} de ${data.salesToday} vendas · ${pct(data.salesTodayAdCents, data.salesTodayCents)}% do faturado`} />
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_1.25fr]">
        <section className="card">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h3 className="font-bold text-forest-900">Criativos hoje</h3>
            <Link href="/trafego" className="text-xs font-semibold text-leaf-700 hover:text-forest-900">Lucro por criativo →</Link>
          </div>
          {data.creatives.length === 0 ? (
            <p className="text-sm text-forest-400">Nenhum contato ou venda de anúncio hoje. Assim que alguém chamar por um anúncio, ele aparece aqui.</p>
          ) : (
            <ol className="space-y-3">
              {data.creatives.map((c, i) => (
                <li key={i}>
                  <div className="flex items-start justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-forest-900">{originLabel(c.origin)}</p>
                      <p className="truncate text-xs text-forest-400">{[c.origin?.adset, c.origin?.platformCampaign ?? c.origin?.campaign].filter((x) => x && x !== originLabel(c.origin)).join(' · ')
                        || (c.origin?.adId ? 'anúncio ainda sem nome importado da Meta' : 'campanha do Nutra (código ou escolhida no atendimento)')}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-semibold tabular-nums text-forest-900">{formatBRL(c.cents)}</p>
                      <p className="text-xs tabular-nums text-forest-400">{c.contacts} contato{c.contacts === 1 ? '' : 's'} · {c.orders} venda{c.orders === 1 ? '' : 's'}</p>
                    </div>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-forest-50">
                    <div className="h-full rounded-full bg-leaf-500" style={{ width: `${Math.max(4, (Math.max(c.cents, c.contacts) / top) * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
        <section className="card">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h3 className="font-bold text-forest-900">Acontecendo agora</h3>
            <span className="text-xs text-forest-400">últimas 24 h</span>
          </div>
          {data.feed.length === 0 ? (
            <p className="text-sm text-forest-400">Nada nas últimas 24 horas. Cada contato, resposta do funil, atendimento e venda aparece aqui na hora.</p>
          ) : (
            <ol className="relative space-y-3 before:absolute before:inset-y-1 before:left-[5px] before:w-px before:bg-forest-100">
              {data.feed.map((e, i) => {
                const href = e.orderId && canOrders ? `/pedidos/${e.orderId}` : e.conversationId && canConversations ? `/atendimentos/${e.conversationId}` : null;
                const body = (
                  <>
                    <span className={`absolute left-0 top-1.5 h-[11px] w-[11px] rounded-full ring-2 ring-white ${DOT[e.kind]}`} aria-hidden />
                    <p className="text-sm text-forest-800">{sentence(e)}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-forest-400">
                      <span>{ago(e.at, data.generatedAt)}</span>
                      {(e.kind === 'contact' || e.kind === 'sale') && <OriginChip origin={e.origin} />}
                    </p>
                  </>
                );
                return (
                  <li key={i} className="relative pl-6">
                    {href ? <Link href={href} className="block rounded-lg hover:bg-forest-50/60">{body}</Link> : body}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>
    </section>
  );
}
