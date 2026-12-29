import { firstPasswordPending, listInvitations, listMembers } from '@nutra/domain';
import { ALL_PERMISSIONS, PERMISSIONS, ROLES, ROLE_KEYS, canAssignRole } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { formatDateTime } from '@nutra/shared';
import { Avatar } from '@/components/ui/avatar';
import { AddMember, FirstPasswords, MemberRow, RevokeInvitation } from './forms';

export default async function Page() {
  const ctx = await requirePermission('permissions.read');
  const [members, invitations, waiting] = await asCurrentUser((tx) => Promise.all([
    listMembers(tx, ctx.org.organizationId), listInvitations(tx, ctx.org.organizationId), firstPasswordPending(tx, ctx.org.organizationId)]));
  const canManage = ctx.permissions.has('permissions.manage');
  const assignable = ROLE_KEYS.filter((r) => canAssignRole(ctx.org.role, r)).map((k) => ({ key: k, name: ROLES[k].name }));
  return (
    <div className="space-y-6">
      <header><p className="max-lg:hidden page-eyebrow">Administração</p><h1 className="max-lg:hidden page-title mt-1">Permissões</h1></header>
      {canManage && <div className="card"><h2 className="mb-1 text-lg font-bold text-forest-900">Convidar membro</h2>
        <p className="mb-3 text-sm text-forest-400">Se a pessoa já tem conta, entra na hora. Se não tem, o convite fica pendente e vira acesso quando ela criar a conta com este e-mail e entrar (o Nutra não envia e-mail de convite: envie o link de acesso você mesmo).</p>
        <AddMember roles={assignable} /></div>}
      <FirstPasswords people={members.filter((m) => waiting.has(m.membershipId)).map((m) => ({ id: m.membershipId, name: m.fullName, email: m.email, defined: waiting.get(m.membershipId) === true }))} />
      {invitations.length > 0 && (
        <div className="card overflow-x-auto">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Convites pendentes ({invitations.length})</h2>
          <table className="table">
            <thead><tr><th>E-mail</th><th>Cargo</th><th>Convidado por</th><th>Desde</th>{canManage && <th />}</tr></thead>
            <tbody>{invitations.map((i) => (
              <tr key={i.id}><td>{i.email}</td><td>{ROLES[i.role as keyof typeof ROLES]?.name ?? i.role}</td><td className="text-xs">{i.invitedBy ?? '—'}</td>
                <td className="whitespace-nowrap text-xs">{formatDateTime(i.createdAt)}</td>{canManage && <td><RevokeInvitation id={i.id} /></td>}</tr>))}
            </tbody>
          </table>
        </div>
      )}
      <div className="card overflow-x-auto">
        <h2 className="mb-3 text-lg font-bold text-forest-900">Membros ({members.length})</h2>
        <table className="table">
          <thead><tr><th>Pessoa</th><th>Cargo</th><th>Situação</th><th>Desde</th><th>Ações</th></tr></thead>
          <tbody>{members.map((m) => (
            <tr key={m.membershipId}>
              <td><div className="flex items-center gap-3"><Avatar userId={m.userId} name={m.fullName} email={m.email} photo={m.photo} className="h-9 w-9 rounded-xl text-[11px]" />
                <div className="min-w-0">{m.fullName ?? '—'}<div className="text-xs text-forest-400">{m.email}</div></div></div></td>
              <td>{ROLES[m.role as keyof typeof ROLES]?.name ?? m.role}</td>
              <td>{m.status === 'active' ? 'Ativo' : 'Suspenso'}</td>
              <td className="whitespace-nowrap text-xs">{formatDateTime(m.createdAt)}</td>
              <td><MemberRow membershipId={m.membershipId} role={m.role} status={m.status} roles={assignable}
                editable={canManage && m.userId !== ctx.user.id && canAssignRole(ctx.org.role, m.role as keyof typeof ROLES)} /></td>
            </tr>))}
          </tbody>
        </table>
      </div>
      <div className="card overflow-x-auto">
        <h2 className="mb-3 text-lg font-bold text-forest-900">Matriz de cargos × permissões</h2>
        <table className="table text-xs">
          <thead><tr><th>Permissão</th>{ROLE_KEYS.map((r) => <th key={r} className="whitespace-nowrap">{ROLES[r].name}</th>)}</tr></thead>
          <tbody>{ALL_PERMISSIONS.map((p) => (
            <tr key={p}><td title={p}>{PERMISSIONS[p][1]}</td>
              {ROLE_KEYS.map((r) => <td key={r} className="text-center">{(ROLES[r].permissions as readonly string[]).includes(p) ? '●' : ''}</td>)}</tr>))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
