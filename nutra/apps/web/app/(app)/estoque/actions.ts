'use server';
import { stockCount, stockEntry, stockSettings } from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';

const paths = ['/estoque', '/produtos', '/relatorios'];
export async function stockCountAction(_: ActionState, f: FormData) {
  return act((tx, c) => stockCount(tx, c.org.organizationId, fields(f)), 'Contagem registrada.', paths);
}
export async function stockEntryAction(_: ActionState, f: FormData) {
  return act((tx, c) => stockEntry(tx, c.org.organizationId, fields(f)), 'Movimento lançado.', paths);
}
export async function stockSettingsAction(_: ActionState, f: FormData) {
  return act((tx, c) => stockSettings(tx, c.org.organizationId, fields(f)), 'Reposição configurada.', paths);
}
