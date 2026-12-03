import type { Tx } from '@nutra/database';
import { isRoleKey, type Permission, type RoleKey } from '@nutra/shared';
import { forbidden } from './errors';

export interface MembershipSummary { membershipId: string; organizationId: string; organizationName: string; organizationSlug: string; role: RoleKey; status: string; isDemo: boolean }

export async function myMemberships(tx: Tx): Promise<MembershipSummary[]> {
  const { rows } = await tx.query(`
    select m.id, m.organization_id, o.name, o.slug, m.role_key, m.status, o.is_demo
      from public.memberships m join public.organizations o on o.id = m.organization_id
     where m.user_id = auth.uid() and m.status = 'active' order by o.name`);
  return rows.map((r) => ({ membershipId: r.id, organizationId: r.organization_id, organizationName: r.name, organizationSlug: r.slug, role: isRoleKey(r.role_key) ? r.role_key : 'tv', status: r.status, isDemo: r.is_demo === true }));
}

export async function myPermissions(tx: Tx, orgId: string): Promise<Set<string>> {
  const { rows } = await tx.query<{ p: string }>('select public.my_permissions($1) as p', [orgId]);
  return new Set(rows.map((r) => r.p));
}

/** Validação de permissão no backend (o banco aplica RLS como segunda barreira). */
export async function requirePermission(tx: Tx, orgId: string, perm: Permission): Promise<void> {
  const { rows } = await tx.query<{ ok: boolean }>('select private.has_permission($1, $2) as ok', [orgId, perm]);
  if (!rows[0]?.ok) throw forbidden();
}
