'use server';
import { addCommissionVersion, createCommissionPlan, createGoal, createRevenueTier, createSuggestedTiers, deleteGoal, grantAward, saveSellerTargets, saveTeamTargets, setCommissionPlanActive, setRevenueTierActive } from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';

export async function createGoalAction(_: ActionState, f: FormData) {
  return act((tx, c) => createGoal(tx, c.org.organizationId, fields(f)), 'Meta criada.', ['/equipe/metas', '/tv']);
}
export async function deleteGoalAction(_: ActionState, f: FormData) {
  return act((tx, c) => deleteGoal(tx, c.org.organizationId, String(f.get('id'))), 'Meta removida.', ['/equipe/metas', '/tv']);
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
export async function saveSellerTargetsAction(_: ActionState, f: FormData) {
  return act((tx, c) => saveSellerTargets(tx, c.org.organizationId, fields(f)), 'Metas do vendedor salvas.', ['/equipe/metas', '/vendedor']);
}
export async function createTierAction(_: ActionState, f: FormData) {
  return act((tx, c) => createRevenueTier(tx, c.org.organizationId, fields(f)), 'Faixa criada.', ['/equipe/premiacoes', '/vendedor']);
}
export async function suggestedTiersAction(_: ActionState, _f: FormData) {
  return act((tx, c) => createSuggestedTiers(tx, c.org.organizationId), 'Faixas sugeridas criadas.', ['/equipe/premiacoes', '/vendedor']);
}
export async function tierActiveAction(_: ActionState, f: FormData) {
  return act((tx, c) => setRevenueTierActive(tx, c.org.organizationId, String(f.get('id')), f.get('active') === '1'), 'Faixa atualizada.', ['/equipe/premiacoes', '/vendedor']);
}
/** Metas da equipe do dia, da semana e do mês (as que aparecem no modo TV). */
export async function saveTeamTargetsAction(_: ActionState, f: FormData) {
  return act((tx, c) => saveTeamTargets(tx, c.org.organizationId, fields(f)), 'Metas da equipe salvas.', ['/equipe/metas', '/tv']);
}
