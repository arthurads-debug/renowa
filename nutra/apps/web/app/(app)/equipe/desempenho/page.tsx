import { teamPerformance } from '@nutra/domain';
import { ROLES, formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate, periodFrom } from '@/lib/period';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { PeriodForm } from '@/components/ui/period-form';
import { Progress } from '@/components/ui/bars';
import { TeamNav } from '../nav';

export const metadata = { title: 'Desempenho' };

export default async function Page({ searchParams }: { searchParams: Promise<{ p?: string; de?: string; ate?: string }> }) {
  const ctx = await requirePermission('team.read');
  const period = periodFrom(await searchParams);
  const rows = (await asCurrentUser((tx) => teamPerformance(tx, ctx.org.organizationId, period))).sort((a, b) => b.confirmedCents - a.confirmedCents);
  const top = Math.max(1, ...rows.map((r) => r.confirmedCents));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Equipe" title="Desempenho" description={`De ${brDate(period.from)} a ${brDate(period.to)}. Pedidos contam pela data de confirmação; recebido, pela data do recebimento.`}>
        <TeamNav current="/equipe/desempenho" perms={ctx.permissions} />
      </PageHeader>
      <PeriodForm {...period} />
      {rows.length === 0 ? <EmptyState title="Sem colaboradores ativos" /> : (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead><tr><th>#</th><th>Colaborador</th><th className="w-48">Vendido (confirmado)</th><th className="text-right">Pedidos</th><th className="text-right">Entregues</th><th className="text-right">Recebido</th><th className="text-right">Negócios ganhos</th><th className="text-right">Tarefas feitas / abertas</th></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={r.userId}>
                <td className="font-bold text-forest-300">{i + 1}</td>
                <td><p className="font-semibold text-forest-900">{r.userName}</p><p className="text-xs text-forest-400">{ROLES[r.role as keyof typeof ROLES]?.name ?? r.role}</p></td>
                <td><p className="text-sm font-semibold tabular-nums">{formatBRL(r.confirmedCents)}</p><Progress value={r.confirmedCents} max={top} /></td>
                <td className="text-right tabular-nums">{r.ordersConfirmed}</td>
                <td className="text-right tabular-nums">{r.ordersDelivered}</td>
                <td className="text-right tabular-nums">{formatBRL(r.receivedCents)}</td>
                <td className="text-right tabular-nums">{r.dealsWon}</td>
                <td className="text-right tabular-nums">{r.tasksDone} / {r.tasksOpen}</td>
              </tr>))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
