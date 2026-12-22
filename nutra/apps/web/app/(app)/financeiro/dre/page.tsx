import { dre } from '@nutra/domain';
import { PAYABLE_CATEGORY, formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate, periodFrom } from '@/lib/period';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { PeriodForm } from '@/components/ui/period-form';
import { FinanceNav } from '../nav';

export const metadata = { title: 'DRE' };

export default async function Page({ searchParams }: { searchParams: Promise<{ p?: string; de?: string; ate?: string }> }) {
  const ctx = await requirePermission('finance.read');
  const period = periodFrom(await searchParams);
  const r = await asCurrentUser((tx) => dre(tx, ctx.org.organizationId, period));
  const expenses = Object.entries(r.expenses).sort((a, b) => b[1] - a[1]);
  const pct = (v: number) => (r.netRevenueCents > 0 ? `${((v / r.netRevenueCents) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '');
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Financeiro" title="DRE gerencial" description="Resultado por competência: vendas pela data de confirmação do pedido, custo pelo valor do produto no momento da venda, despesas pelo mês de competência." />
      <FinanceNav current="/financeiro/dre" permissions={ctx.permissions} />
      <PeriodForm {...period} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Receita líquida" value={formatBRL(r.netRevenueCents)} sub={`${r.orders} pedido(s) confirmados`} />
        <Stat label="Lucro bruto" value={formatBRL(r.grossProfitCents)} sub={`margem bruta ${pct(r.grossProfitCents) || '—'}`} />
        <Stat label="Resultado" value={formatBRL(r.resultCents)} tone={r.resultCents < 0 ? 'bad' : 'default'} sub={r.marginPct !== null ? `margem líquida ${r.marginPct.toLocaleString('pt-BR')}%` : 'sem receita no período'} />
        <Stat label="Caixa no período" value={formatBRL(r.cashInCents - r.cashOutCents)} tone={r.cashInCents - r.cashOutCents < 0 ? 'warn' : 'default'}
          sub={`entrou ${formatBRL(r.cashInCents)} · saiu ${formatBRL(r.cashOutCents)}`} />
      </div>
      <section className="card overflow-x-auto p-0">
        <table className="table">
          <thead><tr><th>{brDate(period.from)} a {brDate(period.to)}</th><th className="text-right">Valor</th><th className="text-right">% da receita líquida</th></tr></thead>
          <tbody>
            <Line label="Vendas de produtos" v={r.grossCents} />
            <Line label="Frete cobrado" v={r.shippingCents} />
            <Line label="(−) Descontos" v={-r.discountsCents} pct={pct(r.discountsCents)} sub />
            <Line label="(−) Pedidos frustrados (não pagos)" v={-r.frustratedCents} pct={pct(r.frustratedCents)} sub />
            <Line label="(−) Devolvidos sem pagamento" v={-r.returnedCents} pct={pct(r.returnedCents)} sub />
            <Line label="(−) Reembolsos" v={-r.refundedCents} pct={pct(r.refundedCents)} sub />
            <Line label="= Receita líquida" v={r.netRevenueCents} pct={r.netRevenueCents > 0 ? '100%' : ''} total />
            <Line label="(−) Custo das mercadorias vendidas" v={-r.cogsCents} pct={pct(r.cogsCents)} sub />
            <Line label="= Lucro bruto" v={r.grossProfitCents} pct={pct(r.grossProfitCents)} total />
            <Line label={`(−) Frete pago nos pedidos${r.freightMissing > 0 ? ` (${r.freightMissing} sem valor informado)` : ''}`} v={-r.freightCostCents} pct={pct(r.freightCostCents)} sub />
            {r.handlingCostCents > 0 && <Line label="(−) Logística da 123log (separação e despacho)" v={-r.handlingCostCents} pct={pct(r.handlingCostCents)} sub />}
            <Line label="(−) Comissões de vendas" v={-r.commissionsCents} pct={pct(r.commissionsCents)} sub />
            {expenses.map(([k, v]) => <Line key={k} label={`(−) ${PAYABLE_CATEGORY[k] ?? k}`} v={-v} pct={pct(v)} sub />)}
            {expenses.length === 0 && <tr><td colSpan={3} className="text-xs text-forest-400">Nenhuma despesa lançada com competência neste período (Despesas).</td></tr>}
            <Line label="= Resultado do período" v={r.resultCents} pct={pct(r.resultCents)} total strong />
          </tbody>
        </table>
      </section>
      <p className="text-xs text-forest-400">
        Comissões calculadas sobre pedidos recebidos no período, pelos planos vigentes (as contas da categoria &quot;Comissões pagas&quot;, {formatBRL(r.commissionPayablesCents)} no período, são o pagamento delas e não entram de novo).
        O frete pago é o informado em cada pedido: não lance o mesmo frete de novo em Despesas. Anúncios vêm das contas conectadas; salário, ferramentas e impostos, dos valores definidos em Relatórios › Custos e lucro (sem valor definido, das Despesas). O custo do produto fica registrado no item no momento do pedido; pedidos anteriores a esta versão usam o custo cadastrado quando ela foi instalada.
      </p>
    </div>
  );
}

function Line({ label, v, pct, sub, total, strong }: { label: string; v: number; pct?: string; sub?: boolean; total?: boolean; strong?: boolean }) {
  return (
    <tr className={total ? 'bg-forest-50/50' : ''}>
      <td className={`${sub ? 'pl-6 text-forest-600' : ''} ${total ? 'font-bold text-forest-900' : ''}`}>{label}</td>
      <td className={`text-right tabular-nums ${total ? 'font-bold' : ''} ${strong ? 'text-lg' : ''} ${v < 0 && total ? 'text-red-600' : ''}`}>{formatBRL(v)}</td>
      <td className="text-right text-xs tabular-nums text-forest-400">{pct ?? ''}</td>
    </tr>
  );
}
