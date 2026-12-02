'use server';
import { revalidatePath } from 'next/cache';
import { createOperation, setOperationActive, updateOrganization } from '@nutra/domain';
import { asCurrentUser } from '@/lib/session';
import { toState, type ActionState } from '@/lib/actions';

async function run(fn: Parameters<typeof asCurrentUser>[0], ok: string): Promise<ActionState> {
  try { await asCurrentUser(fn); } catch (e) { return toState(e); }
  revalidatePath('/admin/configuracoes');
  return toState(undefined, ok);
}
export async function saveOrg(_: ActionState, f: FormData) {
  return run((tx, c) => updateOrganization(tx, c.org.organizationId, { name: f.get('name'), timezone: f.get('timezone') }), 'Organização salva.');
}
export async function addOperation(_: ActionState, f: FormData) {
  return run((tx, c) => createOperation(tx, c.org.organizationId, { name: f.get('name'), slug: f.get('slug') }), 'Operação criada.');
}
export async function toggleOperation(_: ActionState, f: FormData) {
  return run((tx, c) => setOperationActive(tx, c.org.organizationId, String(f.get('id')), f.get('active') === 'true'), 'Operação atualizada.');
}
