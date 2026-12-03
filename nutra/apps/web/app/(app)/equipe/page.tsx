import { listActiveMembers, teamPerformance } from '@nutra/domain';
import { ROLES, formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { periodFrom } from '@/lib/period';
import { PageHeader } from '@/components/ui/page-header';
import { TeamNav } from './nav';

export const metadata = { title: 'Colaboradores' };

export default async function Page() {
  const ctx = await requirePermission('team.read');
  const org = ctx.org.organizationId;
  const period = periodFrom({});
  const [members, perf] = await asCurrentUser((tx) => Promise.all([listActiveMembers(tx, org), teamPerformance(tx, org, period)]));
  const byUser = new Map(perf.map((p) => [p.userId, p]));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Equipe" title="Colaboradores" description="Pessoas ativas na organização e o resultado de cada uma no mês. Para convidar ou mudar cargos, use Administração › Permissões.">
        <TeamNav current="/equipe" perms={ctx.permissions} />
      </PageHeader>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{members.map((m) => {
        const p = byUser.get(m.userId);
        return (
          <li key={m.userId} className="card">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-lime-200 to-leaf-400 font-bold text-forest-900">{m.name.slice(0, 2).toUpperCase()}</span>
              <div className="min-w-0"><p className="truncate font-semibold text-forest-900">{m.name}</p><p className="text-xs text-forest-400">{ROLES[m.role as keyof typeof ROLES]?.name ?? m.role}</p></div>
            </div>
            <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-forest-50 p-2"><dt className="text-[10px] uppercase text-forest-400">Pedidos</dt><dd className="font-bold text-forest-900">{p?.ordersConfirmed ?? 0}</dd></div>
              <div className="rounded-xl bg-forest-50 p-2"><dt className="text-[10px] uppercase text-forest-400">Vendido</dt><dd className="text-sm font-bold text-forest-900">{formatBRL(p?.confirmedCents ?? 0)}</dd></div>
              <div className="rounded-xl bg-forest-50 p-2"><dt className="text-[10px] uppercase text-forest-400">Tarefas</dt><dd className="font-bold text-forest-900">{p?.tasksOpen ?? 0}</dd></div>
            </dl>
          </li>);
      })}</ul>
    </div>
  );
}
