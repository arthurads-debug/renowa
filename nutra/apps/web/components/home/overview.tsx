import Link from 'next/link';
import type { DashboardSummary } from '@nutra/domain';
import { LOGISTICS_STATUS, formatBRL, type OrderStage, type SalesFunnel } from '@nutra/shared';
import { CountUp } from '@/components/ui/count-up';
import { Icon } from '@/components/ui/icons';
import { NewSale } from './new-sale';

const int = (v: number) => v.toLocaleString('pt-BR');
const n = (v: number, one: string, many: string) => `${int(v)} ${v === 1 ? one : many}`;
/** Uma casa só quando faz falta: 0,4% em vez de 0%. */
const pct = (a: number, b: number) => { const v = b > 0 ? (a / b) * 100 : 0; return `${v.toLocaleString('pt-BR', { maximumFractionDigits: v > 0 && v < 1 ? 1 : 0 })}%`; };

export interface BarPoint { key: string; label: string; cents: number; orders: number }
/** Vendas em barras, com a melhor (ou o dia escolhido) acesa. */
function SalesBars({ rows, on, caption }: { rows: BarPoint[]; on: string | null; caption: string }) {
  const max = Math.max(1, ...rows.map((r) => r.cents));
  return (
    <>
      <div className="mt-5 flex h-[120px] items-end gap-[3px] sm:gap-1.5 lg:mt-6 lg:h-[168px] lg:gap-2" role="img" aria-label={`Vendas ${caption}`}>
        {rows.map((r, i) => (
          <span key={r.key} className="group flex h-full min-w-0 flex-1 items-end" title={`${r.label}: ${formatBRL(r.cents)} · ${n(r.orders, 'pedido', 'pedidos')}`}>
            <i className={`td-grow w-full rounded-b-[3px] rounded-t-md transition lg:rounded-t-lg ${r.key === on ? 'bg-[linear-gradient(180deg,#EEFBDD,#9EDC5E)]' : r.cents > 0 ? 'bg-[linear-gradient(180deg,rgba(158,220,94,.62),rgba(158,220,94,.24))] group-hover:bg-[#9EDC5E]' : 'bg-white/10'}`}
              style={{ height: `${r.cents > 0 ? Math.max(6, (r.cents / max) * 100) : 2.5}%`, '--d': `${Math.min(i, 30) * 22}ms` } as React.CSSProperties} /></span>))}
      </div>
      <p className="m-sub mt-2 flex justify-between gap-3 !text-[12.5px]"><span>{rows[0]?.label}</span><span className="text-center">{caption}</span><span>{rows.at(-1)?.label}</span></p>
    </>
  );
}

const MONEY: { key: OrderStage; label: string; tone: string; href: string }[] = [
  { key: 'paid', label: 'Já pago', tone: 'leaf', href: '/financeiro/pagamentos' }, { key: 'collect', label: 'Para cobrar', tone: 'lime', href: '/financeiro/receber?bucket=delivered' },
  { key: 'transit', label: 'A caminho', tone: 'sky', href: '/rastreamento' }, { key: 'waiting', label: 'Esperando envio', tone: 'amber', href: '/rastreamento?status=awaiting_shipment' },
  { key: 'unpaid', label: 'Não pago', tone: 'wine', href: '/financeiro/frustrados' }, { key: 'back', label: 'Voltou ou se perdeu', tone: 'coral', href: '/devolucoes' },
];
/** Cada real vendido no período, pela situação do pedido hoje. */
function Money({ f, open }: { f: SalesFunnel; open: (href: string) => boolean }) {
  const rows = MONEY.filter((m) => f.stages[m.key].n > 0);
  return (
    <section className="card !p-[18px] lg:!p-[22px]" aria-labelledby="dinheiro">
      <h2 id="dinheiro" className="fn-h">Onde está o dinheiro destas vendas</h2>
      {rows.length === 0 ? <p className="mt-3 text-sm text-forest-500">Nenhum pedido confirmado neste período.</p> : <>
        <div className="mt-4 flex h-[46px] gap-[3px] overflow-hidden rounded-2xl lg:h-[58px]" aria-hidden>{rows.map((m) => <i key={m.key} className={`fn-part is-${m.tone}`} style={{ flexGrow: Math.max(1, f.stages[m.key].cents) }} />)}</div>
        <ul className={`mt-2 grid gap-x-8 ${rows.length > 1 ? 'sm:grid-cols-2' : ''}`}>{rows.map((m, i) => {
          const s = f.stages[m.key];
          const body = <><i className={`fn-key is-${m.tone}`} aria-hidden /><span className="min-w-0 flex-1"><span className="block text-sm font-semibold leading-snug text-forest-900">{m.label}</span><span className="block text-[12.5px] text-forest-500">{n(s.n, 'pedido', 'pedidos')} · {pct(s.cents, f.soldCents)}</span></span><b className="whitespace-nowrap text-[17px] tabular-nums tracking-tight text-forest-900">{formatBRL(s.cents)}</b></>;
          return <li key={m.key} className={i === 0 ? '' : `border-t border-forest-100 ${i === 1 ? 'sm:border-t-0' : ''}`}>{open(m.href) ? <Link href={m.href} className="flex min-h-[58px] items-center gap-3 py-2 transition hover:opacity-75">{body}</Link> : <div className="flex min-h-[58px] items-center gap-3 py-2">{body}</div>}</li>;
        })}</ul></>}
    </section>
  );
}

