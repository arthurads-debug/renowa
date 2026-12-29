import Link from 'next/link';
import type { CollectRow, ToCollect } from '@nutra/domain';
import { LOGISTICS_STATUS, PAYMENT_METHOD, formatBRL } from '@nutra/shared';
import { Icon } from '@/components/ui/icons';
import { span } from '@/lib/span';

const SHOWN = 10;
const ago = (at: Date, now: string) => { const s = (Date.parse(now) - at.getTime()) / 1000; return s < 60 ? 'agora' : `há ${s < 86_400 && s >= 3600 ? `${Math.floor(s / 3600)} h` : s >= 86_400 && s < 172_800 ? '1 dia' : span(s)}`; };
const DAY = 86_400_000;
const when = (d: Date) => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Belem' }).format(d);
const isoDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(d);
/** Em dias do calendário: chegou ontem à noite é "ontem", não "há 14 h". */
function arrived(d: Date, now: string): React.ReactNode {
  const n = Math.round((Date.parse(isoDay(new Date(now))) - Date.parse(isoDay(d))) / DAY);
  return n <= 0 ? 'chegou hoje' : n === 1 ? 'chegou ontem' : <>chegou há {n} dias<span className="max-sm:hidden">, em {when(d)}</span></>;
}
/** O que a conversa mostra depois da chegada. */
function contact(r: CollectRow, now: string): { text: string; tone: string } | null {
  if (!r.conversationId) return null;
  const out = r.lastOutAt?.getTime() ?? 0, inn = r.lastInAt?.getTime() ?? 0;
  if (inn > out) return { text: `Cliente escreveu ${ago(r.lastInAt!, now)}`, tone: 'bg-[#FFCB78] text-[#3A2400]' };
  if (!out) return { text: 'Sem mensagem desde a chegada', tone: 'bg-[#FF8A66] text-[#2B0A02]' };
  return { text: `Última mensagem ${ago(r.lastOutAt!, now)}`, tone: Date.parse(now) - out > DAY ? 'bg-[#FFCB78] text-[#3A2400]' : 'bg-white/[.13] text-white' };
}
const wa = (phone: string) => { const d = phone.replace(/\D/g, ''); return d.length === 10 || d.length === 11 ? `55${d}` : d; };

/** Prioridade da atendente: o pedido chegou na casa do cliente, agora é cobrar. Quem recebeu primeiro vem primeiro. */
export function CollectPanel({ data, now, seller, phones }: { data: ToCollect; now: string; /** nome, quando o gestor vê o painel de outra pessoa */ seller: string | null; phones: boolean }) {
  const n = data.rows.length; const next = data.next[0];
  const soon = next && <>Próximo a chegar: <Link href={`/pedidos/${next.id}`} className="font-semibold underline-offset-2 hover:underline">#{next.number}{next.customerName ? `, ${next.customerName.split(' ')[0]}` : ''}</Link> ({(LOGISTICS_STATUS[next.logistics as keyof typeof LOGISTICS_STATUS] ?? next.logistics).toLowerCase()}){data.nextTotal > 1 && ` e mais ${data.nextTotal - 1} a caminho`}.</>;
  if (n === 0) return (
    <section id="cobrar" className="card flex items-center gap-3.5" aria-label="Para cobrar">
      <span className="fn-tile is-leaf"><Icon name="check" className="h-5 w-5" /></span>
      <div><h2 className="fn-h">Nenhum pedido para cobrar</h2><p className="text-[13px] text-forest-500">{soon ?? 'Quando um pedido chegar na casa do cliente, ele aparece aqui.'}</p></div>
    </section>
  );
  return (
    <section id="cobrar" className="m-hero fn-hero scroll-mt-6" aria-labelledby="cobrar-titulo">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div><h2 id="cobrar-titulo" className="text-[23px] font-bold leading-tight tracking-tight lg:text-[28px]">{seller ? `Cobranças de ${seller}` : 'Cobre primeiro'}</h2>
          <p className="m-sub mt-0.5">O pedido já chegou e falta receber. Quem recebeu primeiro está no topo.</p></div>
        <p className="sm:text-right"><b className="block whitespace-nowrap text-[30px] font-bold leading-none tracking-[-.03em] tabular-nums lg:text-[38px]">{formatBRL(data.totalCents)}</b><span className="m-sub">em {n} {n === 1 ? 'pedido' : 'pedidos'}</span></p>
      </div>
      <Rows rows={data.rows.slice(0, SHOWN)} from={1} now={now} phones={phones} />
      {n > SHOWN && <details><summary className="cursor-pointer !py-3 text-sm font-semibold text-[#CFF5A8]">Ver mais {n - SHOWN}</summary><Rows rows={data.rows.slice(SHOWN)} from={SHOWN + 1} now={now} phones={phones} /></details>}
      {soon && <p className="m-sub mt-3 !text-[13px]">{soon}</p>}
    </section>
  );
}

function Rows({ rows, from, now, phones }: { rows: CollectRow[]; from: number; now: string; phones: boolean }) {
  return (
    <ol start={from} className="mt-4 divide-y divide-white/10 rounded-[20px] border border-white/10 bg-white/[.05]">{rows.map((r, i) => {
      const c = contact(r, now); const top = from + i === 1;
      return (
        <li key={r.id} className="grid gap-x-4 gap-y-3 p-3.5 sm:grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_auto_auto] lg:items-center lg:px-5">
          <div className="flex min-w-0 items-start gap-3">
            <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-[13px] text-[15px] font-bold tabular-nums ${top ? 'bg-[#B8EC84] text-[#132B24]' : 'bg-white/[.12] text-white'}`} aria-hidden>{from + i}</span>
            <div className="min-w-0 flex-1">
              <Link href={`/pedidos/${r.id}`} className="block truncate text-base font-semibold leading-snug hover:underline">{r.customerName ?? 'Cliente'}</Link>
              <p className="m-sub !text-[13px]">#{r.number} · {r.deliveredAt ? arrived(r.deliveredAt, now) : 'entregue'}</p>
              {c && <span className={`mt-1.5 inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold leading-none ${c.tone}`}>{c.text}</span>}
            </div>
            <Amount r={r} className="text-right sm:hidden" />
          </div>
          <Amount r={r} className="text-right max-sm:hidden" />
          <div className="flex gap-2 sm:col-span-2 lg:col-span-1 lg:justify-end">
            {r.conversationId && <Link href={`/atendimentos/${r.conversationId}`} className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-white/[.13] px-4 text-sm font-semibold transition hover:bg-white/20 sm:flex-none">Ver conversa</Link>}
            {phones && r.phone && <a href={`https://wa.me/${wa(r.phone)}`} target="_blank" rel="noopener noreferrer" className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[#B8EC84] px-4 text-sm font-semibold text-[#132B24] transition hover:bg-[#CFF5A8] sm:flex-none">Cobrar<span className="max-sm:sr-only"> no WhatsApp</span></a>}
          </div>
        </li>);
    })}</ol>
  );
}
function Amount({ r, className }: { r: CollectRow; className: string }) {
  return <p className={className}><b className="block whitespace-nowrap text-[18px] tabular-nums tracking-tight">{formatBRL(r.balanceCents)}</b>
    <span className="m-sub block whitespace-nowrap !text-xs">{r.receivedCents > 0 ? `já pagou ${formatBRL(r.receivedCents)}` : r.paymentMethod ? PAYMENT_METHOD[r.paymentMethod] ?? '' : 'forma a combinar'}</span></p>;
}
