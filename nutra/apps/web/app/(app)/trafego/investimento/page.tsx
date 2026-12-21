import Link from 'next/link';
import { listAdSpend, listCampaigns } from '@nutra/domain';
import { businessDate, formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate } from '@/lib/period';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Tone } from '@/components/ui/status-badge';
import { recordAdSpendAction } from '../actions';
import { MarketingNav } from '../nav';

export const metadata = { title: 'Investimento em anúncios' };
const SOURCE: Record<string, string> = { manual: 'Lançado', meta_api: 'Meta Ads', google_api: 'Google Ads' };

export default async function Page({ searchParams }: { searchParams: Promise<{ campanha?: string }> }) {
  const ctx = await requirePermission('marketing.read');
  const sp = await searchParams;
  const canManage = ctx.permissions.has('marketing.manage');
  const [campaigns, rows] = await asCurrentUser(async (tx) => {
    const cs = await listCampaigns(tx, ctx.org.organizationId);
    const sel = cs.find((c) => c.id === sp.campanha)?.id;
    return [cs, await listAdSpend(tx, ctx.org.organizationId, { campaignId: sel, limit: 120 })] as const;
  });
  const today = businessDate();
  const paid = campaigns.filter((c) => c.status !== 'archived');
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Marketing" title="Investimento"
        description="Quanto foi gasto em anúncios por dia e campanha. Lançar de novo o mesmo dia substitui o valor. Contas da Meta e do Google conectadas em Conexões trazem o valor sozinhas; no relatório, o importado substitui o lançado à mão no mesmo dia e campanha." />
      <MarketingNav current="/trafego/investimento" permissions={ctx.permissions} />

      {canManage && (paid.length === 0 ? (
        <EmptyState title="Crie uma campanha primeiro" text="O investimento é lançado por campanha."><Link href="/trafego/campanhas" className="btn mt-4 inline-flex">Campanhas</Link></EmptyState>
      ) : (
        <section className="card">
          <h2 className="font-bold text-forest-900">Lançar investimento do dia</h2>
          <ActionForm action={recordAdSpendAction} submit="Lançar" className="mt-4 grid items-end gap-3 sm:grid-cols-6">
            <label className="label sm:col-span-2">Campanha<select name="campaignId" required defaultValue={sp.campanha} className="input mt-1">
              {paid.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label className="label">Dia<input type="date" name="day" required defaultValue={today} max={today} className="input mt-1" /></label>
            <label className="label">Valor (R$)<input name="spendCents" required inputMode="decimal" placeholder="0,00" className="input mt-1" /></label>
            <label className="label">Impressões<input name="impressions" inputMode="numeric" placeholder="Opcional" className="input mt-1" /></label>
            <label className="label">Cliques<input name="clicks" inputMode="numeric" placeholder="Opcional" className="input mt-1" /></label>
            <label className="label sm:col-span-6">Observação<input name="note" maxLength={300} placeholder="Opcional" className="input mt-1" /></label>
          </ActionForm>
        </section>
      ))}

      <form className="flex flex-wrap items-end gap-2">
        <label className="label">Campanha<select name="campanha" defaultValue={sp.campanha ?? ''} className="input mt-1">
          <option value="">Todas</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <button className="btn-secondary">Filtrar</button>
      </form>

      {rows.length === 0 ? <EmptyState title="Nenhum investimento lançado" text="Os lançamentos aparecem aqui, do mais recente para o mais antigo." /> : (
        <section className="card overflow-x-auto p-0">
          <table className="table-cards w-full min-w-[640px] text-sm">
            <thead className="bg-forest-50/60 text-left text-xs uppercase tracking-wide text-forest-400">
              <tr><th className="px-4 py-3">Dia</th><th className="px-3 py-3">Campanha</th><th className="px-3 py-3 text-right">Valor</th>
                <th className="px-3 py-3 text-right">Impressões</th><th className="px-3 py-3 text-right">Cliques</th><th className="px-4 py-3">Origem</th></tr>
            </thead>
            <tbody className="divide-y divide-forest-50">{rows.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-2.5 tabular-nums">{brDate(r.day)}</td>
                <td className="px-3 py-2.5"><span className="font-semibold text-forest-900">{r.campaignName}</span>{r.note && <span className="block text-xs text-forest-400">{r.note}</span>}</td>
                <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{formatBRL(r.spendCents)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{r.impressions ?? '—'}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{r.clicks ?? '—'}</td>
                <td className="px-4 py-2.5"><Tone tone={r.source === 'manual' ? 'muted' : 'info'}>{SOURCE[r.source] ?? r.source}</Tone></td>
              </tr>))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
