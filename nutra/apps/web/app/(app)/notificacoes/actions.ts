'use server';
import { markNotificationsRead, removePushSubscription, savePushSubscription, sendTestNotification, setMemberWhatsapp } from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';
import { drainEvents } from '@/lib/whatsapp';

export async function markReadAction(_: ActionState, f: FormData) {
  const id = (f.get('id') as string) || undefined;
  return act((tx, c) => markNotificationsRead(tx, c.org.organizationId, id), id ? 'Marcada como lida.' : 'Todas marcadas como lidas.', ['/notificacoes', '/']);
}

/** Inscrição do aparelho (o navegador manda endpoint e chaves). */
export async function savePushAction(sub: unknown): Promise<ActionState> {
  return act((tx) => savePushSubscription(tx, sub), 'Notificações ativadas neste aparelho.', ['/notificacoes']);
}
export async function removePushAction(endpoint: string): Promise<ActionState> {
  return act((tx) => removePushSubscription(tx, endpoint), 'Notificações desativadas neste aparelho.', ['/notificacoes']);
}

/** Cria um aviso para a própria pessoa e já processa a fila, para chegar ao celular na hora. */
export async function testPushAction(_: ActionState): Promise<ActionState> {
  const r = await act((tx, c) => sendTestNotification(tx, c.org.organizationId), 'Aviso de teste enviado: confira o celular.', ['/notificacoes', '/']);
  if (r?.ok) await drainEvents(2).catch((e) => console.error('[push test]', (e as Error).message));
  return r;
}

export async function saveWhatsappAction(_: ActionState, f: FormData) {
  return act((tx, c) => setMemberWhatsapp(tx, c.org.organizationId, fields(f)), 'WhatsApp salvo.', ['/notificacoes', '/equipe']);
}
