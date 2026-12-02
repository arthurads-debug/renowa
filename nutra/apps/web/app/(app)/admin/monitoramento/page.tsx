import { monitoringSummary } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';

export default async function Page() {
  const ctx = await requirePermission('monitoring.read');
  const m = await asCurrentUser((tx) => monitoringSummary(tx, ctx.org.organizationId));
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Monitoramento</h1>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card"><p className="text-sm text-slate-500">Eventos aguardando publicação</p><p className="text-2xl font-semibold">{m.outboxPending}</p>
          {m.outboxOldestPendingSeconds !== null && <p className="text-xs text-slate-500">mais antigo há {m.outboxOldestPendingSeconds}s</p>}</div>
        <div className="card"><p className="text-sm text-slate-500">Fila de falhas (DLQ)</p><p className={`text-2xl font-semibold ${m.deadLetters ? 'text-red-600' : ''}`}>{m.deadLetters}</p></div>
        <div className="card"><p className="text-sm text-slate-500">Workers ativos</p><p className="text-2xl font-semibold">{m.workers.filter((w) => !w.stale).length}</p></div>
      </div>
      <div className="card">
        <h2 className="mb-2 font-semibold">Workers</h2>
        {m.workers.length === 0 ? <p className="text-sm text-amber-700">Nenhum worker registrou sinal de vida. Sem worker, eventos não são publicados (requer REDIS_URL).</p> : (
          <table className="table"><thead><tr><th>Worker</th><th>Tipo</th><th>Último sinal</th><th>Estado</th></tr></thead>
            <tbody>{m.workers.map((w) => <tr key={w.workerId}><td className="text-xs">{w.workerId}</td><td>{w.kind}</td><td className="text-xs">{formatDateTime(w.lastSeenAt)}</td><td>{w.stale ? 'Sem sinal' : 'Ativo'}</td></tr>)}</tbody></table>)}
      </div>
    </div>
  );
}