const STATUS_TONE: Record<string, string> = { delivered: 'leaf', posted: 'sky', in_transit: 'sky', out_for_delivery: 'sky', awaiting_pickup: 'amber', awaiting_shipment: 'amber', incident: 'coral', returning: 'coral', returned: 'wine', stolen: 'wine' };
const STATUS_ORDER = Object.keys(STATUS_TONE);
function Deliveries({ by }: { by: Record<string, number> }) {
  const rows = Object.entries(by).filter(([, v]) => v > 0).sort((a, b) => STATUS_ORDER.indexOf(a[0]) - STATUS_ORDER.indexOf(b[0]));
  const total = rows.reduce((a, [, v]) => a + v, 0);
  return (
    <section className="card !p-[18px] lg:!p-[22px]" aria-labelledby="entregas">
      <div className="flex items-start justify-between gap-3"><h2 id="entregas" className="fn-h">Entregas</h2><span className="fn-tile is-sky !h-9 !w-9 !rounded-xl"><Icon name="logistica" className="h-[19px] w-[19px]" /></span></div>
      {total === 0 ? <p className="mt-3 text-sm text-forest-500">Nenhum pedido confirmado neste período.</p> : <>
        <p className="mt-0.5 text-[34px] font-bold leading-tight tracking-tight tabular-nums text-forest-900">{int(by.delivered ?? 0)} <small className="text-base font-medium tracking-normal text-forest-500">de {n(total, 'pedido entregue', 'pedidos entregues')}</small></p>
        {/* um bloquinho por pedido enquanto couber */}
        <div className="mt-3 flex flex-wrap gap-1" aria-hidden>{total <= 60
          ? rows.flatMap(([k, v]) => Array.from({ length: v }, (_, i) => <i key={k + i} className={`fn-part is-${STATUS_TONE[k] ?? 'sky'} !flex-none h-[18px] w-[18px] rounded-md`} />))
          : <span className="flex h-[18px] w-full gap-[3px]">{rows.map(([k, v]) => <i key={k} className={`fn-part rounded-md is-${STATUS_TONE[k] ?? 'sky'}`} style={{ flexGrow: v }} />)}</span>}</div>
        <ul className="mt-3">{rows.map(([k, v]) => <li key={k} className="flex items-center gap-2 py-1.5 text-[13.5px] text-forest-700"><i className={`fn-key is-${STATUS_TONE[k] ?? 'sky'}`} aria-hidden />{LOGISTICS_STATUS[k as keyof typeof LOGISTICS_STATUS] ?? k}<b className="ml-auto tabular-nums text-forest-900">{int(v)}</b></li>)}</ul></>}
    </section>
  );
}

function Ranking({ title, rows, empty, people = false }: { title: string; rows: { name: string; sub: string; cents: number }[]; empty: string; people?: boolean }) {
  const max = Math.max(1, ...rows.map((r) => r.cents));
  return (
    <section className="card !p-[18px] lg:!p-[22px]">
      <h2 className="fn-h">{title}</h2>
      {rows.length === 0 ? <p className="mt-3 text-sm text-forest-500">{empty}</p> : (
        <ol className="mt-3 space-y-3.5">{rows.map((r, i) => (
          <li key={r.name + i} className="flex items-center gap-3">
            <span className={`grid h-10 w-10 shrink-0 place-items-center text-sm font-bold ${people ? 'rounded-full' : 'rounded-[13px]'} ${i === 0 ? 'on-lime bg-[linear-gradient(135deg,#DFF8C3,#A5DF7A)] text-[#132B24]' : 'bg-forest-50 text-forest-700'}`}>{people ? r.name.trim().charAt(0).toUpperCase() : i + 1}</span>
            <div className="min-w-0 flex-1">
              <p className="flex items-baseline justify-between gap-3"><b className="truncate text-sm text-forest-900" title={r.name}>{r.name}</b><b className="whitespace-nowrap text-[15px] tabular-nums text-forest-900">{formatBRL(r.cents)}</b></p>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-forest-50"><div className="td-growx h-full rounded-full bg-gradient-to-r from-leaf-500 to-lime-300" style={{ width: `${Math.max(3, (r.cents / max) * 100)}%`, '--d': `${i * 90}ms` } as React.CSSProperties} /></div>
              <p className="mt-1 text-[12.5px] text-forest-500">{r.sub}</p>
            </div>
          </li>))}
        </ol>)}
    </section>
  );
}

