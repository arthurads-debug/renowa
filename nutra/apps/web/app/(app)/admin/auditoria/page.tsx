import Link from 'next/link';
import { listAudit, verifyAuditChain } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePermission('audit.read');
  const sp = await searchParams;
  const filter = { entityType: sp.entidade || undefined, before: sp.antes || undefined, limit: 50 };
  const [rows, chain] = await asCurrentUser(async (tx) => [await listAudit(tx, ctx.org.organizationId, filter), await verifyAuditChain(tx, ctx.org.organizationId)] as const);
  const next = rows.length === 50 ? rows[rows.length - 1]!.id : null;
  return (
    <div className="space-y-4">
      <header><p className="max-lg:hidden page-eyebrow">Administração</p><h1 className="max-lg:hidden page-title mt-1">Auditoria</h1></header>
      <div className={`card text-sm ${chain.ok ? 'border-brand-200' : 'border-red-300 bg-red-50'}`} data-testid="audit-chain">
        {chain.ok ? `Cadeia de integridade verificada: ${chain.checked} registros sem alteração.` : `ALERTA: cadeia de integridade quebrada no registro #${chain.firstBrokenId}.`}
      </div>
      <form className="flex gap-2">
        <select name="entidade" defaultValue={sp.entidade ?? ''} className="input w-60" aria-label="Entidade">
          <option value="">Todas as entidades</option>
          {['organizations', 'operations', 'memberships', 'integration_connections'].map((e) => <option key={e} value={e}>{e}</option>)}
        </select>
        <button className="btn-secondary">Filtrar</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>#</th><th>Quando (Belém)</th><th>Ator</th><th>Ação</th><th>Alterações</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <td className="text-xs text-forest-400">{r.id}</td>
              <td className="whitespace-nowrap text-xs">{formatDateTime(r.occurredAt)}</td>
              <td className="text-xs">{r.actorEmail ?? r.actorKind}</td>
              <td className="text-xs"><code>{r.action}</code></td>
              <td className="max-w-xl text-xs"><Diff before={r.before} after={r.after} /></td>
            </tr>))}
          </tbody>
        </table>
        {next && <Link className="btn-secondary mt-3" href={`?${new URLSearchParams({ ...(sp.entidade ? { entidade: sp.entidade } : {}), antes: String(next) })}`}>Mais antigos</Link>}
      </div>
    </div>
  );
}

function Diff({ before, after }: { before: unknown; after: unknown }) {
  const b = (before ?? {}) as Record<string, unknown>; const a = (after ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]) && !['created_at'].includes(k));
  if (!keys.length) return <span>—</span>;
  return <ul className="[overflow-wrap:anywhere] max-sm:clear-both max-sm:pt-1 max-sm:text-left">{keys.map((k) => <li key={k}><b>{k}</b>: {before ? <s className="text-red-600">{JSON.stringify(b[k])}</s> : null} {after ? <span className="text-brand-700">{JSON.stringify(a[k])}</span> : null}</li>)}</ul>;
}
