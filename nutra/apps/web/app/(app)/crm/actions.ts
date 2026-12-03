'use server';
import { addStage, createDeal, createPipeline, moveDeal, removeStage } from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';

const P = ['/crm'];
export async function createDealAction(_: ActionState, f: FormData) {
  return act((tx, c) => createDeal(tx, c.org.organizationId, fields(f)), 'Negócio criado.', P);
}
export async function moveDealAction(_: ActionState, f: FormData) {
  return act((tx, c) => moveDeal(tx, c.org.organizationId, fields(f)), 'Negócio movido.', P);
}
export async function createPipelineAction(_: ActionState, f: FormData) {
  return act((tx, c) => createPipeline(tx, c.org.organizationId, fields(f)), 'Funil criado.', P);
}
export async function addStageAction(_: ActionState, f: FormData) {
  return act((tx, c) => addStage(tx, c.org.organizationId, fields(f)), 'Etapa adicionada.', P);
}
export async function removeStageAction(_: ActionState, f: FormData) {
  return act((tx, c) => removeStage(tx, c.org.organizationId, String(f.get('stageId'))), 'Etapa removida.', P);
}
