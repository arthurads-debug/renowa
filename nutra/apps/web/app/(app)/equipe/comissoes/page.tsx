import { commissionReport, listActiveMembers, listCommissionPlans } from '@nutra/domain';
import { businessDate, formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate, periodFrom } from '@/lib/period';
import { EmptyState, PageHeader, Stat } from '@/components/ui/page-header';
import { PeriodForm } from '@/components/ui/period-form';
import { ActionForm } from '@/components/ui/action-form';
import { Tone } from '@/components/ui/status-badge';
import { TeamNav } from '../nav';
import { addVersionAction, createPlanAction, planActiveAction } from '../actions';

export const metadata = { title: 'Comissões' };
const pct = (bp: number) => `${(bp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;

export default async function Page({ searchParams }: { searchParams: Promise<{ p?: string; de?: string; ate?: string }> }) {
  const ctx = await requirePermission('commissions.read');
  const period = periodFrom(await searchParams);
  const org = ctx.org.organizationId;
  const canManage = ctx.permissions.has('commissions.manage');
  const [report, plans, members] = await asCurrentUser((tx) => Promise.all([
    commissionReport(tx, org, period), listCommissionPlans(tx, org), canManage ? listActiveMembers(tx, org) : Promise.resolve([]),
  ]));
  const totals = report.reduce((a, r) => ({ base: a.base + r.baseCents, com: a.com + r.commissionCents }), { base: 0, com: 0 });
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Equipe" title="Comissões" description="Calculadas no banco sobre pedidos recebidos no período, com a taxa vigente na data do recebimento. Taxas antigas nunca são alteradas: uma nova taxa vale a partir da data informada.">
        <TeamNav current="/equipe/comissoes" perms={ctx.permissions} />
      </PageHeader>
      <PeriodForm {...period} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Base (recebido)" value={formatBRL(totals.base)} sub={`${brDate(period.from)} – ${brDate(period.to)}`} />
        <Stat label="Comissões" value={formatBRL(totals.com)} />
        <Stat label="Pessoas" value={report.length} sub={ctx.permissions.has('team.read') || canManage ? 'toda a equipe' : 'apenas você'} />
      </div>
      {report.length === 0 ? <EmptyState title="Nada a comissionar no período" text="Só entram pedidos com recebimento registrado." /> : (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead><tr><th>Colaborador</th><th className="text-right">Pedidos recebidos</th><th className="text-right">Base</th><th className="text-right">Comissão</th></tr></thead>
            <tbody>{report.map((r) => (
              <tr key={r.userId}><td className="font-semibold text-forest-900">{r.userName}</td><td className="text-right tabular-nums">{r.ordersCount}</td>
                <td className="text-right tabular-nums">{formatBRL(r.baseCents)}</td><td className="text-right font-bold tabular-nums text-leaf-600">{formatBRL(r.commissionCents)}</td></tr>))}
            </tbody>
          </table>
        </div>
      )}
      <section className="card">
        <h2 className="mb-1 text-lg font-bold text-forest-900">Planos de comissão</h2>
        <p className="mb-4 text-sm text-forest-400">Um plano individual tem prioridade sobre o plano padrão (sem colaborador).</p>
        {plans.length === 0 && <p className="text-sm text-forest-400">Nenhum plano configurado.</p>}
        <ul className="grid gap-3 md:grid-cols-2">{plans.map((p) => (
          <li key={p.id} className={`rounded-2xl border border-forest-100 p-4 ${p.active ? '' : 'opacity-60'}`}>
            <div className="flex items-start justify-between gap-2">
              <div><p className="font-semibold text-forest-900">{p.name}</p><p className="text-xs text-forest-400">{p.userName ?? 'Padrão da equipe'}</p></div>
              {p.active ? <Tone tone="ok">Ativo</Tone> : <Tone tone="muted">Inativo</Tone>}
            </div>
            <ul className="mt-3 space-y-1 text-sm">{p.versions.length === 0 ? <li className="text-amber-700">Sem taxa: adicione uma para começar a valer.</li> :
              p.versions.map((v, i) => <li key={v.id} className={i === 0 ? 'font-semibold text-forest-900' : 'text-forest-400'}>{pct(v.rateBp)} a partir de {brDate(v.effectiveFrom)}</li>)}
            </ul>
            {canManage && (
              <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-forest-100 pt-3">
                <ActionForm action={addVersionAction} submit="Nova taxa" submitClass="btn-secondary" reset inline>
                  <input type="hidden" name="planId" value={p.id} />
                  <input name="ratePercent" required placeholder="% ex.: 5" className="input w-24" aria-label="Taxa (%)" />
                  <input type="date" name="effectiveFrom" required defaultValue={businessDate()} className="input w-40" aria-label="Vale a partir de" />
                </ActionForm>
                <ActionForm action={planActiveAction} submit={p.active ? 'Desativar' : 'Ativar'} submitClass="max-lg:-my-2 max-lg:py-3 text-xs font-semibold text-forest-400 hover:underline" inline>
                  <input type="hidden" name="planId" value={p.id} /><input type="hidden" name="active" value={p.active ? '0' : '1'} />
                </ActionForm>
              </div>
            )}
          </li>))}
        </ul>
        {canManage && (
          <ActionForm action={createPlanAction} submit="Criar plano" reset className="mt-4 flex flex-wrap items-end gap-2 border-t border-forest-100 pt-4">
            <label className="label">Nome<input name="name" required minLength={2} className="input mt-1" /></label>
            <label className="label">Colaborador<select name="userId" defaultValue="" className="input mt-1"><option value="">Padrão da equipe</option>{members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>
          </ActionForm>
        )}
      </section>
    </div>
  );
}
