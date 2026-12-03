'use server';
import {
  addConversationNote, assignConversation, claimConversation, configureConversations, createCustomerFromConversation, linkConversationCustomer,
  setConversationAgent, setConversationStatus,
} from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';

const paths = (id: string) => ['/atendimentos', `/atendimentos/${id}`];

export async function claimAction(_: ActionState, f: FormData) {
  const id = String(f.get('conversationId'));
  return act((tx, c) => claimConversation(tx, c.org.organizationId, id), 'Atendimento assumido.', paths(id));
}
export async function assignAction(_: ActionState, f: FormData) {
  const id = String(f.get('conversationId'));
  return act((tx, c) => assignConversation(tx, c.org.organizationId, fields(f)), 'Responsável atualizado.', paths(id));
}
export async function statusAction(_: ActionState, f: FormData) {
  const id = String(f.get('conversationId'));
  return act((tx, c) => setConversationStatus(tx, c.org.organizationId, fields(f)), 'Status atualizado.', paths(id));
}
export async function noteAction(_: ActionState, f: FormData) {
  const id = String(f.get('conversationId'));
  return act((tx, c) => addConversationNote(tx, c.org.organizationId, fields(f)), 'Nota registrada.', paths(id));
}
export async function linkCustomerAction(_: ActionState, f: FormData) {
  const id = String(f.get('conversationId'));
  return act((tx, c) => linkConversationCustomer(tx, c.org.organizationId, fields(f)), 'Cliente vinculado.', paths(id));
}
export async function createCustomerAction(_: ActionState, f: FormData) {
  const id = String(f.get('conversationId'));
  return act((tx, c) => createCustomerFromConversation(tx, c.org.organizationId, id, { ...fields(f), tags: '' }), 'Cliente cadastrado e vinculado.', [...paths(id), '/clientes']);
}
export async function configureAction(_: ActionState, f: FormData) {
  return act((tx, c) => configureConversations(tx, c.org.organizationId, fields(f)), 'Distribuição salva.', ['/atendimentos/configuracoes']);
}
export async function agentAction(_: ActionState, f: FormData) {
  return act((tx, c) => setConversationAgent(tx, c.org.organizationId, fields(f)), 'Atendente atualizado.', ['/atendimentos/configuracoes']);
}
