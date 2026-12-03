import { PROVIDERS, STATUS_LABEL, listIntegrations } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';

const STYLE = { awaiting_credentials: 'bg-amber-100 text-amber-800', connected: 'bg-brand-100 text-brand-800', error: 'bg-red-100 text-red-700', disabled: 'bg-forest-50 text-forest-500' } as const;

export default async function Page() {
  const ctx = await requirePermission('integrations.read');
  const rows = await asCurrentUser((tx) => listIntegrations(tx, ctx.org.organizationId));
  return (
    <div className="space-y-4">
      <header><p className="page-eyebrow">Administração</p><h1 className="page-title mt-1">Integrações</h1></header>
      <p className="text-sm text-forest-500">Uma integração só aparece como conectada depois de um teste real bem-sucedido feito pelo servidor. As telas de conexão chegam na fase indicada.</p>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Integração</th><th>Situação</th><th>Último teste</th><th>Fase</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.provider}>
              <td>{PROVIDERS[r.provider]?.label ?? r.provider}</td>
              <td><span className={`badge ${STYLE[r.status]}`}>{STATUS_LABEL[r.status]}</span>{r.last_error && <div className="text-xs text-red-600">{r.last_error}</div>}</td>
              <td className="text-xs">{r.last_tested_at ? formatDateTime(r.last_tested_at) : 'Nunca'}</td>
              <td>{PROVIDERS[r.provider]?.phase ?? '—'}</td>
            </tr>))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
