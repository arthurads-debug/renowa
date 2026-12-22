import Link from 'next/link';
import type { CostKind, ProfitKit, ProfitOrder, ProfitReport, ProfitRow } from '@nutra/domain';
import { formatBRL } from '@nutra/shared';
import { brDate } from '@/lib/period';
import { ActionForm } from '@/components/ui/action-form';
import { EmptyState, Stat } from '@/components/ui/page-header';
import { importFreightAction, saveCostAction } from '@/app/(app)/relatorios/actions';

export const COST_PARTS = [
  ['product', 'Produto'], ['freight', 'Frete'], ['handling', 'Logística'], ['ads', 'Tráfego pago'], ['salary', 'Salário fixo'], ['commission', 'Comissão'], ['tools', 'Ferramentas'], ['tax', 'Impostos'],
] as const;
type Part = (typeof COST_PARTS)[number][0];
const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—');
export const costTotal = (r: ProfitRow) => r.net - r.profit;

/** O que falta para o custo ficar completo: o número mostrado ainda vai mudar. */
export function missingCosts(r: ProfitReport): string[] {
  const t = r.total; const out: string[] = [];
  if (t.missing) out.push(`frete de ${t.missing} pedido${t.missing === 1 ? '' : 's'} já enviado${t.missing === 1 ? '' : 's'}`);
  if (t.waiting) out.push(`frete de ${t.waiting} pedido${t.waiting === 1 ? '' : 's'} ainda não enviado${t.waiting === 1 ? '' : 's'}`);
  if (r.handlingMissing) out.push(`logística de ${r.handlingMissing} pedido${r.handlingMissing === 1 ? '' : 's'}`);
  if (!r.configured.includes('payroll') && !t.salary) out.push('salário fixo');
  if (!r.commissionPlans) out.push('comissão'); else if (r.noSeller) out.push(`comissão de ${r.noSeller} pedido${r.noSeller === 1 ? '' : 's'} sem vendedora`);
  if (!r.configured.includes('software') && !t.tools) out.push('ferramentas');
  if (!r.configured.includes('taxes') && !t.tax) out.push('impostos');
  return out;
}
export function MissingNote({ r }: { r: ProfitReport }) {
  const m = missingCosts(r);
  if (!m.length) return null;
  return <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">O lucro ainda vai mudar. Falta: {m.join(', ')}.</p>;
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs.at(-1)}`);

/**
 * Da venda ao lucro, numa leitura só: quanto sobra de cada R$ 100, uma barra dividida entre custos e lucro e os custos
 * do maior para o menor, todos com a barra começando no mesmo ponto. `detail`: de onde vem cada custo e quanto dá por pedido.
 */
export function SaleToProfit({ t, detail }: { t: ProfitRow; detail?: Partial<Record<Part | 'other', React.ReactNode>> }) {
  const lost = t.sold - t.net; const out = t.sold - t.profit; // tudo o que saiu da venda: custos e o que não será pago
  if (t.sold <= 0 && out <= 0) return <p className="text-sm text-forest-400">Sem vendas nem custos no período.</p>;
  const all: { key: Part | 'other'; label: string; v: number }[] = [...COST_PARTS.map(([key, label]) => ({ key, label, v: t[key] })), ...(t.other ? [{ key: 'other' as const, label: 'Outras despesas', v: t.other }] : [])];
  const rows = all.filter((x) => x.v !== 0).sort((a, b) => b.v - a.v);
  const none = all.filter((x) => x.v === 0).map((x) => x.label.toLowerCase());
  const top = Math.max(1, t.sold, lost, ...rows.map((x) => x.v)); // barra cheia = tudo o que foi vendido
  const bad = t.profit < 0;
  // no prejuízo a barra inteira é o que saiu, e a parte vermelha é o que a venda não cobriu
  const whole = bad ? out : t.sold; const left = bad ? t.sold : out; const right = Math.abs(t.profit);
  const outLabel = lost > 0 ? 'Custos e perdas' : 'Custos';
  const line = (key: string, label: string, v: number, sub: React.ReactNode, tone: string) => (
    <li key={key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 py-3 sm:grid-cols-[minmax(0,230px)_minmax(0,1fr)_8rem]">
      <span className="min-w-0 text-sm font-semibold text-forest-900">{label}{sub && <span className="block text-xs font-normal text-forest-500">{sub}</span>}</span>
      <span className="order-last col-span-2 h-2 rounded-full bg-forest-50 sm:order-none sm:col-span-1" aria-hidden><span className={`block h-full rounded-full ${tone}`} style={{ width: `${Math.max(1, (v / top) * 100)}%` }} /></span>
      <span className="whitespace-nowrap text-right text-sm font-semibold tabular-nums text-forest-900">{formatBRL(v)}<span className="block text-xs font-normal text-forest-500">{t.sold > 0 ? `${pct(v, t.sold)} da venda` : ''}</span></span>
    </li>
  );
  return (
    <div className="space-y-5">
      <p className="text-xl font-bold leading-snug text-forest-900 sm:text-2xl">
        {t.sold <= 0 ? <>Ainda sem vendas no período, só custos.</>
          : bad ? <>As vendas não cobriram os custos: faltam <span className="whitespace-nowrap text-red-600">{formatBRL(right)}</span>.</>
          : <>De cada R$ 100 vendidos, sobram <span className="whitespace-nowrap text-leaf-600">{formatBRL(Math.round((t.profit / t.sold) * 10_000))}</span>.</>}
      </p>
      <div>
        <div className="flex h-4 gap-1" aria-hidden>
          {left > 0 && <span className="rounded-full bg-forest-200" style={{ width: `${(left / whole) * 100}%` }} />}
          {right > 0 && <span className={`rounded-full ${bad ? 'bg-red-500' : 'bg-leaf-500'}`} style={{ width: `${(right / whole) * 100}%` }} />}
        </div>
        <dl className="mt-2 flex justify-between gap-4 text-sm">
          <div><dt className="text-forest-500">{bad ? 'Vendido' : outLabel}</dt><dd className="font-bold tabular-nums text-forest-900">{formatBRL(left)}</dd></div>
          <div className="text-right"><dt className="text-forest-500">{bad ? 'Prejuízo previsto' : 'Lucro previsto'}</dt><dd className={`font-bold tabular-nums ${bad ? 'text-red-600' : 'text-leaf-600'}`}>{formatBRL(right)}</dd></div>
        </dl>
      </div>
      <div>
        <h3 className="text-sm font-bold text-forest-900">Para onde vai o dinheiro</h3>
        <ul className="mt-1 divide-y divide-forest-50">
          {lost > 0 && line('lost', 'Vendas perdidas', lost, 'não pagas, devolvidas ou estornadas', 'bg-red-400')}
          {rows.map((x) => line(x.key, x.label, x.v, detail?.[x.key], 'bg-forest-500'))}
        </ul>
        {none.length > 0 && <p className="mt-2 text-xs text-forest-500">Sem valor no período: {list(none)}.</p>}
      </div>
    </div>
  );
}

const CLASS_NUM = 'whitespace-nowrap text-right tabular-nums';
function Money({ v, hint }: { v: number; hint?: string }) { return <td className={`${CLASS_NUM} ${v ? '' : 'text-forest-300'}`} title={hint}>{v ? formatBRL(v) : '—'}</td>; }

function Sub({ children }: { children: React.ReactNode }) { return children ? <span className="block text-[11px] font-normal text-forest-400">{children}</span> : null; }
function Profit({ v, net }: { v: number; net: number }) {
  return <td className={`${CLASS_NUM} font-bold ${v < 0 ? 'text-red-600' : 'text-forest-900'}`}>{formatBRL(v)}<Sub>{net > 0 && `margem ${pct(v, net)}`}</Sub></td>;
}

/** Tabela única de custos e lucro. `all`: inclui as partes que são do período todo (tráfego, salário, ferramentas). */
export function ProfitTable({ rows, total, head, all, label }: { rows: ProfitRow[]; total: ProfitRow; head: string; all?: boolean; label?: (r: ProfitRow) => React.ReactNode }) {
  const parts = COST_PARTS.filter(([k]) => all || ['product', 'freight', 'handling', 'commission', 'tax'].includes(k));
  const sum = (k: Part) => rows.reduce((a, x) => a + x[k], 0);
  const profit = rows.reduce((a, x) => a + x.profit, 0); const net = rows.reduce((a, x) => a + x.net, 0);
  if (!rows.length) return <EmptyState title="Sem vendas no período" />;
  return (
    <div className="card overflow-x-auto p-0">
      <table className="table">
        <thead><tr><th>{head}</th><th className="text-right">Pedidos</th><th className="text-right">Vendido</th><th className="text-right">{all ? 'Lucro' : 'Sobra'}</th>
          {parts.map(([k, l]) => <th key={k} className="text-right">{l}</th>)}{all && total.other > 0 && <th className="text-right">Outras</th>}</tr></thead>
        <tbody>{rows.map((x) => (
          <tr key={x.key}>
            <td className="min-w-40 font-semibold text-forest-900">{label ? label(x) : x.label}</td>
            <td className={CLASS_NUM}>{x.orders || '—'}<Sub>{x.units > 0 && `${x.units} frascos`}</Sub></td>
            <td className={CLASS_NUM}>{x.sold ? formatBRL(x.sold) : '—'}<Sub>{x.received > 0 && `${formatBRL(x.received)} pago`}</Sub></td><Profit v={x.profit} net={x.net} />
            {parts.map(([k]) => k === 'freight' && x.waiting + x.missing > 0
              ? <td key={k} className={CLASS_NUM}>{x.freight ? formatBRL(x.freight) : '—'}<span className="block text-[11px] text-amber-700">{x.waiting + x.missing} sem valor</span></td>
              : <Money key={k} v={x[k]} />)}
            {all && total.other > 0 && <Money v={x.other} />}
          </tr>))}
        </tbody>
        <tfoot><tr className="border-t border-forest-100 bg-forest-50/60 font-bold text-forest-900">
          <td>Total</td><td className={CLASS_NUM}>{total.orders}<Sub>{total.units} frascos</Sub></td><td className={CLASS_NUM}>{formatBRL(total.sold)}<Sub>{formatBRL(total.received)} pago</Sub></td><Profit v={profit} net={net} />
          {parts.map(([k]) => <td key={k} className={CLASS_NUM}>{formatBRL(sum(k))}</td>)}{all && total.other > 0 && <td className={CLASS_NUM}>{formatBRL(total.other)}</td>}
        </tr></tfoot>
      </table>
    </div>
  );
}
const OWN_NOTE = 'Sobra = venda − produto, frete, logística, comissão e impostos do pedido. Tráfego, salário e ferramentas são do período todo e entram em Custos e lucro e em Por dia.';

export function KitsView({ r }: { r: ProfitReport }) {
  const kits = new Map(r.kits.map((k) => [k.key, k]));
  const line = (k: ProfitKit) => `${k.minSold === k.maxSold ? formatBRL(k.minSold) : `de ${formatBRL(k.minSold)} a ${formatBRL(k.maxSold)}`} · média ${formatBRL(Math.round(k.sold / k.orders))}`;
  return (
    <div className="space-y-4">
      <MissingNote r={r} />
      <ProfitTable rows={r.kits} total={r.total} head="Kit" label={(x) => <>{x.label}<span className="block whitespace-nowrap text-xs font-normal text-forest-400">{line(kits.get(x.key)!)}</span></>} />
      <p className="text-xs text-forest-400">O kit vem da 123log: a oferta e a quantidade de frascos do pedido. 4 e 6 frascos são os kits padrão; outra quantidade aparece como oferta personalizada. {OWN_NOTE}</p>
    </div>
  );
}
export function SellersView({ r }: { r: ProfitReport }) {
  return <div className="space-y-4"><MissingNote r={r} /><ProfitTable rows={r.sellers} total={r.total} head="Vendedora" />
    <p className="text-xs text-forest-400">A comissão é a prevista, como se tudo o que está a receber fosse pago; ela só é devida quando o cliente paga (Equipe › Comissões). {OWN_NOTE}</p></div>;
}
export function DaysView({ r }: { r: ProfitReport }) {
  return <div className="space-y-4"><MissingNote r={r} /><ProfitTable rows={[...r.days].reverse()} total={r.total} head="Dia" all label={(x) => brDate(x.key)} />
    <p className="text-xs text-forest-400">Salário e ferramentas são mensais e aparecem repartidos pelos dias do mês. Pago é o que já entrou dos pedidos daquele dia.</p></div>;
}

const FREIGHT: Record<ProfitOrder['freightState'], string> = { ok: '', waiting: 'aguarda envio', missing: 'sem valor' };
export function OrdersView({ r }: { r: ProfitReport }) {
  if (!r.orders.length) return <EmptyState title="Sem vendas no período" />;
  return (
    <div className="space-y-4">
      <MissingNote r={r} />
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead><tr><th>Pedido</th><th>Kit</th><th>Vendedora</th><th className="text-right">Vendido</th><th className="text-right">Sobra</th><th className="text-right">Produto</th><th className="text-right">Frete</th><th className="text-right">Logística</th><th className="text-right">Comissão</th><th className="text-right">Impostos</th></tr></thead>
          <tbody>{r.orders.map((o) => (
            <tr key={o.id}>
              <td className="whitespace-nowrap"><Link href={`/pedidos/${o.id}`} className="font-semibold text-forest-900 hover:text-leaf-600">#{o.number}</Link><span className="block text-[11px] text-forest-400">{brDate(o.day)}{o.code && ` · ${o.code}`}</span></td>
              <td className="min-w-40">{o.kit}</td><td className="text-xs">{o.seller}</td><td className={CLASS_NUM}>{formatBRL(o.sold)}<Sub>{o.received > 0 && `${formatBRL(o.received)} pago`}</Sub></td><Profit v={o.profit} net={o.net} /><Money v={o.product} />
              <td className={CLASS_NUM}>{o.freightState === 'ok' ? formatBRL(o.freight) : <span className={`text-xs ${o.freightState === 'missing' ? 'font-semibold text-amber-700' : 'text-forest-400'}`}>{FREIGHT[o.freightState]}</span>}</td>
              <td className={CLASS_NUM}>{o.handling !== null ? formatBRL(o.handling) : <span className="text-xs text-forest-400">{o.freightState === 'waiting' ? 'aguarda envio' : 'sem valor'}</span>}</td>
              <Money v={o.commission} /><Money v={o.tax} />
            </tr>))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-forest-400">{r.total.orders > r.orders.length && `Mostrando os ${r.orders.length} mais recentes de ${r.total.orders}. `}{OWN_NOTE}</p>
    </div>
  );
}

export function CostsView({ r, canManage }: { r: ProfitReport; canManage: boolean }) {
  const t = r.total; const now = r.to.slice(0, 7);
  const cur = (k: CostKind) => r.settings.find((s) => s.kind === k && s.from <= r.to);
  const monthly = (k: 'salary' | 'tools') => { const s = cur(k); return s ? `${formatBRL(s.value)} por mês, desde ${brDate(s.from)}` : t[k] ? 'das Despesas lançadas' : 'ainda não definido'; };
  const tax = cur('tax');
  const bp = (v: number) => `${(v / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
  const from: Record<Part, React.ReactNode> = {
    product: 'custo de cada frasco, no cadastro do produto',
    freight: t.waiting + t.missing ? [t.missing && `${t.missing} já enviado${t.missing > 1 ? 's' : ''} sem valor`, t.waiting && `${t.waiting} aguardando envio`].filter(Boolean).join(' · ') : 'informado em todos os pedidos',
    handling: `separação e despacho, cobrados pela 123log${r.handlingMissing ? ` · ${r.handlingMissing} já enviado${r.handlingMissing > 1 ? 's' : ''} sem valor` : ''}`,
    ads: r.configured.includes('marketing') ? 'das contas de anúncio conectadas' : t.ads ? 'das Despesas lançadas' : 'sem gasto no período',
    salary: monthly('salary'),
    commission: !r.commissionPlans ? 'ainda não definida' : <>{r.commissionBp !== null ? `${bp(r.commissionBp)} sobre pedidos pagos` : 'pelo plano de cada pessoa'}{r.noSeller > 0 && ` · ${r.noSeller} pedido(s) sem vendedora`}</>,
    tools: monthly('tools'), tax: tax ? `${bp(tax.value)} da venda, desde ${brDate(tax.from)}` : t.tax ? 'das Despesas lançadas' : 'ainda não definido',
  };
  const each = (v: number) => (t.orders > 0 && <span className="block">{formatBRL(Math.round(v / t.orders))} por pedido</span>);
  const detail: Partial<Record<Part | 'other', React.ReactNode>> = { other: <>aluguel, serviços e outras, das Despesas lançadas{each(t.other)}</> };
  for (const [k] of COST_PARTS) detail[k] = <>{from[k]}{each(t[k])}</>;
  const field = (kind: CostKind, label: string, hint: string, value: string) => (
    <ActionForm key={kind} action={saveCostAction} submit="Salvar" submitClass="btn-secondary" className="space-y-2 rounded-2xl border border-forest-100 p-4">
      <input type="hidden" name="kind" value={kind} />
      <label className="label">{label}<input name="value" inputMode="decimal" defaultValue={value} placeholder={hint} className="input mt-1" /></label>
      <label className="label">Vale a partir de<input type="month" name="month" required defaultValue={now} className="input mt-1" /></label>
    </ActionForm>
  );
  const reais = (k: CostKind) => { const s = cur(k); return s ? (s.value / 100).toFixed(2).replace('.', ',') : ''; };
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Vendido" value={formatBRL(t.sold)} sub={`${t.orders} pedido(s) · ${t.units} frascos`} />
        <Stat label="Custos" value={formatBRL(costTotal(t))} sub={`${pct(costTotal(t), t.net)} da venda`} />
        <Stat label="Lucro previsto" value={formatBRL(t.profit)} tone={t.profit < 0 ? 'bad' : 'default'} sub={`margem ${pct(t.profit, t.net)}, se tudo a receber for pago`} />
        <Stat label="Já no caixa" value={formatBRL(t.received)} sub={`${pct(t.received, t.net)} recebido destes pedidos`} />
      </div>
      <MissingNote r={r} />
      <section className="card"><h2 className="mb-4 font-bold text-forest-900">Da venda ao lucro</h2><SaleToProfit t={t} detail={detail} /></section>
      {canManage && (
        <section className="card space-y-4" id="definir">
          <div><h2 className="font-bold text-forest-900">Definir os valores</h2>
            <p className="mt-1 text-xs text-forest-400">O valor novo vale do mês escolhido em diante; os meses anteriores ficam como estavam. O valor definido aqui entra no lugar do que estiver lançado em Despesas na mesma categoria, para não contar duas vezes. Deixar vazio apaga o valor do mês.</p></div>
          <div className="grid gap-4 md:grid-cols-3">
            {field('salary', 'Salário fixo, total por mês (R$)', 'Ex.: 1.000,00', reais('salary'))}
            {field('tools', 'Ferramentas, total por mês (R$)', 'Ex.: 300,00', reais('tools'))}
            {field('tax', 'Impostos (% da venda)', 'Ex.: 6', reais('tax').replace(/,00$/, ''))}
          </div>
          <p className="text-xs text-forest-500">Custo do frasco em <Link href="/produtos" className="font-semibold text-leaf-700 hover:underline">Produtos</Link> · percentual da vendedora em <Link href="/equipe/comissoes" className="font-semibold text-leaf-700 hover:underline">Comissões</Link> · frete e logística pelo relatório abaixo.</p>
          <details className="rounded-2xl border border-forest-100 p-4">
            <summary className="cursor-pointer text-sm font-semibold text-forest-900">Trazer frete e logística do relatório da 123log</summary>
            <ActionForm action={importFreightAction} submit="Gravar valores" reset className="mt-3 space-y-3">
              <p className="text-xs text-forest-500">A 123log não envia o frete nem a logística pela integração; os dois aparecem no painel deles, em Financeiro › Relatório, depois do envio. Selecione a tabela inteira, com a linha dos títulos, copie e cole aqui, ou escolha o arquivo em CSV.</p>
              <label className="label">Tabela copiada<textarea name="text" rows={4} className="input mt-1 font-mono text-xs" /></label>
              <label className="label">Ou o arquivo CSV<input type="file" name="file" accept=".csv,.txt,text/csv" className="input mt-1" /></label>
            </ActionForm>
          </details>
        </section>
      )}
    </div>
  );
}
