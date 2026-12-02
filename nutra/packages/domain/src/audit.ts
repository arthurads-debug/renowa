import type { Tx } from '@nutra/database';
import { auditFilter } from '@nutra/validation';
import { requirePermission } from './access';

export interface AuditEntry { id: number; action: string; entityType: string; entityId: string | null; actorUserId: string | null; actorEmail: string | null; actorKind: string; before: unknown; after: unknown; occurredAt: Date; hash: string }

export async function listAudit(tx: Tx, orgId: string, raw: unknown = {}): Promise<AuditEntry[]> {
  const f = auditFilter.parse(raw);
  await requirePermission(tx, orgId, 'audit.read');
  const { rows } = await tx.query(`
    select a.id, a.action, a.entity_type, a.entity_id, a.actor_user_id, p.email as actor_email, a.actor_kind, a.before, a.after, a.occurred_at, a.hash
      from public.audit_logs a left join public.profiles p on p.id = a.actor_user_id
     where a.organization_id = $1
       and ($2::text is null or a.entity_type = $2)
       and ($3::text is null or a.action = $3)
       and ($4::uuid is null or a.actor_user_id = $4)
       and ($5::bigint is null or a.id < $5)
     order by a.id desc limit $6`, [orgId, f.entityType ?? null, f.action ?? null, f.actorUserId ?? null, f.before ?? null, f.limit]);
  return rows.map((r) => ({ id: Number(r.id), action: r.action, entityType: r.entity_type, entityId: r.entity_id, actorUserId: r.actor_user_id, actorEmail: r.actor_email, actorKind: r.actor_kind, before: r.before, after: r.after, occurredAt: r.occurred_at, hash: r.hash }));
}

export async function verifyAuditChain(tx: Tx, orgId: string): Promise<{ ok: boolean; checked: number; firstBrokenId: number | null }> {
  const { rows } = await tx.query('select * from public.audit_verify_chain($1)', [orgId]);
  const r = rows[0];
  return { ok: r.ok, checked: Number(r.checked), firstBrokenId: r.first_broken_id === null ? null : Number(r.first_broken_id) };
}
