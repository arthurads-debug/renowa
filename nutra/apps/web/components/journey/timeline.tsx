import Link from 'next/link';
import type { CustomerJourney, JourneyEvent } from '@nutra/domain';
import { formatBRL, formatDateTime } from '@nutra/shared';
import { OriginChip } from './live';

function line(e: JourneyEvent): { title: React.ReactNode; tone: 'ad' | 'bot' | 'team' | 'money' | 'muted' | 'bad' } {
  const [num, extra] = (e.text ?? '').split('|');
  switch (e.kind) {
    case 'contact': return { title: e.text, tone: 'ad' };
    case 'funnel': return { title: <>Entrou no funil “{e.text}”</>, tone: 'bot' };
    case 'answer': return { title: <>Respondeu “{e.text?.replace(/^Outra resposta: /, '')}”</>, tone: 'bot' };
    case 'no_answer': return { title: e.text ?? 'Não respondeu', tone: 'muted' };
    case 'handoff': return { title: <>Funil concluído: passou para a atendente{e.text ? <> · {e.text}</> : null}</>, tone: 'team' };
    case 'end': return { title: 'Funil terminou', tone: 'muted' };
    case 'stop': case 'funnel_stopped': return { title: e.text ? <>Funil parado · {e.text}</> : 'Funil parado', tone: 'muted' };
    case 'funnel_failed': return { title: <>Funil não conseguiu enviar{e.text ? <> · {e.text}</> : null}</>, tone: 'bad' };
    case 'attendant': return { title: <>{e.text || 'Atendente'} respondeu pela primeira vez</>, tone: 'team' };
    case 'order_created': return { title: <>Pedido #{num} criado · {formatBRL(e.cents ?? 0)}</>, tone: 'muted' };
    case 'sale': return { title: <>Venda confirmada · #{num} · {formatBRL(e.cents ?? 0)}{extra ? <> por {extra}</> : null}</>, tone: 'money' };
    case 'meta_sent': return { title: <>Compra #{num} enviada para a Meta</>, tone: 'ad' };
    case 'meta_pending': case 'meta_waiting': return { title: <>Compra #{num} aguardando envio para a Meta{extra ? <> · {extra}</> : null}</>, tone: 'muted' };
    case 'meta_failed': return { title: <>Envio da compra #{num} para a Meta falhou{extra ? <> · {extra}</> : null}</>, tone: 'bad' };
    case 'meta_skipped': return { title: <>Compra #{num} não enviada para a Meta{extra ? <> · {extra}</> : null}</>, tone: 'muted' };
    case 'delivered': return { title: <>Pedido #{num} entregue</>, tone: 'money' };
    case 'received': return { title: <>Pagamento do #{num} recebido · {formatBRL(e.cents ?? 0)}</>, tone: 'money' };
    case 'canceled': return { title: <>Pedido #{num} cancelado</>, tone: 'bad' };
  }
}

const DOT = { ad: 'bg-lime-400', bot: 'bg-lime-300', team: 'bg-forest-700', money: 'bg-leaf-600', muted: 'bg-forest-200', bad: 'bg-red-500' } as const;

/** Linha do tempo do cliente: origem no anúncio, funil, atendente, venda e envio à Meta. */
export function JourneyTimeline({ journey, linkOrders = false }: { journey: CustomerJourney; linkOrders?: boolean }) {
  const o = journey.origin;
  return (
    <section className="card space-y-3">
      <h2 className="font-semibold text-forest-900">Jornada do cliente</h2>
      <div className="space-y-1 rounded-xl bg-forest-50/70 p-3 text-sm">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-forest-400">Origem</p>
        <OriginChip origin={o} empty="sem anúncio identificado" />
        {o && (o.adset || o.platformCampaign || o.campaign) && (
          <p className="text-xs text-forest-500">{[o.adset && `Conjunto: ${o.adset}`, (o.platformCampaign ?? o.campaign) && `Campanha: ${o.platformCampaign ?? o.campaign}`].filter(Boolean).join(' · ')}</p>
        )}
        {o?.adId && !o.adName && <p className="text-xs text-forest-400">O nome do anúncio aparece depois da próxima importação da conta de anúncios.</p>}
        {o?.adId && <p className="text-xs text-forest-400">{journey.ctwa ? 'Rastreado: a venda volta para a Meta com o identificador do clique.' : 'Anúncio identificado, mas sem o identificador do clique (comum em Status): a Meta não recebe esta venda.'}</p>}
      </div>
      {journey.events.length === 0 ? <p className="text-sm text-forest-400">Ainda sem etapas registradas.</p> : (
        <ol className="relative space-y-3 before:absolute before:inset-y-1 before:left-[5px] before:w-px before:bg-forest-100">
          {journey.events.map((e, i) => {
            const l = line(e);
            return (
              <li key={i} className="relative pl-6 text-sm">
                <span className={`absolute left-0 top-1.5 h-[11px] w-[11px] rounded-full ring-2 ring-white ${DOT[l.tone]}`} aria-hidden />
                <p className={l.tone === 'bad' ? 'text-red-700' : 'text-forest-800'}>
                  {linkOrders && e.orderId ? <Link href={`/pedidos/${e.orderId}`} className="hover:text-leaf-700 hover:underline">{l.title}</Link> : l.title}
                </p>
                <p className="text-xs text-forest-400">{formatDateTime(e.at)}</p>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
