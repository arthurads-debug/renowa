'use server';
import { revalidatePath } from 'next/cache';
import { changeMemberRole, inviteMember, revokeInvitation, setFirstPassword, setMemberStatus } from '@nutra/domain';
import { asCurrentUser } from '@/lib/session';
import { toState, type ActionState } from '@/lib/actions';

async function run(fn: Parameters<typeof asCurrentUser>[0], ok: string): Promise<ActionState> {
  try { await asCurrentUser(fn); } catch (e) { return toState(e); }
  revalidatePath('/admin/permissoes');
  return toState(undefined, ok);
}

export async function addMemberAction(_: ActionState, f: FormData): Promise<ActionState> {
  let r: Awaited<ReturnType<typeof inviteMember>>;
  try { r = await asCurrentUser((tx, ctx) => inviteMember(tx, ctx.org.organizationId, { email: f.get('email'), role: f.get('role') })); } catch (e) { return toState(e); }
  revalidatePath('/admin/permissoes');
  return r.kind === 'member'
    ? { ok: true, message: 'A pessoa já tinha conta e foi adicionada como membro.' }
    : { ok: true, message: 'Convite registrado. Peça para a pessoa criar a conta com este e-mail: o acesso é liberado automaticamente no primeiro login.' };
}
export async function revokeInvitationAction(_: ActionState, f: FormData) {
  return run((tx, ctx) => revokeInvitation(tx, ctx.org.organizationId, String(f.get('id'))), 'Convite cancelado.');
}
export async function changeRoleAction(_: ActionState, f: FormData) {
  return run((tx, ctx) => changeMemberRole(tx, ctx.org.organizationId, { membershipId: f.get('membershipId'), role: f.get('role') }), 'Cargo alterado.');
}
export async function statusAction(_: ActionState, f: FormData) {
  return run((tx, ctx) => setMemberStatus(tx, ctx.org.organizationId, { membershipId: f.get('membershipId'), status: f.get('status') }), 'Situação alterada.');
}
export async function firstPasswordAction(_: ActionState, f: FormData): Promise<ActionState> {
  return run((tx, ctx) => setFirstPassword(tx, ctx.org.organizationId, { membershipId: f.get('membershipId'), password: f.get('password') }),
    `Senha definida. ${String(f.get('username') ?? 'A pessoa')} já entra com o e-mail e esta senha.`);
}
