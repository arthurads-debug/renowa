'use server';
import { createAdCodes, createCampaign, deleteAdCode, linkAdToCampaign, setOrderAdCode, setOrderCreative, startManualConversion, recordAdSpend, setConversationCampaign, setOrderCampaign, updateCampaign } from '@nutra/domain';
import { revalidatePath } from 'next/cache';
import { act, fields, type ActionState } from '@/lib/actions';
import { sendManualPurchase } from '@/lib/capi';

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
export async function createAdCodesAction(_: ActionState, f: FormData) {
  return act((tx, c) => createAdCodes(tx, c.org.organizationId, fields(f)), 'Códigos gerados. Copie o nome e a mensagem de cada criativo para o Gerenciador.', PATHS);
}
export async function deleteAdCodeAction(_: ActionState, f: FormData) {
  return act((tx, c) => deleteAdCode(tx, c.org.organizationId, fields(f)), 'Criativo removido do rastreio.', PATHS);
}
export async function setOrderAdCodeAction(_: ActionState, f: FormData) {
  const id = String(f.get('orderId') ?? '');
  return act(async (tx, c) => { await setOrderAdCode(tx, c.org.organizationId, fields(f)); }, 'Origem atualizada.', [...PATHS, '/pedidos', `/pedidos/${id}`]);
}
export async function setOrderCreativeAction(_: ActionState, f: FormData) {
  const id = String(f.get('orderId') ?? '');
  return act((tx, c) => setOrderCreative(tx, c.org.organizationId, fields(f)), 'Criativo salvo.', [...PATHS, '/pedidos', `/pedidos/${id}`]);
}
/** Reserva o envio com o valor escolhido (permissão e "uma vez só" conferidas no banco) e manda ao Facebook. */
export async function sendConversionAction(_: ActionState, f: FormData): Promise<ActionState> {
  let org = '';
  const r = await act((tx, c) => { org = c.org.organizationId; return startManualConversion(tx, org, fields(f)); }, 'ok');
  if (!r?.ok || !r.id) return r;
  const why = await sendManualPurchase(org, r.id);
  for (const p of [`/pedidos/${r.id}`, '/trafego/conexoes']) revalidatePath(p);
  return why ? { ok: false, message: 'Não foi enviada. O motivo está acima.' } : { ok: true, message: 'O Facebook recebeu a venda.' };
}
