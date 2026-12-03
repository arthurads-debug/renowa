'use server';
import { createCampaign, linkAdToCampaign, recordAdSpend, setConversationCampaign, setOrderCampaign, updateCampaign } from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';

const PATHS = ['/trafego', '/trafego/campanhas', '/trafego/investimento', '/tracking'];

export async function createCampaignAction(_: ActionState, f: FormData) {
  return act((tx, c) => createCampaign(tx, c.org.organizationId, fields(f)), 'Campanha criada.', PATHS);
}
export async function updateCampaignAction(_: ActionState, f: FormData) {
  return act((tx, c) => updateCampaign(tx, c.org.organizationId, fields(f)), 'Campanha atualizada.', PATHS);
}
export async function recordAdSpendAction(_: ActionState, f: FormData) {
  return act((tx, c) => recordAdSpend(tx, c.org.organizationId, fields(f)), 'Investimento lançado.', PATHS);
}
export async function linkAdAction(_: ActionState, f: FormData) {
  return act((tx, c) => linkAdToCampaign(tx, c.org.organizationId, fields(f)), 'Anúncio ligado à campanha.', [...PATHS, '/atendimentos']);
}
export async function setConversationCampaignAction(_: ActionState, f: FormData) {
  const id = String(f.get('conversationId') ?? '');
  return act((tx, c) => setConversationCampaign(tx, c.org.organizationId, fields(f)), 'Origem atualizada.', [...PATHS, '/atendimentos', `/atendimentos/${id}`]);
}
export async function setOrderCampaignAction(_: ActionState, f: FormData) {
  const id = String(f.get('orderId') ?? '');
  return act((tx, c) => setOrderCampaign(tx, c.org.organizationId, fields(f)), 'Origem atualizada.', [...PATHS, '/pedidos', `/pedidos/${id}`]);
}
