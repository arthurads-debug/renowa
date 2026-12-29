import { salesMap, salesMapOrders, salesStates } from '@nutra/domain';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { addDays, brDate, periodFrom } from '@/lib/period';
import { PageHeader } from '@/components/ui/page-header';
import { PeriodForm } from '@/components/ui/period-form';
import { SalesMapView } from '@/components/map/sales-map-view';

export const metadata = { title: 'Mapa de vendas' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ p?: string; de?: string; ate?: string }> }) {
  const ctx = await requirePermission('reports.read');
  const sp = await searchParams;
  // padrão: hoje (o filtro de período mostra os mais antigos); no máximo 400 dias
  const period = periodFrom(sp, 'hoje');
  const to = period.to;
  const from = Date.parse(to) - Date.parse(period.from) > 400 * 86400000 ? addDays(to, -400) : period.from;
  const org = ctx.org.organizationId;
  const [data, sales, sold] = await asCurrentUser(async (tx) => [await salesMap(tx, org, { from, to }), await salesMapOrders(tx, org, { from, to }), await salesStates(tx, org)] as const);
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Painel" title="Mapa de vendas"
        description={`De onde saem os pedidos e onde estão os que não pagam. Pedidos confirmados de ${brDate(from)} a ${brDate(to)}, cada ponto é uma venda no endereço de entrega.`} />
      <PeriodForm from={from} to={to} preset={period.preset} />
      <SalesMapView data={data} sales={sales} sold={Object.keys(sold)} />
    </div>
  );
}
