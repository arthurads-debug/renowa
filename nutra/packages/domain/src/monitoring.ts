import type { Tx } from '@nutra/database';
import { requirePermission } from './access';

export interface MonitoringSummary { outboxPending: number; outboxOldestPendingSeconds: number | null; deadLetters: number; workers: { workerId: string; kind: string; lastSeenAt: Date; stale: boolean }[] }

export async function monitoringSummary(tx: Tx, orgId: string): Promise<MonitoringSummary> {
  await requirePermission(tx, orgId, 'monitoring.read');
  const { rows } = await tx.query('select public.monitoring_summary($1) as s', [orgId]);
  const s = rows[0].s;
  return {
    outboxPending: s.outbox_pending, outboxOldestPendingSeconds: s.outbox_oldest_pending_seconds, deadLetters: s.dead_letters,
    workers: (s.workers ?? []).map((w: { worker_id: string; kind: string; last_seen_at: string; stale: boolean }) => ({ workerId: w.worker_id, kind: w.kind, lastSeenAt: new Date(w.last_seen_at), stale: w.stale })),
  };
}
