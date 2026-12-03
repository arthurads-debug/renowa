'use server';
import { markNotificationsRead } from '@nutra/domain';
import { act, type ActionState } from '@/lib/actions';

export async function markReadAction(_: ActionState, f: FormData) {
  const id = (f.get('id') as string) || undefined;
  return act((tx, c) => markNotificationsRead(tx, c.org.organizationId, id), id ? 'Marcada como lida.' : 'Todas marcadas como lidas.', ['/notificacoes', '/']);
}
