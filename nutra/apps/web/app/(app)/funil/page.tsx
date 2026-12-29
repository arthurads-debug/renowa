import Link from 'next/link';
import { salesFunnelCampaigns, salesFunnelReport } from '@nutra/domain';
import { formatBRL } from '@nutra/shared';
import { FunnelFlow } from '@/components/funnel/flow';
import { BottleneckCard, CampaignsCard, TrendCard, WhereCard } from '@/components/funnel/panels';
import { PageHeader } from '@/components/ui/page-header';
import { PeriodForm } from '@/components/ui/period-form';
import { brDate, periodFrom } from '@/lib/period';
import { asCurrentUser, requirePermission } from '@/lib/session';

export const metadata = { title: 'Funil de vendas' };

export default async function Page({ searchParams }: { searchParams: Promise<{ p?: string; de?: string; ate?: string }> }) {
  const ctx = await requirePermission('reports.read'); const org = ctx.org.organizationId;
  // abre no mês: em um dia só quase nada foi entregue ou pago ainda
  const period = periodFrom(await searchParams, 'mes'); const ads = ctx.permissions.has('marketing.read');
  const [f, camps] = await asCurrentUser(async (tx) => [await salesFunnelReport(tx, org, period, ads), ads ? await salesFunnelCampaigns(tx, org, period) : null] as const);
  const count = (k: string) => f.steps.find((s) => s.key === k)?.count ?? 0; const talks = count('talked');
  const per100 = talks > 0 && f.orders <= talks ? (f.orders / talks) * 100 : null;
  const hasAds = f.steps[0]!.key !== 'bought';
  const shown = camps?.rows.length ?? 0;
  return (
    <div className="space-y-4">
      <PageHeader eyebrow={`${brDate(period.from).slice(0, 5)} a ${brDate(period.to).slice(0, 5)} · comparado com ${brDate(f.prev.from).slice(0, 5)} a ${brDate(f.prev.to).slice(0, 5)}`} title="Funil de vendas"><div className="head-period"><PeriodForm {...period} /></div></PageHeader>
      <section className="m-hero fn-hero" aria-label="Funil">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="text-[33px] font-bold leading-[1.15] tracking-tight max-lg:text-[23px]">
            {per100 === null ? <>{f.orders === 0 ? 'Nenhum pedido confirmado ainda' : <><span className="text-[#CFF5A8]">{f.orders.toLocaleString('pt-BR')} {f.orders === 1 ? 'pedido' : 'pedidos'}</span> no período</>}</>
              : <>De cada 100 conversas, <span className="text-[#CFF5A8]">{per100 > 0 && per100 < 1 ? 'menos de 1 vira pedido' : `${Math.round(per100)} ${Math.round(per100) === 1 ? 'vira' : 'viram'} pedido`}</span></>}
          </h2>
          <p className="flex flex-wrap gap-1.5 text-[13px] font-semibold lg:pt-1">{per100 !== null && <span className="rounded-full bg-[#B8EC84] px-3 py-2 leading-none text-[#132B24]">{f.orders.toLocaleString('pt-BR')} {f.orders === 1 ? 'pedido' : 'pedidos'}</span>}<span className="rounded-full bg-white/[.13] px-3 py-2 leading-none">{formatBRL(f.soldCents)} vendidos</span></p>
        </div>
        <FunnelFlow f={f} />
      </section>
      <div className={`grid gap-4 ${f.trend ? 'lg:grid-cols-2' : ''}`}>
        <BottleneckCard f={f} can={(p) => ctx.permissions.has(p as never)} monthHref={period.preset === 'mes' ? undefined : '/funil'} />
        <TrendCard f={f} />
      </div>
      <div className={`grid gap-4 ${camps && hasAds ? 'xl:grid-cols-[minmax(0,.82fr)_minmax(0,1.18fr)]' : ''}`}>
        <WhereCard f={f} />
        {camps && hasAds && <CampaignsCard rows={camps.rows} more={camps.more} loose={camps.more === 0 && shown > 0 ? Math.max(0, f.orders - camps.rows.reduce((a, r) => a + r.orders, 0)) : 0} />}
      </div>
      <p className="px-1 text-[13px] text-forest-500">
        {hasAds ? 'Visualizações, cliques e conversas são dos anúncios; os pedidos são de todas as origens, pela data de confirmação. A largura do funil é ilustrativa.'
          : ads ? <>As etapas de anúncio aparecem quando há contas conectadas com dados no período. <Link href="/trafego/conexoes" className="font-semibold text-leaf-600">Ver contas</Link></> : 'Pedidos pela data de confirmação. A largura do funil é ilustrativa.'}
      </p>
    </div>
  );
}