interface Tile { icon: string; tone: string; label: string; value: string; sub: string; href: string }
function TileCard({ t, link }: { t: Tile; link: boolean }) {
  const body = <><span className="flex items-center gap-2.5"><span className={`fn-tile is-${t.tone} !h-9 !w-9 !rounded-xl`}><Icon name={t.icon} className="h-[19px] w-[19px]" /></span><span className="text-[13.5px] leading-tight text-forest-500">{t.label}</span></span>
    <b className="mt-3 block whitespace-nowrap text-[19px] font-bold leading-tight tracking-tight tabular-nums text-forest-900 min-[390px]:text-[21px] lg:text-[27px]">{t.value}</b><span className="mt-0.5 block text-[12.5px] leading-snug text-forest-500">{t.sub}</span></>;
  return link ? <Link href={t.href} className="card block lg:!px-5 lg:!py-[18px]">{body}</Link> : <div className="card lg:!px-5 lg:!py-[18px]">{body}</div>;
}

/** Visão geral: quanto vendeu no período, onde está esse dinheiro, as entregas, o que mais vende e quem vende. */
export function Overview({ s, f, label, oneDay, isToday, bars, barsOn, caption, open }: {
  s: DashboardSummary; f: SalesFunnel | null; label: string; oneDay: boolean; isToday: boolean; bars: BarPoint[]; barsOn: string | null; caption: string; open: (href: string) => boolean;
}) {
  const sold = s.month.cents, orders = s.month.orders; const ticket = orders ? Math.round(sold / orders) : 0;
  // um dia em andamento contra um dia inteiro não é comparação justa
  const change = f && !oneDay && f.prevSoldCents > 0 && f.soldCents > 0 ? Math.round((f.soldCents / f.prevSoldCents - 1) * 100) : null;
  const paid = f ? f.stages.paid.cents : 0; const share = f && f.soldCents > 0 ? paid / f.soldCents : null;
  const pend: Tile[] = [
    { icon: 'bag', tone: s.drafts ? 'amber' : 'leaf', label: 'Rascunhos', value: int(s.drafts), sub: s.drafts ? 'esperando confirmação' : 'nenhum parado', href: '/pedidos?commercial=draft' },
    { icon: 'check', tone: s.tasksOverdue ? 'coral' : 'leaf', label: 'Tarefas abertas', value: int(s.tasksOpen), sub: s.tasksOverdue ? n(s.tasksOverdue, 'atrasada', 'atrasadas') : 'nenhuma atrasada', href: '/tarefas' },
    { icon: 'funnel', tone: 'lime', label: 'Negócios em aberto', value: formatBRL(s.pipelineOpenCents), sub: n(s.pipelineOpen, 'negócio no CRM', 'negócios no CRM'), href: '/crm' },
    { icon: 'users', tone: 'sky', label: 'Clientes', value: int(s.customers), sub: 'cadastrados', href: '/clientes' },
  ];
  const period: Tile[] = [
    { icon: 'financeiro', tone: 'leaf', label: 'Recebido', value: formatBRL(s.month.receivedCents), sub: 'entrou no período, de qualquer pedido', href: '/financeiro/pagamentos' },
    { icon: 'box', tone: 'sky', label: 'Entregues', value: int(s.month.delivered), sub: 'chegaram no período', href: '/rastreamento?status=delivered' },
    { icon: 'bag', tone: 'lime', label: 'Ticket médio', value: orders ? formatBRL(ticket) : '—', sub: orders ? 'por pedido' : 'sem pedidos no período', href: '/pedidos' },
    { icon: 'x', tone: s.month.canceled ? 'coral' : 'leaf', label: 'Cancelados', value: int(s.month.canceled), sub: s.month.canceled ? 'no período' : 'nenhum no período', href: '/pedidos?commercial=canceled' },
  ];
  return (
    <div className="space-y-3 lg:space-y-4">
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(290px,336px)] lg:gap-4">
        <section className="m-hero fn-hero" aria-label={`Vendido · ${label}`}>
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
            <div><p className="m-sub lg:!text-[15px]">Vendido · {label.toLowerCase()}</p>
              <p className="mt-1 whitespace-nowrap text-[36px] font-bold leading-[1.05] tracking-[-.04em] tabular-nums lg:text-[50px] xl:text-[58px]"><CountUp key={label} value={sold} money /></p></div>
            <p className="flex flex-wrap gap-1.5 whitespace-nowrap text-[13px] font-semibold leading-none"><span className="rounded-full bg-[#B8EC84] px-3 py-2 text-[#132B24]">{n(orders, 'pedido', 'pedidos')}</span>
              {change !== null && <span className="rounded-full bg-white/[.13] px-3 py-2">{change === 0 ? 'igual ao período anterior' : <>{change > 0 ? '▲' : '▼'} {Math.abs(change)}%<span className="max-sm:hidden"> sobre o período anterior</span><span className="sm:hidden"> {change > 0 ? 'a mais' : 'a menos'}</span></>}</span>}
              {!isToday && <span className="rounded-full bg-white/[.13] px-3 py-2">hoje {formatBRL(s.today.cents)}</span>}</p>
          </div>
          <NewSale key={label} count={orders} />
          <SalesBars rows={bars} on={barsOn} caption={caption} />
        </section>
        <div className={`grid gap-3 lg:grid-cols-1 lg:gap-4 ${f ? 'grid-cols-2' : ''}`}>
          {f && (
            <section className="m-lime on-lime flex flex-wrap items-center justify-between gap-2 rounded-[22px] p-4 lg:flex-nowrap lg:rounded-[26px] lg:p-[22px]">
              <div className="min-w-0"><h2 className="text-[13px] lg:text-sm">Já pago destas vendas</h2><p className="whitespace-nowrap text-[21px] font-bold leading-snug tracking-tight tabular-nums lg:text-[29px]">{formatBRL(paid)}</p>
                <p className="text-[12.5px] text-forest-600">{share === null ? 'sem vendas no período' : share === 0 ? 'nenhum pagamento ainda' : share < .015 ? 'de cada R$ 100, entrou cerca de R$ 1 ou menos' : `de cada R$ 100, já entraram R$ ${Math.round(share * 100)}`}</p></div>
              {share !== null && <svg viewBox="0 0 84 84" className="hidden w-[80px] shrink-0 text-[#132B24] lg:block" aria-hidden><circle cx="42" cy="42" r="34" fill="none" stroke="currentColor" strokeOpacity=".14" strokeWidth="10" />{share > 0 && <circle cx="42" cy="42" r="34" fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" strokeDasharray={`${Math.min(1, share) * 213.6} 214`} transform="rotate(-90 42 42)" />}<text x="42" y="48" textAnchor="middle" fontSize="18" fontWeight="750" fill="currentColor">{pct(paid, f.soldCents)}</text></svg>}
            </section>
          )}
          <Receivable s={s} link={open('/financeiro/receber')} />
        </div>
      </div>
      <div className={`grid gap-3 lg:gap-4 ${f ? 'lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]' : ''}`}>{f && <Money f={f} open={open} />}<Deliveries by={s.logistics} /></div>
      <div className="grid grid-cols-2 gap-3 lg:gap-4 xl:grid-cols-4">{period.map((t) => <TileCard key={t.label} t={t} link={open(t.href)} />)}</div>
      <div className="grid gap-3 lg:grid-cols-2 lg:gap-4">
        <Ranking title="Mais vendidos" empty="Sem vendas no período." rows={s.topProducts.map((p) => ({ name: p.name, sub: n(p.qty, 'vendido', 'vendidos'), cents: p.cents }))} />
        <Ranking title="Quem vendeu" people empty="Sem vendas no período." rows={s.sellers.map((p) => ({ name: p.name, sub: `${n(p.orders, 'pedido', 'pedidos')}${p.orders ? ` · ticket ${formatBRL(Math.round(p.cents / p.orders))}` : ''}`, cents: p.cents }))} />
      </div>
      <section aria-labelledby="em-aberto"><h2 id="em-aberto" className="fn-h mb-3 mt-2 px-1">Em aberto agora</h2>
        <div className="grid grid-cols-2 gap-3 lg:gap-4 xl:grid-cols-4">{pend.map((t) => <TileCard key={t.label} t={t} link={open(t.href)} />)}</div></section>
    </div>
  );
}

function Receivable({ s, link }: { s: DashboardSummary; link: boolean }) {
  const body = <>
    <span className="flex items-start justify-between gap-2"><span className="text-[13px] text-forest-500 lg:text-sm">A receber agora</span><span className="fn-tile is-amber max-lg:!hidden"><Icon name="wallet" className="h-[22px] w-[22px]" /></span></span>
    <span className="block"><b className="block whitespace-nowrap text-[21px] font-bold leading-snug tracking-tight tabular-nums text-forest-900 lg:text-[29px]">{formatBRL(s.toReceiveCents)}</b>
    <span className="block text-[12.5px] leading-snug text-forest-500">de todos os pedidos em aberto{s.returningCount > 0 && <>; fora {formatBRL(s.returningCents)} voltando ao remetente</>}</span></span></>;
  return link ? <Link href="/financeiro/receber" className="card flex flex-col lg:justify-between lg:!p-[22px]">{body}</Link> : <div className="card flex flex-col lg:justify-between lg:!p-[22px]">{body}</div>;
}
