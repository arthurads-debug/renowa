import { goalProgress, listActiveMembers, listAwards } from '@nutra/domain';
import { formatBRL, formatDateTime } from '@nutra/shared';
import { appContext, asCurrentUser } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { TeamNav } from '../nav';
import { grantAwardAction } from '../actions';

export const metadata = { title: 'Premiações' };

export default async function Page() {
  const ctx = await appContext();
  const org = ctx.org.organizationId;
  const canManage = ctx.permissions.has('goals.manage');
  const [awards, members, goals] = await asCurrentUser((tx) => Promise.all([
    listAwards(tx, org), canManage ? listActiveMembers(tx, org) : Promise.resolve([]), canManage ? goalProgress(tx, org) : Promise.resolve([]),
  ]));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Equipe" title="Premiações" description={canManage ? 'Reconheça conquistas. Quem recebe é avisado nas notificações.' : 'Suas premiações e as da equipe que você pode ver.'}>
        <TeamNav current="/equipe/premiacoes" perms={ctx.permissions} />
      </PageHeader>
      {canManage && (
        <details className="card group">
          <summary className="flex cursor-pointer list-none items-center justify-between font-bold text-forest-900">Conceder premiação <span className="text-leaf-500 transition group-open:rotate-45">＋</span></summary>
          <ActionForm action={grantAwardAction} submit="Conceder" reset className="mt-4 grid gap-3 sm:grid-cols-6">
            <label className="label sm:col-span-3">Colaborador<select name="userId" required className="input mt-1">{members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>
            <label className="label sm:col-span-3">Título<input name="title" required minLength={2} placeholder="Ex.: Vendedor do mês" className="input mt-1" /></label>
            <label className="label sm:col-span-2">Valor (R$, opcional)<input name="valueCents" inputMode="decimal" className="input mt-1" /></label>
            <label className="label sm:col-span-4">Meta relacionada<select name="goalId" defaultValue="" className="input mt-1"><option value="">Nenhuma</option>{goals.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
            <label className="label sm:col-span-6">Descrição<input name="description" className="input mt-1" /></label>
          </ActionForm>
        </details>
      )}
      {awards.length === 0 ? <EmptyState title="Nenhuma premiação ainda" /> : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{awards.map((a) => (
          <li key={a.id} className="card relative overflow-hidden">
            <span className="absolute -right-6 -top-6 h-24 w-24 rounded-full bg-gradient-to-br from-lime-200 to-lime-400 opacity-40 blur-xl" />
            <p className="text-3xl">🏆</p>
            <p className="mt-2 font-bold text-forest-900">{a.title}</p>
            <p className="text-sm text-forest-600">{a.userName}</p>
            {a.description && <p className="mt-1 text-sm text-forest-400">{a.description}</p>}
            {a.valueCents !== null && <p className="mt-2 text-lg font-extrabold text-leaf-600">{formatBRL(a.valueCents)}</p>}
            <p className="mt-2 text-xs text-forest-400">{formatDateTime(a.grantedAt)}{a.goalName ? ` · meta ${a.goalName}` : ''}{a.grantedByName ? ` · por ${a.grantedByName}` : ''}</p>
          </li>))}
        </ul>
      )}
    </div>
  );
}
