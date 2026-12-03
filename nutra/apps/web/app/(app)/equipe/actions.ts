'use server';
import { addCommissionVersion, createCommissionPlan, createGoal, deleteGoal, grantAward, setCommissionPlanActive } from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';

export async function createGoalAction(_: ActionState, f: FormData) {
  return act((tx, c) => createGoal(tx, c.org.organizationId, fields(f)), 'Meta criada.', ['/equipe/metas']);
}
export async function deleteGoalAction(_: ActionState, f: FormData) {
  return act((tx, c) => deleteGoal(tx, c.org.organizationId, String(f.get('id'))), 'Meta removida.', ['/equipe/metas']);
}
export async function grantAwardAction(_: ActionState, f: FormData) {
  return act((tx, c) => grantAward(tx, c.org.organizationId, fields(f)), 'Premiação concedida e colaborador notificado.', ['/equipe/premiacoes']);
}
export async function createPlanAction(_: ActionState, f: FormData) {
  return act((tx, c) => createCommissionPlan(tx, c.org.organizationId, fields(f)), 'Plano criado. Adicione a primeira taxa.', ['/equipe/comissoes']);
}
export async function addVersionAction(_: ActionState, f: FormData) {
  return act((tx, c) => addCommissionVersion(tx, c.org.organizationId, fields(f)), 'Nova taxa registrada.', ['/equipe/comissoes']);
}
export async function planActiveAction(_: ActionState, f: FormData) {
  return act((tx, c) => setCommissionPlanActive(tx, c.org.organizationId, String(f.get('planId')), f.get('active') === '1'), 'Plano atualizado.', ['/equipe/comissoes']);
}
