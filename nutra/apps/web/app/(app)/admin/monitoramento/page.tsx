import { monitoringSummary } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { CountUp } from '@/components/ui/count-up';
import { Icon } from '@/components/ui/icons';
import { Spotlight } from '@/components/ui/spotlight';
import { asCurrentUser, requirePermission } from '@/lib/session';

export default async function Page() {
  const ctx = await requirePermission('monitoring.read');
  const m = await asCurrentUser((tx) => monitoringSummary(tx, ctx.org.organizationId));
  return (
    <div className="space-y-4">
      <header><p className="page-eyebrow">Administração</p><h1 className="page-title mt-1">Monitoramento</h1></header>
      <div className="grid gap-4 sm:grid-cols-3">
        {[
          { label: 'Eventos aguardando publicação', value: m.outboxPending, icon: 'pulse', warn: m.outboxPending > 0,
            sub: m.outboxOldestPendingSeconds !== null ? `mais antigo há ${m.outboxOldestPendingSeconds}s` : 'fila vazia' },
          { label: 'Fila de falhas (DLQ)', value: m.deadLetters, icon: 'shield', danger: m.deadLetters > 0, sub: m.deadLetters ? 'requer atenção' : 'sem falhas' },
          { label: 'Workers ativos', value: m.workers.filter((w) => !w.stale).length, icon: 'plug', sub: `${m.workers.length} registrados` },
        ].map((k) => (
          <Spotlight key={k.label} className="card overflow-hidden">
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm text-forest-400">{k.label}</p>
              <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${k.danger ? 'bg-red-100 text-red-600' : k.warn ? 'bg-amber-100 text-amber-700' : 'bg-gradient-to-br from-lime-200 to-lime-400 text-forest-800 shadow-glow'}`}><Icon name={k.icon} /></span>
            </div>
            <p className={`mt-4 text-5xl font-extrabold ${k.danger ? 'text-red-600' : 'text-forest-900'}`} style={{ fontStretch: '115%' }}><CountUp value={k.value} /></p>
            <p className="mt-1 text-xs text-forest-400">{k.sub}</p>
          </Spotlight>
        ))}
      </div>
      <div className="card">
        <h2 className="mb-2 text-lg font-bold text-forest-900">Workers</h2>
        {m.workers.length === 0 ? <p className="text-sm text-amber-700">Nenhum worker registrou sinal de vida. Sem worker, eventos não são publicados (requer REDIS_URL).</p> : (
          <table className="table"><thead><tr><th>Worker</th><th>Tipo</th><th>Último sinal</th><th>Estado</th></tr></thead>
            <tbody>{m.workers.map((w) => <tr key={w.workerId}><td className="text-xs">{w.workerId}</td><td>{w.kind}</td><td className="text-xs">{formatDateTime(w.lastSeenAt)}</td><td>{w.stale ? 'Sem sinal' : 'Ativo'}</td></tr>)}</tbody></table>)}
      </div>
    </div>
  );
}
