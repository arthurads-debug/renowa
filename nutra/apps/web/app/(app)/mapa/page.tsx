import { salesMap } from '@nutra/domain';
import { businessDate } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate } from '@/lib/period';
import { PageHeader } from '@/components/ui/page-header';
import { PeriodForm } from '@/components/ui/period-form';
import { SalesMapView } from '@/components/map/sales-map-view';

export const metadata = { title: 'Mapa de vendas' };
export const dynamic = 'force-dynamic';

const ok = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
const minus = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

export default async function Page({ searchParams }: { searchParams: Promise<{ de?: string; ate?: string }> }) {
  const ctx = await requirePermission('reports.read');
  const sp = await searchParams;
  // padrão: últimos 90 dias (o mapa precisa de volume para mostrar tendência por região)
  const today = businessDate();
  let to = ok(sp.ate) ?? today; let from = ok(sp.de) ?? minus(to, 89);
  if (from > to) [from, to] = [to, from];
  if (Date.parse(to) - Date.parse(from) > 400 * 86400000) from = minus(to, 400);
  const data = await asCurrentUser((tx) => salesMap(tx, ctx.org.organizationId, { from, to }));
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Painel" title="Mapa de vendas"
        description={`De onde saem os pedidos e onde estão os que não pagam. Pedidos confirmados e enviados de ${brDate(from)} a ${brDate(to)}, pelo CEP de entrega.`} />
      <PeriodForm from={from} to={to} />
      <SalesMapView data={data} />
    </div>
  );
}
