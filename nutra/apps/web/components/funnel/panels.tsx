import Link from 'next/link';
import type { FunnelCampaign } from '@nutra/domain';
import { formatBRL, type FunnelRateKey, type FunnelTone, type OrderStage, type SalesFunnel } from '@nutra/shared';
import { Icon } from '@/components/ui/icons';
import { ratePct } from './flow';

const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
/** Textos de cada passagem. `gain` completa "+16 …". */
export const PASSAGE: Record<FunnelRateKey, { name: string; from: string; bad: string; gain: [string, string]; perm: string; href: string; go: string }> = {
  click: { name: 'anúncio → clique', from: 'do anúncio para o clique', bad: 'Menos gente está clicando no anúncio', gain: ['pedido', 'pedidos'], perm: 'marketing.read', href: '/trafego', go: 'Ver anúncios' },
  talk: { name: 'clique → conversa', from: 'do clique para a conversa', bad: 'Muita gente clica e não chama no WhatsApp', gain: ['pedido', 'pedidos'], perm: 'marketing.read', href: '/trafego', go: 'Ver anúncios' },
  order: { name: 'conversa → pedido', from: 'da conversa para o pedido', bad: 'As conversas estão virando menos pedidos', gain: ['pedido', 'pedidos'], perm: 'conversations.read', href: '/atendimentos', go: 'Ver conversas' },
  delivery: { name: 'envio → entrega', from: 'do envio para a entrega', bad: 'Mais pedidos estão voltando sem entregar', gain: ['entregue', 'entregues'], perm: 'logistics.read', href: '/devolucoes', go: 'Ver devoluções' },
  payment: { name: 'entrega → pagamento', from: 'da entrega para o pagamento', bad: 'Mais entregas estão ficando sem pagar', gain: ['pago', 'pagos'], perm: 'finance.read', href: '/financeiro/frustrados', go: 'Ver não pagos' },
};

function Compare({ before, now, dark }: { before: number; now: number; dark?: boolean }) {
  const max = Math.max(before, now, .0001) * 1.04;
  return (
    <dl className={`fn-cmp ${dark ? 'is-lime' : ''}`}>
      {([['Antes', before], ['Agora', now]] as const).map(([l, v], i) => <div key={l} className={i ? 'is-now' : ''}><dt>{l}</dt><dd aria-hidden><i style={{ width: `${(v / max) * 100}%` }} /></dd><dd className="text-right text-[17px] font-bold tabular-nums">{ratePct(v)}</dd></div>)}
    </dl>
  );
}

export function BottleneckCard({ f, can, monthHref }: { f: SalesFunnel; can: (p: string) => boolean; monthHref?: string }) {
  const b = f.bottleneck;
  if (b) {
    const t = PASSAGE[b.key];
    return (
      <section className="fn-neck">
        <p className="inline-flex items-center gap-1.5 rounded-full bg-[#2B0A02]/90 px-3 py-1.5 text-[12.5px] font-semibold text-[#FFD9CE]"><Icon name="alert" />Maior gargalo</p>
        <h2 className="mb-4 mt-3.5 max-w-[420px] text-[25px] font-bold leading-[1.18] tracking-tight max-lg:text-[21px]">{t.bad}</h2>
        <Compare before={b.prevRate} now={b.rate} />
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 fn-box rounded-[18px] px-4 py-3 text-[13px]">
          <span>Voltando ao nível de antes</span>
          <span className="flex flex-wrap gap-1.5"><b className="fn-gain">+{b.extraOrders.toLocaleString('pt-BR')} {t.gain[b.extraOrders === 1 ? 0 : 1]}</b><b className="fn-gain">+{formatBRL(b.extraCents)}</b></span>
        </div>
        {can(t.perm) && <Link href={t.href} className="mt-3 inline-flex items-center gap-1.5 text-sm font-bold underline-offset-4 hover:underline">{t.go}<Icon name="arrow" /></Link>}
      </section>
    );
  }
  const main = f.rates.find((r) => r.key === 'order' && r.enough) ?? f.rates.find((r) => r.enough);
  return (
    <section className="m-lime on-lime rounded-[26px] p-6 max-lg:rounded-[22px] max-lg:p-4">
      <p className="inline-flex items-center gap-1.5 rounded-full bg-[#132B24] px-3 py-1.5 text-[12.5px] font-semibold text-[#CFF5A8]"><Icon name={f.verdict === 'few' ? 'pulse' : 'check'} />{f.verdict === 'few' ? 'Ainda sem comparação' : 'Sem gargalo novo'}</p>
      <h2 className="mb-4 mt-3.5 text-[25px] font-bold leading-[1.18] tracking-tight max-lg:text-[21px]">{f.verdict === 'few' ? 'Há poucos dados para comparar as etapas' : 'Nenhuma etapa piorou em relação ao período anterior'}</h2>
      {f.verdict === 'few'
        ? <><p className="text-sm">Com poucos cliques, conversas ou pedidos, a diferença pode ser só acaso.</p>{monthHref && <Link href={monthHref} className="mt-3 inline-flex items-center gap-1.5 text-sm font-bold underline-offset-4 hover:underline">Ver este mês<Icon name="arrow" /></Link>}</>
        : main && <><p className="mb-2 text-sm">{PASSAGE[main.key].name}</p><Compare before={main.prevRate!} now={main.rate!} dark /></>}
    </section>
  );
}

