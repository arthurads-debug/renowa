'use server';
import {
  aiStatus, conversationText, addConversationNote, assignConversation, claimConversation, configureConversations, createCustomerFromConversation, linkConversationCustomer,
  setConversationAgent, setConversationStatus,
} from '@nutra/domain';
import { act, fields, toState, type ActionState } from '@/lib/actions';
import { waSendInput } from '@nutra/validation';
import { revalidatePath } from 'next/cache';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { sendReply } from '@/lib/whatsapp';
import { aiErrorMessage, aiReady, suggestReply, summarize } from '@/lib/ai';
import type { Runner } from '@/lib/ads';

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

// ---------------------------------------------------------------------
// Responder pelo WhatsApp e IA
// ---------------------------------------------------------------------

export async function replyAction(_: ActionState, f: FormData): Promise<ActionState> {
  const ctx = await requirePermission('conversations.reply');
  const parsed = waSendInput.safeParse(fields(f));
  if (!parsed.success) return { ok: false, message: 'Escreva a mensagem (até 4096 caracteres).' };
  const run: Runner = (fn) => asCurrentUser((tx) => fn(tx));
  try {
    const r = await sendReply(run, ctx.org.organizationId, parsed.data.conversationId, parsed.data.body);
    for (const p of paths(parsed.data.conversationId)) revalidatePath(p);
    return r;
  } catch (e) { return toState(e); }
}

async function aiNote(f: FormData, kind: 'summary' | 'suggest'): Promise<ActionState> {
  const ctx = await requirePermission('ai.use');
  const id = String(f.get('conversationId') ?? '');
  if (!aiReady()) return { ok: false, message: 'IA não configurada: veja Administração › IA.' };
  try {
    const org = ctx.org.organizationId;
    const [lines, st] = await asCurrentUser((tx) => Promise.all([conversationText(tx, org, id), aiStatus(tx, org)]));
    if (st.status !== 'connected') return { ok: false, message: 'Teste a conexão em Administração › IA antes de usar.' };
    if (!lines.some((l) => l.who === 'Cliente')) return { ok: false, message: 'Ainda não há mensagens do cliente para analisar.' };
    let text: string;
    try { text = kind === 'summary' ? await summarize(lines) : await suggestReply(lines); }
    catch (e) { console.error('[ai]', (e as Error).message); return { ok: false, message: aiErrorMessage(e) }; }
    const body = (kind === 'summary' ? 'Resumo da IA:\n' : 'Sugestão de resposta da IA (revise antes de enviar):\n') + text;
    return act((tx, c) => addConversationNote(tx, c.org.organizationId, { conversationId: id, body: body.slice(0, 4000) }),
      kind === 'summary' ? 'Resumo registrado como nota interna.' : 'Sugestão registrada como nota interna.', paths(id));
  } catch (e) { return toState(e); }
}
export async function aiSummaryAction(_: ActionState, f: FormData) { return aiNote(f, 'summary'); }
export async function aiSuggestAction(_: ActionState, f: FormData) { return aiNote(f, 'suggest'); }
