import type { Tx } from '@nutra/database';
import { requirePermission } from './access';
import { guard } from './errors';

export interface AiStatus { status: string; model: string | null; lastTestedAt: Date | null; lastError: string | null }

export async function aiStatus(tx: Tx, org: string): Promise<AiStatus> {
  const { rows } = await tx.query(`select status, config, last_tested_at, last_error from public.integration_connections where organization_id = $1 and provider = 'ai'`, [org]);
  const r = rows[0];
  return { status: r?.status ?? 'awaiting_credentials', model: (r?.config as Record<string, string> | undefined)?.model ?? null, lastTestedAt: r?.last_tested_at ?? null, lastError: r?.last_error ?? null };
}

export async function aiMarkTested(tx: Tx, org: string, model: string): Promise<void> {
  await requirePermission(tx, org, 'ai.manage');
  await guard(tx.query('select public.ai_mark_tested($1,$2)', [org, model]));
}

export async function aiSetEnabled(tx: Tx, org: string, enabled: boolean): Promise<void> {
  await requirePermission(tx, org, 'ai.manage');
  await guard(tx.query('select public.ai_set_enabled($1,$2)', [org, enabled]));
}
