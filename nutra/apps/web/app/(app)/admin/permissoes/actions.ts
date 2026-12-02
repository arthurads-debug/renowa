'use server';
import { revalidatePath } from 'next/cache';
import { addMember, changeMemberRole, setMemberStatus } from '@nutra/domain';
import { asCurrentUser } from '@/lib/session';
import { toState, type ActionState } from '@/lib/actions';

async function run(fn: Parameters<typeof asCurrentUser>[0], ok: string): Promise<ActionState> {
  try { await asCurrentUser(fn); } catch (e) { return toState(e); }
  revalidatePath('/admin/permissoes');
  return toState(undefined, ok);
}

export async function addMemberAction(_: ActionState, f: FormData) {
  return run((tx, ctx) => addMember(tx, ctx.org.organizationId, { email: f.get('email'), role: f.get('role') }), 'Membro adicionado.');
}
export async function changeRoleAction(_: ActionState, f: FormData) {
  return run((tx, ctx) => changeMemberRole(tx, ctx.org.organizationId, { membershipId: f.get('membershipId'), role: f.get('role') }), 'Cargo alterado.');
}
export async function statusAction(_: ActionState, f: FormData) {
  return run((tx, ctx) => setMemberStatus(tx, ctx.org.organizationId, { membershipId: f.get('membershipId'), status: f.get('status') }), 'Situação alterada.');
}
