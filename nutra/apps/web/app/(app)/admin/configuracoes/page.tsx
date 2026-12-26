import { getOrganization, listOperations } from '@nutra/domain';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { NewOperation, OrgForm, ToggleOperation } from './forms';

export default async function Page() {
  const ctx = await requirePermission('settings.manage');
  const [org, ops] = await asCurrentUser(async (tx) => [await getOrganization(tx, ctx.org.organizationId), await listOperations(tx, ctx.org.organizationId)] as const);
  return (
    <div className="space-y-6">
      <header><p className="max-lg:hidden page-eyebrow">Administração</p><h1 className="max-lg:hidden page-title mt-1">Configurações</h1></header>
      <div className="card"><h2 className="mb-3 text-lg font-bold text-forest-900">Organização</h2><OrgForm name={org.name} timezone={org.timezone} />
        <p className="mt-2 text-xs text-forest-400">Identificador: {org.slug}. Datas são gravadas em UTC e exibidas no fuso da organização.</p></div>
      <div className="card space-y-4">
        <h2 className="text-lg font-bold text-forest-900">Operações</h2>
        <table className="table"><thead><tr><th>Nome</th><th>Identificador</th><th>Situação</th><th></th></tr></thead>
          <tbody>{ops.map((o) => <tr key={o.id}><td>{o.name}</td><td>{o.slug}</td><td>{o.active ? 'Ativa' : 'Inativa'}</td><td><ToggleOperation id={o.id} active={o.active} /></td></tr>)}</tbody></table>
        <NewOperation />
      </div>
    </div>
  );
}
