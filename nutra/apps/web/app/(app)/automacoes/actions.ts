'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  deleteAutomation, deleteFunnel, saveAutomation, saveFunnel, setAutomationEnabled, setFunnelEnabled, startFunnelManual, stopConversationFunnel,
} from '@nutra/domain';
import { act, fields, toState, type ActionState } from '@/lib/actions';
import { asCurrentUser } from '@/lib/session';
import { starterFlow } from './funis/starter';

const P = ['/automacoes/regras'];
export async function saveAutomationAction(_: ActionState, f: FormData) {
  return act((tx, c) => saveAutomation(tx, c.org.organizationId, fields(f)), 'Automação salva. Ela vale para os próximos eventos.', P);
}
export async function toggleAutomationAction(_: ActionState, f: FormData) {
  return act((tx, c) => setAutomationEnabled(tx, c.org.organizationId, fields(f)), 'Atualizada.', P);
}
export async function deleteAutomationAction(_: ActionState, f: FormData) {
  return act((tx, c) => deleteAutomation(tx, c.org.organizationId, fields(f)), 'Automação apagada.', P);
}

// ---------------------------------------------------------------------
// Funis
// ---------------------------------------------------------------------

const FP = ['/automacoes/funis'];

/** Salva o funil inteiro (o editor manda o desenho em JSON). */
export async function saveFunnelAction(raw: unknown): Promise<ActionState> {
  try {
    const id = await asCurrentUser((tx, c) => saveFunnel(tx, c.org.organizationId, raw));
    revalidatePath('/automacoes/funis'); revalidatePath(`/automacoes/funis/${id}`);
    return { ok: true, message: 'Funil salvo.', id };
  } catch (e) { return toState(e); }
}

export async function createFunnelAction(_: ActionState, f: FormData): Promise<ActionState> {
  const tpl = String(f.get('template') ?? 'blank');
  let id: string;
  try {
    id = await asCurrentUser((tx, c) => saveFunnel(tx, c.org.organizationId, {
      name: tpl === 'blank' ? 'Novo funil' : 'Boas-vindas e escolha do tratamento', trigger: tpl === 'blank' ? 'manual' : 'new_conversation',
      keywords: [], campaignIds: [], adIds: [], flow: tpl === 'blank' ? { start: null, nodes: [] } : starterFlow(),
    }));
  } catch (e) { return toState(e); }
  redirect(`/automacoes/funis/${id}`);
}

export async function toggleFunnelAction(_: ActionState, f: FormData) {
  return act((tx, c) => setFunnelEnabled(tx, c.org.organizationId, fields(f)), 'Atualizado.', FP);
}
export async function setFunnelEnabledAction(funnelId: string, enabled: boolean): Promise<ActionState> {
  return act((tx, c) => setFunnelEnabled(tx, c.org.organizationId, { funnelId, enabled: String(enabled) }), enabled ? 'Funil ligado.' : 'Funil desligado.', FP);
}
export async function deleteFunnelAction(_: ActionState, f: FormData): Promise<ActionState> {
  const r = await act((tx, c) => deleteFunnel(tx, c.org.organizationId, fields(f)), 'Funil apagado.', FP);
  if (r?.ok) redirect('/automacoes/funis');
  return r;
}

/** Na conversa: colocar o contato num funil ou parar o funil em andamento. */
export async function startFunnelAction(_: ActionState, f: FormData) {
  const conv = String(f.get('conversationId') ?? '');
  return act((tx, c) => startFunnelManual(tx, c.org.organizationId, fields(f)), 'Contato colocado no funil. As mensagens saem em instantes.', [`/atendimentos/${conv}`]);
}
export async function stopFunnelAction(_: ActionState, f: FormData) {
  const conv = String(f.get('conversationId') ?? '');
  return act(async (tx, c) => { await stopConversationFunnel(tx, c.org.organizationId, conv, 'Parado pela equipe'); }, 'Funil parado.', [`/atendimentos/${conv}`]);
}
