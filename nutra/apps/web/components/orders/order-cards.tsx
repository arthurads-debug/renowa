import Link from 'next/link';
import type { OrderRow } from '@nutra/domain';
import { COMMERCIAL_STATUS, FINANCIAL_STATUS, formatBRL, LOGISTICS_STATUS, statusTone } from '@nutra/shared';
import { Icon } from '@/components/ui/icons';

const TZ = 'America/Belem';
const day = (d: string | Date) => new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', timeZone: TZ }).format(new Date(d));
const hour = (d: string | Date) => new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(new Date(d));

/** Lista de pedidos no celular, por dia. Traz tudo o que a tabela do computador mostra. */
export function OrderCards({ rows }: { rows: OrderRow[] }) {
  const days: { day: string; rows: OrderRow[] }[] = [];
  for (const o of rows) { const d = day(o.createdAt); if (days.at(-1)?.day !== d) days.push({ day: d, rows: [] }); days.at(-1)!.rows.push(o); }
  return (
    <div className="space-y-3 lg:hidden">{days.map((g) => (
      <section key={g.day}>
        <h2 className="mb-1.5 px-1 text-[13px] text-forest-500">{g.day}</h2>
        <ul className="card divide-y divide-forest-100 !py-1">{g.rows.map((o) => {
          const sale = o.commercial === 'confirmed';
          const tone = sale ? statusTone('logistics', o.logistics) : statusTone('commercial', o.commercial);
          const done = o.logistics === 'delivered' && sale;
          return (
            <li key={o.id}><Link href={`/pedidos/${o.id}`} className="flex items-center gap-3 py-3">
              <span className={`m-ic ${tone === 'bad' ? '!bg-red-50 !text-red-600' : done ? 'is-lime' : sale ? 'is-on' : ''}`}><Icon name={tone === 'bad' ? 'alert' : done ? 'check' : sale ? 'logistica' : 'bag'} className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1">
                <b className="block truncate text-sm text-forest-900">#{o.number} · {o.customerName ?? 'Cliente oculto'}</b>
                <span className="block text-xs text-forest-500">{hour(o.createdAt)} · {sale ? LOGISTICS_STATUS[o.logistics as keyof typeof LOGISTICS_STATUS] ?? o.logistics : COMMERCIAL_STATUS[o.commercial as keyof typeof COMMERCIAL_STATUS] ?? o.commercial}{o.kit && ` · ${o.kit}`}</span>
                {(o.sellerName || o.trackingCode || o.externalSource === '123log') && <span className="block truncate text-[11px] text-forest-400">{[o.sellerName, o.trackingCode ?? (o.externalSource === '123log' ? `123log ${o.externalCode}` : null)].filter(Boolean).join(' · ')}</span>}
              </span>
              <span className="shrink-0 text-right"><b className="block whitespace-nowrap text-sm tabular-nums text-forest-900">{formatBRL(o.totalCents)}</b>
                {sale && <span className={`block text-xs ${statusTone('financial', o.financial) === 'ok' ? 'font-semibold text-leaf-600' : statusTone('financial', o.financial) === 'bad' ? 'text-red-600' : 'text-forest-500'}`}>{FINANCIAL_STATUS[o.financial as keyof typeof FINANCIAL_STATUS] ?? o.financial}</span>}
                {o.cardFeeCents > 0 && <span className="block whitespace-nowrap text-[11px] text-forest-400">+ {formatBRL(o.cardFeeCents)} de taxa</span>}</span>
            </Link></li>);
        })}</ul>
      </section>))}
    </div>
  );
}
