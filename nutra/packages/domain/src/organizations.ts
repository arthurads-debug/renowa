import type { Tx } from '@nutra/database';
import { addMemberInput, changeRoleInput, createOperationInput, createOrganizationInput, firstPasswordInput, memberStatusInput, updateOrganizationInput, uuid } from '@nutra/validation';
import { requirePermission } from './access';
import { DomainError, guard } from './errors';

export async function createOrganization(tx: Tx, raw: unknown): Promise<string> {
  const input = createOrganizationInput.parse(raw);
  const { rows } = await guard(tx.query<{ id: string }>('select public.create_organization($1, $2) as id', [input.name, input.slug]));
  return rows[0]!.id;
}

export async function getOrganization(tx: Tx, orgId: string) {
  const { rows } = await tx.query('select id, name, slug, timezone, created_at from public.organizations where id = $1', [orgId]);
  if (!rows[0]) throw new DomainError('not_found', 'Organização não encontrada.');
  return rows[0] as { id: string; name: string; slug: string; timezone: string; created_at: Date };
}

export async function updateOrganization(tx: Tx, orgId: string, raw: unknown): Promise<void> {
  const input = updateOrganizationInput.parse(raw);
  await requirePermission(tx, orgId, 'settings.manage');
  await guard(tx.query('update public.organizations set name = $2, timezone = $3 where id = $1', [orgId, input.name, input.timezone]));
}

export async function listOperations(tx: Tx, orgId: string) {
  const { rows } = await tx.query('select id, name, slug, active, created_at from public.operations where organization_id = $1 order by created_at', [orgId]);
  return rows as { id: string; name: string; slug: string; active: boolean; created_at: Date }[];
}

export async function createOperation(tx: Tx, orgId: string, raw: unknown): Promise<string> {
  const input = createOperationInput.parse(raw);
  await requirePermission(tx, orgId, 'settings.manage');
  const { rows } = await guard(tx.query<{ id: string }>('insert into public.operations (organization_id, name, slug) values ($1, $2, $3) returning id', [orgId, input.name, input.slug]));
  return rows[0]!.id;
}

export async function setOperationActive(tx: Tx, orgId: string, operationId: string, active: boolean): Promise<void> {
  await requirePermission(tx, orgId, 'settings.manage');
  const r = await guard(tx.query('update public.operations set active = $3 where organization_id = $1 and id = $2', [orgId, operationId, active]));
  if (r.rowCount === 0) throw new DomainError('not_found', 'Operação não encontrada.');
}

export interface MemberRow { membershipId: string; userId: string; email: string; fullName: string | null; role: string; status: string; createdAt: Date; photo: string | null }

export async function listMembers(tx: Tx, orgId: string): Promise<MemberRow[]> {
  await requirePermission(tx, orgId, 'permissions.read');
  const { rows } = await tx.query(`
    select m.id, m.user_id, p.email, p.full_name, case when private.can_see_photo(p.id) then p.photo_version end as photo_version, m.role_key, m.status, m.created_at
      from public.memberships m join public.profiles p on p.id = m.user_id
     where m.organization_id = $1 order by m.status, p.email`, [orgId]);
  return rows.map((r) => ({ membershipId: r.id, userId: r.user_id, email: r.email, fullName: r.full_name, role: r.role_key, status: r.status, createdAt: r.created_at, photo: r.photo_version }));
}

export async function addMember(tx: Tx, orgId: string, raw: unknown): Promise<string> {
  const input = addMemberInput.parse(raw);
  await requirePermission(tx, orgId, 'permissions.manage');
  const { rows } = await guard(tx.query<{ id: string }>('select public.add_member_by_email($1, $2, $3) as id', [orgId, input.email, input.role]));
  return rows[0]!.id;
}

export async function changeMemberRole(tx: Tx, orgId: string, raw: unknown): Promise<void> {
  const input = changeRoleInput.parse(raw);
  await requirePermission(tx, orgId, 'permissions.manage');
  const r = await guard(tx.query('update public.memberships set role_key = $3 where organization_id = $1 and id = $2', [orgId, input.membershipId, input.role]));
  if (r.rowCount === 0) throw new DomainError('not_found', 'Membro não encontrado.');
}

export async function setMemberStatus(tx: Tx, orgId: string, raw: unknown): Promise<void> {
  const input = memberStatusInput.parse(raw);
  await requirePermission(tx, orgId, 'permissions.manage');
  const r = await guard(tx.query('update public.memberships set status = $3 where organization_id = $1 and id = $2', [orgId, input.membershipId, input.status]));
  if (r.rowCount === 0) throw new DomainError('not_found', 'Membro não encontrado.');
}

