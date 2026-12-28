import Link from 'next/link';
import type { Attending, AttendingRow, AttendStage } from '@nutra/domain';
import { formatWa } from '@nutra/shared';
import { Tone } from '@/components/ui/status-badge';
import { ago } from './live';

const STAGE: Record<AttendStage, { tone: 'ok' | 'warn' | 'muted'; label: string }> = {
  attending: { tone: 'ok', label: 'Em atendimento' }, waiting: { tone: 'warn', label: 'Esperando atendente' }, ended: { tone: 'muted', label: 'Fim do funil' },
};
/** Selo do cliente que passou pelo funil da ZiveChatz. */
export function StageBadge({ stage }: { stage: AttendStage | null }) {
  return stage && <Tone tone={STAGE[stage].tone}>{STAGE[stage].label}</Tone>;
}

const detail = (r: AttendingRow, now: string) => {
  if (r.stage === 'waiting') return `terminou o funil ${ago(r.since.toISOString(), now)} e respondeu`;
  const at = ago(r.lastMessageAt.toISOString(), now);
  return r.clientWaits ? `cliente escreveu ${at}` : `atendente respondeu ${at}`;
};

/** Tempo real: clientes que terminaram o funil e estão com a atendente. */
export function AttendingPanel({ data, now }: { data: Attending; now: string }) {
  const one = data.attending === 1;
  return (
    <section className="card" aria-labelledby="em-atendimento">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="em-atendimento" className="flex items-center gap-2 text-lg font-bold text-forest-900">
            {data.attending > 0 && <span aria-hidden className="relative flex h-2.5 w-2.5"><span className="absolute inset-0 animate-ping rounded-full bg-leaf-500 opacity-60" /><span className="relative h-2.5 w-2.5 rounded-full bg-leaf-500" /></span>}
            Em atendimento agora</h2>
          <p className="text-sm text-forest-500">Terminaram o funil da ZiveChatz e a atendente já respondeu. Saem daqui quando compram ou após 24 h sem mensagem.</p>
        </div>
        <Link href="/atendimentos?caixa=attending" className="text-xs font-semibold text-leaf-700 hover:text-forest-900">Ver em Atendimentos →</Link>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {([['Em atendimento', data.attending, one ? 'cliente com a atendente' : 'clientes com a atendente', ''], ['Esperando resposta', data.clientWaits, 'destes, o cliente falou por último', data.clientWaits ? 'text-amber-700' : ''],
          ['Sem atendimento', data.waiting, 'responderam ao fim do funil', data.waiting ? 'text-red-600' : ''], ['Não responderam', data.ended, 'chegaram ao fim e pararam', '']] as const).map(([label, v, sub, tone]) => (
          <div key={label} className="rounded-2xl bg-forest-50/70 p-3"><dt className="text-[13px] text-forest-500">{label}</dt><dd className={`text-2xl font-bold tabular-nums ${tone || 'text-forest-900'}`}>{v}</dd><dd className="text-xs text-forest-500">{sub}</dd></div>))}
      </dl>
      {data.rows.length === 0 ? <p className="mt-4 text-sm text-forest-500">Ninguém em atendimento nas últimas 24 horas.</p> : (
        <ul className="mt-3 max-h-[420px] divide-y divide-forest-100 overflow-y-auto pr-1">
          {data.rows.map((r) => (
            <li key={r.id}><Link href={`/atendimentos/${r.id}`} className="flex min-h-[56px] items-center gap-3 py-2 hover:bg-forest-50/50">
              <span className="on-lime grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-lime-200 to-lime-400 text-sm font-bold text-forest-800">{(r.name ?? '?').charAt(0).toUpperCase()}</span>
              <span className="min-w-0 flex-1"><b className="block truncate text-sm text-forest-900">{r.name ?? formatWa(r.waId)}</b><span className="block text-xs text-forest-500">{detail(r, now)}</span></span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                {r.stage === 'attending' && r.clientWaits ? <Tone tone="warn">Esperando resposta</Tone> : <StageBadge stage={r.stage} />}
                {r.stage === 'attending' && <span className="text-xs text-forest-500">{r.assigneeName?.split(' ')[0]} · começou {ago(r.since.toISOString(), now)}</span>}
              </span>
            </Link></li>))}
        </ul>
      )}
    </section>
  );
}
