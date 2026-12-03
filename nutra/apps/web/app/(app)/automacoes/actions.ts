'use server';
import { deleteAutomation, saveAutomation, setAutomationEnabled } from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';

const P = ['/automacoes'];
export async function saveAutomationAction(_: ActionState, f: FormData) {
  return act((tx, c) => saveAutomation(tx, c.org.organizationId, fields(f)), 'Automação salva. Ela vale para os próximos eventos.', P);
}
export async function toggleAutomationAction(_: ActionState, f: FormData) {
  return act((tx, c) => setAutomationEnabled(tx, c.org.organizationId, fields(f)), 'Atualizada.', P);
}
export async function deleteAutomationAction(_: ActionState, f: FormData) {
  return act((tx, c) => deleteAutomation(tx, c.org.organizationId, fields(f)), 'Automação apagada.', P);
}
