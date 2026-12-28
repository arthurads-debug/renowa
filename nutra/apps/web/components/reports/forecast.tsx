'use client';
import { createContext, useContext, useState } from 'react';
import type { ProfitReport, ProfitRow } from '@nutra/domain';
import { EXPECTED_FRUSTRATION, forecast, formatBRL, type Forecast } from '@nutra/shared';
import { COST_PARTS, type Part } from './parts';

const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—');
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs.at(-1)}`);
const LIMIT = 90;

interface Ctx { t: ProfitRow; open: ProfitReport['open']; percent: number; set: (v: number) => void; f: Forecast }
const C = createContext<Ctx | null>(null);
const useForecast = () => { const c = useContext(C); if (!c) throw new Error('ForecastProvider ausente'); return c; };

/** A porcentagem escolhida vale para todos os números de custo e lucro da tela; ao abrir, começa em 10%. */
export function ForecastProvider({ t, open, children }: { t: ProfitRow; open: ProfitReport['open']; children: React.ReactNode }) {
  const [percent, set] = useState(EXPECTED_FRUSTRATION);
  return <C.Provider value={{ t, open, percent, set, f: forecast({ sold: t.sold, net: t.net, profit: t.profit, open }, percent) }}>{children}</C.Provider>;
}
export function ForecastCosts() { return <>{formatBRL(useForecast().f.costs)}</>; }
export function ForecastProfit() { const { f } = useForecast(); return <span className={f.profit < 0 ? 'text-red-500' : undefined}>{formatBRL(f.profit)}</span>; }
export function ForecastShare({ of }: { of: 'costs' | 'profit' }) { const { f, t } = useForecast(); return <>{pct(f[of], t.sold)} da venda</>; }
export function ForecastNote() { return <>com {useForecast().percent}% de frustração esperada</>; }

function Percent() {
  const { percent, set } = useForecast();
  const to = (v: number) => set(Math.min(LIMIT, Math.max(0, Math.round(v) || 0)));
  const btn = 'grid h-9 w-9 place-items-center text-lg text-forest-600 transition hover:bg-forest-50 disabled:opacity-30';
  return (
    <div className="flex shrink-0 items-center gap-3">
      <span className="text-sm text-forest-600" id="frustracao-rotulo">Frustração esperada</span>
      <span className="flex items-center overflow-hidden rounded-full border border-forest-200 bg-white" role="group" aria-labelledby="frustracao-rotulo">
        <button type="button" className={btn} onClick={() => to(percent - 1)} disabled={percent <= 0} aria-label="Diminuir a frustração esperada">−</button>
        <span className="flex items-center text-sm font-bold tabular-nums text-forest-900">
          <input value={percent} onChange={(e) => to(Number(e.target.value.replace(/\D/g, '').slice(0, 2)))} inputMode="numeric" aria-label="Frustração esperada, em %" className="w-7 bg-transparent text-right outline-none max-lg:w-8 max-lg:text-base" />%
        </span>
        <button type="button" className={btn} onClick={() => to(percent + 1)} disabled={percent >= LIMIT} aria-label="Aumentar a frustração esperada">+</button>
      </span>
    </div>
  );
}

/** Celular: a venda dividida em rosca, com o lucro no meio e a lista das maiores partes. Mesmas contas de "Da venda ao lucro". */
export function ProfitDonut() {
  const { t, f } = useForecast();
  if (t.sold <= 0 || f.profit < 0) return null; // no prejuízo a rosca não fecha; "Da venda ao lucro" explica
  const parts = [{ k: 'profit', label: 'Lucro previsto', v: f.profit, c: '#B8EC84' }, ...[
    { k: 'ads', label: 'Anúncios', v: t.ads }, { k: 'team', label: 'Equipe', v: t.salary + t.commission }, { k: 'loss', label: 'Perdas e frustração', v: t.sold - t.net + f.impact },
    { k: 'tax', label: 'Impostos', v: t.tax }, { k: 'product', label: 'Produto', v: t.product }, { k: 'ship', label: 'Frete e logística', v: t.freight + t.handling }, { k: 'other', label: 'Ferramentas e outras', v: t.tools + t.other },
  ].filter((x) => x.v > 0).sort((a, b) => b.v - a.v).map((x, i) => ({ ...x, c: `var(--part-${i + 1})` }))];
  const R = 62, C = 2 * Math.PI * R; let at = 0;
  return (
    <section className="card lg:hidden" aria-label="Para onde vai o dinheiro">
      <svg viewBox="0 0 160 160" className="mx-auto block w-[190px]" role="img" aria-label={`Lucro previsto: ${formatBRL(f.profit)}, ${pct(f.profit, t.sold)} da venda`}>
        {parts.map((x) => { const len = (x.v / t.sold) * C; const el = <circle key={x.k} cx="80" cy="80" r={R} fill="none" style={{ stroke: x.c }} strokeWidth="20" strokeDasharray={`${Math.max(0.5, len - 2.5)} ${C}`} strokeDashoffset={-at} transform="rotate(-90 80 80)" />; at += len; return el; })}
        <text x="80" y="78" textAnchor="middle" className="fill-current text-forest-900" style={{ font: '700 17px var(--font-archivo)' }}>{formatBRL(f.profit).replace(/,\d\d$/, '')}</text>
        <text x="80" y="94" textAnchor="middle" className="fill-current text-forest-500" style={{ font: '500 10.5px var(--font-archivo)' }}>lucro previsto</text>
      </svg>
      <ul className="mt-3">{parts.map((x) => (
        <li key={x.k} className="flex items-center gap-3 py-[7px] text-sm text-forest-900"><i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: x.c }} /><span className="min-w-0 flex-1 truncate">{x.label}</span><b className="whitespace-nowrap tabular-nums">{formatBRL(x.v)}</b><span className="w-11 text-right text-xs tabular-nums text-forest-500">{pct(x.v, t.sold)}</span></li>))}
      </ul>
    </section>
  );
}

const LOSS = {
  returned: ['devolvido', 'devolvidos', 'perde frete e logística; o produto volta'],
  stolen: ['roubado ou extraviado', 'roubados ou extraviados', 'perde produto, frete e logística'],
  unpaid: ['entregue e não pago', 'entregues e não pagos', 'perde produto, frete e logística'],
} as const;

/**
 * Da venda ao lucro, numa leitura só: quanto sobra de cada R$ 100, uma barra dividida entre custos e lucro e os custos
 * do maior para o menor, todos com a barra começando no mesmo ponto. `detail`: de onde vem cada custo e quanto dá por pedido.
 */
export function SaleToProfit({ losses, detail }: { losses: ProfitReport['losses']; detail?: Partial<Record<Part | 'other', React.ReactNode>> }) {
  const { t, open, percent, f } = useForecast();
  const lost = t.sold - t.net; const out = f.costs; // tudo o que sai da venda: custos, o que já se perdeu e o que se espera perder
  if (t.sold <= 0 && out <= 0) return <p className="text-sm text-forest-400">Sem vendas nem custos no período.</p>;
  const all: { key: Part | 'other'; label: string; v: number }[] = [...COST_PARTS.map(([key, label]) => ({ key, label, v: t[key] })), ...(t.other ? [{ key: 'other' as const, label: 'Outras despesas', v: t.other }] : [])];
  const rows = all.filter((x) => x.v !== 0).sort((a, b) => b.v - a.v);
  const none = all.filter((x) => x.v === 0).map((x) => x.label.toLowerCase());
  const top = Math.max(1, t.sold, lost, f.impact, ...rows.map((x) => x.v)); // barra cheia = tudo o que foi vendido
  const bad = f.profit < 0;
  // no prejuízo a barra inteira é o que saiu, e a parte vermelha é o que a venda não cobriu
  const whole = bad ? out : t.sold; const left = bad ? t.sold : out; const right = Math.abs(f.profit);
  const line = (key: string, label: string, v: number, sub: React.ReactNode, tone: string) => (
    <li key={key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 py-3 sm:grid-cols-[minmax(0,230px)_minmax(0,1fr)_8rem]">
      <span className="min-w-0 text-sm font-semibold text-forest-900">{label}{sub && <span className="block text-xs font-normal text-forest-500">{sub}</span>}</span>
      <span className="order-last col-span-2 h-2 rounded-full bg-forest-50 sm:order-none sm:col-span-1" aria-hidden><span className={`block h-full rounded-full transition-[width] duration-300 ${tone}`} style={{ width: `${Math.max(1, (v / top) * 100)}%` }} /></span>
      <span className="whitespace-nowrap text-right text-sm font-semibold tabular-nums text-forest-900">{formatBRL(v)}<span className="block text-xs font-normal text-forest-500">{t.sold > 0 ? `${pct(v, t.sold)} da venda` : ''}</span></span>
    </li>
  );
  const why = f.lostSales > 0 ? <>{formatBRL(f.lostSales)} que podem não ser pagos{f.saved > 0 && `, menos ${formatBRL(f.saved)} de produto que volta${open.tax > 0 ? ', comissão e imposto' : ' e comissão'}`}</> : null;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p className="text-xl font-bold leading-snug text-forest-900 sm:text-2xl" aria-live="polite">
          {t.sold <= 0 ? <>Ainda sem vendas no período, só custos.</>
            : bad ? <>As vendas não cobrem os custos: faltam <span className="whitespace-nowrap text-red-600">{formatBRL(right)}</span>.</>
            : <>De cada R$ 100 vendidos, sobram <span className="whitespace-nowrap text-leaf-600">{formatBRL(Math.round((f.profit / t.sold) * 10_000))}</span>.</>}
        </p>
        {t.sold > 0 && <Percent />}
      </div>
      <div>
        <div className="flex h-4 gap-1" aria-hidden>
          {left > 0 && <span className="rounded-full bg-forest-200 transition-[width] duration-300" style={{ width: `${(left / whole) * 100}%` }} />}
          {right > 0 && <span className={`rounded-full transition-[width] duration-300 ${bad ? 'bg-red-500' : 'bg-leaf-500'}`} style={{ width: `${(right / whole) * 100}%` }} />}
        </div>
        <dl className="mt-2 flex justify-between gap-4 text-sm">
          <div><dt className="text-forest-500">{bad ? 'Vendido' : lost > 0 || f.impact > 0 ? 'Custos e perdas' : 'Custos'}</dt><dd className="font-bold tabular-nums text-forest-900">{formatBRL(left)}</dd></div>
          <div className="text-right"><dt className="text-forest-500">{bad ? 'Prejuízo previsto' : 'Lucro previsto'}</dt><dd className={`font-bold tabular-nums ${bad ? 'text-red-600' : 'text-leaf-600'}`}>{formatBRL(right)}</dd></div>
        </dl>
      </div>
      <div>
        <h3 className="text-sm font-bold text-forest-900">Para onde vai o dinheiro</h3>
        <ul className="mt-1 divide-y divide-forest-50">
          {lost > 0 && line('lost', 'Vendas perdidas', lost, 'devolvidas, roubadas, não pagas ou estornadas', 'bg-red-400')}
          {f.impact > 0 && line('expected', 'Frustração esperada', f.impact, why, 'bg-amber-400')}
          {rows.map((x) => line(x.key, x.label, x.v, detail?.[x.key], 'bg-forest-500'))}
        </ul>
        {none.length > 0 && <p className="mt-2 text-xs text-forest-500">Sem valor no período: {list(none)}.</p>}
        {percent > 0 && f.impact === 0 && t.sold > 0 && <p className="mt-2 text-xs text-forest-500">{open.net > 0 ? `As perdas reais já passaram de ${percent}%.` : 'Nenhum pedido em aberto: o resultado já é o real.'}</p>}
      </div>
      {losses.length > 0 && (
        <div className="rounded-2xl bg-red-50 p-4">
          <h3 className="text-sm font-bold text-forest-900">Prejuízo com entregas</h3>
          <ul className="mt-2 space-y-2">{losses.map((l) => (
            <li key={l.kind} className="flex items-baseline justify-between gap-4 text-sm">
              <span className="min-w-0 text-forest-900"><b>{l.orders}</b> {LOSS[l.kind][l.orders === 1 ? 0 : 1]}<span className="block text-xs text-forest-600">{LOSS[l.kind][2]}{l.noFreight > 0 && ` · frete de ${l.noFreight} ainda sem valor`}</span></span>
              <span className="whitespace-nowrap font-bold tabular-nums text-red-700">{formatBRL(l.loss)}</span>
            </li>))}
          </ul>
          <p className="mt-3 text-xs text-forest-600">Esse valor já está dentro dos custos acima.</p>
        </div>
      )}
    </div>
  );
}
