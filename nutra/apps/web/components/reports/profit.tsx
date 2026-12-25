import Link from 'next/link';
import type { CostKind, ProfitKit, ProfitOrder, ProfitReport, ProfitRow } from '@nutra/domain';
import { formatBRL } from '@nutra/shared';
import { brDate } from '@/lib/period';
import { ActionForm } from '@/components/ui/action-form';
import { EmptyState, Stat } from '@/components/ui/page-header';
import { ForecastCosts, ForecastNote, ForecastProfit, ForecastProvider, ForecastShare, ProfitDonut, SaleToProfit } from './forecast';
import { COST_PARTS, type Part } from './parts';
import { importFreightAction, saveCostAction } from '@/app/(app)/relatorios/actions';

const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—');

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
const OWN_NOTE = 'Sobra = venda − produto, frete, logística, comissão e impostos do pedido. Tráfego, salário e ferramentas são do período todo e entram em Custos e lucro e em Por dia. A frustração esperada só entra em Da venda ao lucro.';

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

const LOST: Record<string, string> = { returning: 'Voltando: não será pago', returned: 'Devolvido', stolen: 'Roubado ou extraviado' };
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
              <td className="min-w-40">{o.kit}{LOST[o.logistics] && <span className="mt-0.5 block text-[11px] font-semibold text-red-600">{LOST[o.logistics]}</span>}</td><td className="text-xs">{o.seller}</td><td className={CLASS_NUM}>{formatBRL(o.sold)}<Sub>{o.received > 0 && `${formatBRL(o.received)} pago`}</Sub></td><Profit v={o.profit} net={o.net} /><Money v={o.product} />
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
    <ForecastProvider t={t} open={r.open}><div className="space-y-6">
      <div className="grid gap-4 max-lg:grid-cols-2 lg:grid-cols-4">
        <Stat label="Vendido" value={formatBRL(t.sold)} sub={`${t.orders} pedido(s) · ${t.units} frascos`} />
        <Stat label="Custos e perdas" value={<ForecastCosts />} sub={<ForecastShare of="costs" />} />
        <Stat label="Lucro previsto" value={<ForecastProfit />} sub={<><ForecastShare of="profit" />, <ForecastNote /></>} />
        <Stat label="Já no caixa" value={formatBRL(t.received)} sub={`${pct(t.received, t.net)} recebido destes pedidos`} />
      </div>
      <MissingNote r={r} />
      <ProfitDonut />
      <section className="card"><h2 className="mb-4 font-bold text-forest-900">Da venda ao lucro</h2><SaleToProfit losses={r.losses} detail={detail} /></section>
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
    </div></ForecastProvider>
  );
}