/** Oito semanas da etapa. Os textos ficam fora do desenho para não encolher no celular. */
export function TrendCard({ f }: { f: SalesFunnel }) {
  const t = f.trend; if (!t) return null;
  const v = t.weeks.map((w) => w.rate); const ok = v.filter((x): x is number => x !== null);
  const max = Math.max(...ok), min = Math.min(...ok); const pad = Math.max((max - min) * .35, max * .06, .001); const lo = Math.max(0, min - pad), hi = max + pad;
  const x = (i: number) => ((i + .5) / v.length) * 100; const y = (r: number) => 100 - ((r - lo) / (hi - lo)) * 100;
  const cut = t.since ? t.weeks.findIndex((w) => w.from === t.since) : v.length;
  const line = (a: number, b: number) => { let d = '', pen = false; for (let i = Math.max(0, a); i <= Math.min(b, v.length - 1); i++) { const r = v[i]; if (r === null || r === undefined) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(2)} ${y(r).toFixed(2)}`; pen = true; } return d; };
  const first = v.findIndex((r) => r !== null), last = v.findLastIndex((r) => r !== null);
  const base = t.since ? f.bottleneck!.prevRate : null;
  return (
    <section className="card">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3"><h2 className="fn-h">{t.since ? 'Quando começou a cair' : 'Como vem nas últimas semanas'}</h2><span className="text-[13px] text-forest-500">{PASSAGE[t.key].name}, por semana</span></div>
      <div className="relative mt-5 h-[168px]" role="img" aria-label={t.weeks.map((w) => `semana de ${dm(w.from)}: ${w.rate === null ? 'poucos dados' : ratePct(w.rate)}`).join('; ')}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
          <defs><linearGradient id="fn-fall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FF6B4A" stopOpacity=".28" /><stop offset="1" stopColor="#FF6B4A" stopOpacity="0" /></linearGradient></defs>
          {base !== null && <path d={`M0 ${y(base)}H100`} className="fn-ref" vectorEffect="non-scaling-stroke" />}
          {t.since && <path d={`${line(cut, last)}L${x(last)} 100L${x(cut)} 100Z`} fill="url(#fn-fall)" />}
          <path d={line(0, cut < v.length ? cut - 1 : last)} fill="none" stroke="#44904F" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {t.since && <path d={line(cut - 1, last)} fill="none" stroke="#F0603F" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
        </svg>
        {v.map((r, i) => r !== null && (
          <span key={i} className="group absolute z-[1] grid h-8 w-8 -translate-x-1/2 -translate-y-1/2 place-items-center" style={{ left: `${x(i)}%`, top: `${y(r)}%` }} title={`Semana de ${dm(t.weeks[i]!.from)}: ${ratePct(r)}`}>
            <i className="h-2.5 w-2.5 rounded-full ring-[3px] ring-[rgb(var(--card))]" style={{ background: i >= cut ? '#F0603F' : '#44904F' }} />
            <b className={`absolute bottom-[26px] whitespace-nowrap text-[13px] tabular-nums text-forest-900 transition ${i === first || i === last ? '' : 'opacity-0 group-hover:opacity-100'}`}>{ratePct(r)}</b>
          </span>))}
      </div>
      <div className="mt-2 flex border-t border-forest-100 pt-2 text-center text-[11.5px] text-forest-500">{t.weeks.map((w, i) => <span key={w.from} className={`flex-1 ${i % 2 ? 'max-sm:opacity-0' : ''}`}>{dm(w.from)}</span>)}</div>
      <p className="mt-2.5 text-[13px] text-forest-500">{t.since ? `Abaixo do normal desde a semana de ${dm(t.since)}.` : 'Cada ponto é uma semana de sete dias.'}</p>
    </section>
  );
}

const WHERE: { key: OrderStage; label: string; tone: string }[] = [
  { key: 'paid', label: 'Pagos', tone: 'leaf' }, { key: 'collect', label: 'Para cobrar', tone: 'lime' }, { key: 'transit', label: 'A caminho', tone: 'sky' },
  { key: 'waiting', label: 'Esperando envio', tone: 'amber' }, { key: 'unpaid', label: 'Não pagos', tone: 'wine' }, { key: 'back', label: 'Voltaram ou se perderam', tone: 'coral' },
];
export function WhereCard({ f }: { f: SalesFunnel }) {
  const rows = WHERE.filter((w) => f.stages[w.key].n > 0);
  return (
    <section className="card">
      <h2 className="fn-h">{f.orders === 1 ? 'Onde está o pedido' : `Onde estão os ${f.orders.toLocaleString('pt-BR')} pedidos`}</h2>
      {rows.length === 0 ? <p className="mt-3 text-sm text-forest-500">Nenhum pedido confirmado neste período.</p> : <>
        <div className="mt-4 flex h-[56px] gap-[3px] overflow-hidden rounded-2xl" aria-hidden>{rows.map((w) => <i key={w.key} className={`fn-part is-${w.tone}`} style={{ flexGrow: f.stages[w.key].n }} />)}</div>
        <ul className="mt-3.5 grid gap-x-6 sm:grid-cols-2">{rows.map((w) => <li key={w.key} className="flex items-center gap-2 py-1.5 text-[13.5px] text-forest-700"><i className={`fn-key is-${w.tone}`} aria-hidden />{w.label}<b className="ml-auto tabular-nums text-forest-900">{f.stages[w.key].n.toLocaleString('pt-BR')}</b></li>)}</ul>
      </>}
      <p className="mt-2.5 text-[13px] text-forest-500">Quem está a caminho não conta como perda.</p>
    </section>
  );
}

const TONE_WORD: Record<FunnelTone, string> = { good: 'acima da média', mid: 'na média', low: 'abaixo da média', none: 'poucos dados' };
function Meter({ label, v, max, tone }: { label: string; v: number | null; max: number; tone: FunnelTone }) {
  return <div className="min-w-0"><p className="mb-1 text-xs text-forest-500 lg:hidden">{label}</p><div className={`fn-meter is-${tone}`} title={v === null ? undefined : TONE_WORD[tone]}>{v !== null && <i style={{ width: `${Math.max(6, (v / max) * 100)}%` }} />}<span>{v === null ? '—' : ratePct(v)}</span></div></div>;
}
export function CampaignsCard({ rows, more, loose }: { rows: FunnelCampaign[]; more: number; loose: number }) {
  const m1 = Math.max(...rows.map((r) => r.talkRate ?? 0), .0001) * 1.15, m2 = Math.max(...rows.map((r) => r.orderRate ?? 0), .0001) * 1.15;
  return (
    <section className="card">
      <h2 className="fn-h">Por campanha</h2>
      {rows.length === 0 ? <p className="mt-3 text-sm text-forest-500">Nenhuma campanha com gasto neste período.</p> : <>
        <div className="fn-row mt-1 !border-0 !py-1.5 !text-[12px] whitespace-nowrap text-forest-500 max-lg:!hidden" aria-hidden><span /><span>Clique → conversa</span><span>Conversa → pedido</span><span>Pedidos</span><span>Custo/pedido</span></div>
        {rows.map((r) => (
          <div key={r.id} className="fn-row">
            <b className="line-clamp-2 break-words leading-snug text-forest-900 max-lg:col-span-2" title={r.name}>{r.name}</b>
            <Meter label="Clique → conversa" v={r.talkRate} max={m1} tone={r.talkTone} /><Meter label="Conversa → pedido" v={r.orderRate} max={m2} tone={r.orderTone} />
            <span className="tabular-nums text-forest-700">{r.orders}<span className="lg:hidden"> {r.orders === 1 ? 'pedido' : 'pedidos'}</span></span>
            <b className={`fn-cost is-${r.costTone} tabular-nums`}>{r.costPerOrderCents === null ? '—' : formatBRL(r.costPerOrderCents)}<span className="font-medium lg:hidden"> por pedido</span></b>
          </div>))}
      </>}
      {(more > 0 || loose > 0) && <p className="mt-3 text-[13px] text-forest-500">{loose > 0 && `${loose.toLocaleString('pt-BR')} ${loose === 1 ? 'pedido está' : 'pedidos estão'} sem campanha informada e não ${loose === 1 ? 'entra' : 'entram'} aqui. `}{more > 0 && <>Mais {more} em <Link href="/trafego" className="font-semibold text-leaf-600">Tráfego</Link>.</>}</p>}
    </section>
  );
}