/** Quem ainda não entrou → se o proprietário já definiu a senha (só o proprietário recebe a lista). */
export async function firstPasswordPending(tx: Tx, orgId: string): Promise<Map<string, boolean>> {
  const { rows } = await guard(tx.query<{ id: string; defined: boolean }>('select membership_id as id, defined from public.first_password_pending($1)', [orgId]));
  return new Map(rows.map((r) => [r.id, r.defined]));
}

/** Primeira senha de quem nunca entrou, definida (ou corrigida) pelo proprietário (regras e auditoria no banco). */
export async function setFirstPassword(tx: Tx, orgId: string, raw: unknown): Promise<void> {
  const input = firstPasswordInput.safeParse(raw);
  if (!input.success) throw new DomainError('invalid', 'A senha precisa ter de 8 a 72 caracteres.');
  if (input.data.password !== input.data.password.trim()) throw new DomainError('invalid', 'A senha não pode começar nem terminar com espaço.');
  await requirePermission(tx, orgId, 'permissions.manage');
  await guard(tx.query('select public.set_first_password($1, $2, $3)', [orgId, input.data.membershipId, input.data.password]));
}

// ---------------------------------------------------------------------
// Convites: quem já tem conta vira membro na hora; quem não tem recebe o acesso
// automaticamente no primeiro login com o e-mail convidado.
// ---------------------------------------------------------------------
export async function inviteMember(tx: Tx, orgId: string, raw: unknown): Promise<{ kind: 'member' | 'invited'; id: string }> {
  const input = addMemberInput.parse(raw);
  await requirePermission(tx, orgId, 'permissions.manage');
  const { rows } = await guard(tx.query<{ r: { kind: 'member' | 'invited'; id: string } }>('select public.invite_member($1, $2, $3) as r', [orgId, input.email, input.role]));
  return rows[0]!.r;
}

export interface InvitationRow { id: string; email: string; role: string; invitedBy: string | null; createdAt: Date }

export async function listInvitations(tx: Tx, orgId: string): Promise<InvitationRow[]> {
  await requirePermission(tx, orgId, 'permissions.read');
  const { rows } = await tx.query(`select i.id, i.email, i.role_key, coalesce(p.full_name, p.email) as invited_by, i.created_at
      from public.invitations i left join public.profiles p on p.id = i.invited_by
     where i.organization_id = $1 and i.accepted_at is null and i.revoked_at is null order by i.created_at desc`, [orgId]);
  return rows.map((r) => ({ id: r.id, email: r.email, role: r.role_key, invitedBy: r.invited_by, createdAt: r.created_at }));
}

export async function revokeInvitation(tx: Tx, orgId: string, id: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new DomainError('invalid', 'Convite inválido.');
  await requirePermission(tx, orgId, 'permissions.manage');
  await guard(tx.query('select public.revoke_invitation($1, $2)', [orgId, id]));
}

/** Aceita convites pendentes do e-mail do usuário logado. Devolve quantos vínculos criou. */
export async function acceptMyInvitations(tx: Tx): Promise<number> {
  const { rows } = await guard(tx.query<{ n: number }>('select public.accept_my_invitations() as n'));
  return Number(rows[0]?.n ?? 0);
}

// ---------------------------------------------------------------------
// Organização de demonstração (dados fictícios, separada das reais)
// ---------------------------------------------------------------------
/** Cria (ou devolve, se já existir) a organização de demonstração do usuário logado, já povoada. */
export async function createDemoOrganization(tx: Tx): Promise<string> {
  const { rows } = await guard(tx.query<{ id: string }>('select public.create_demo_organization() as id'));
  return rows[0]!.id;
}

/** Apaga por inteiro uma organização de demonstração (só o proprietário; organizações reais são recusadas). */
export async function deleteDemoOrganization(tx: Tx, orgId: string): Promise<void> {
  uuid.parse(orgId);
  await guard(tx.query('select public.delete_demo_organization($1)', [orgId]));
}

/** Cadastro aberto é só de vendedor: abre organização quem já é proprietário (ou foi liberado pela plataforma). */
export async function canCreateOrganization(tx: Tx): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>('select public.can_create_organization() as ok');
  return rows[0]?.ok === true;
}
