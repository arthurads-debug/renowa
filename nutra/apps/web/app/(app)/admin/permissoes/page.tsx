import { listMembers } from '@nutra/domain';
import { ALL_PERMISSIONS, PERMISSIONS, ROLES, ROLE_KEYS, canAssignRole } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { formatDateTime } from '@nutra/shared';
import { AddMember, MemberRow } from './forms';

export default async function Page() {
  const ctx = await requirePermission('permissions.read');
  const members = await asCurrentUser((tx) => listMembers(tx, ctx.org.organizationId));
  const canManage = ctx.permissions.has('permissions.manage');
  const assignable = ROLE_KEYS.filter((r) => canAssignRole(ctx.org.role, r)).map((k) => ({ key: k, name: ROLES[k].name }));
  return (
    <div className="space-y-6">
      <header><p className="page-eyebrow">Administração</p><h1 className="page-title mt-1">Permissões</h1></header>
      {canManage && <div className="card"><h2 className="mb-3 text-lg font-bold text-forest-900">Adicionar membro</h2><AddMember roles={assignable} /></div>}
      <div className="card overflow-x-auto">
        <h2 className="mb-3 text-lg font-bold text-forest-900">Membros ({members.length})</h2>
        <table className="table">
          <thead><tr><th>Pessoa</th><th>Cargo</th><th>Situação</th><th>Desde</th><th>Ações</th></tr></thead>
          <tbody>{members.map((m) => (
            <tr key={m.membershipId}>
              <td>{m.fullName ?? '—'}<div className="text-xs text-forest-400">{m.email}</div></td>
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
