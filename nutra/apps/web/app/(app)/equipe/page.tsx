import { listActiveMembers, teamPerformance, teamWhatsapp } from '@nutra/domain';
import { ROLES, formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { periodFrom } from '@/lib/period';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { saveWhatsappAction } from '../notificacoes/actions';
import { TeamNav } from './nav';

const fmtPhone = (d: string | null | undefined) => { const m = d ? /^55(\d{2})(\d{4,5})(\d{4})$/.exec(d) : null; return m ? `(${m[1]}) ${m[2]}-${m[3]}` : d ?? ''; };

export const metadata = { title: 'Colaboradores' };

export default async function Page() {
  const ctx = await requirePermission('team.read');
  const org = ctx.org.organizationId;
  const period = periodFrom({}, 'mes'); // sem filtro nesta tela: desempenho do mês
  const canManage = ctx.permissions.has('team.manage');
  const [members, perf, phones] = await asCurrentUser((tx) => Promise.all([listActiveMembers(tx, org), teamPerformance(tx, org, period),
    canManage ? teamWhatsapp(tx, org) : Promise.resolve(new Map<string, string | null>())]));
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
            <dl className="mt-4 grid grid-cols-[1fr_1.7fr_1fr] gap-2 text-center">
              <div className="rounded-xl bg-forest-50 p-2"><dt className="text-[10px] uppercase text-forest-400">Pedidos</dt><dd className="font-bold text-forest-900">{p?.ordersConfirmed ?? 0}</dd></div>
              <div className="rounded-xl bg-forest-50 p-2"><dt className="text-[10px] uppercase text-forest-400">Vendido</dt><dd className="whitespace-nowrap text-sm font-bold text-forest-900 max-sm:text-[13px] max-sm:leading-5">{formatBRL(p?.confirmedCents ?? 0)}</dd></div>
              <div className="rounded-xl bg-forest-50 p-2"><dt className="text-[10px] uppercase text-forest-400">Tarefas</dt><dd className="font-bold text-forest-900">{p?.tasksOpen ?? 0}</dd></div>
            </dl>
            {canManage && (
              <ActionForm action={saveWhatsappAction} submit="Salvar" submitClass="btn-secondary text-xs" className="mt-3 flex items-end gap-2">
                <input type="hidden" name="userId" value={m.userId} />
                <label className="label flex-1 text-xs">WhatsApp
                  <input name="whatsapp" inputMode="tel" defaultValue={fmtPhone(phones.get(m.userId))} placeholder="(11) 98765-4321" className="input mt-1 py-1.5 text-sm" /></label>
              </ActionForm>)}
          </li>);
      })}</ul>
    </div>
  );
}
