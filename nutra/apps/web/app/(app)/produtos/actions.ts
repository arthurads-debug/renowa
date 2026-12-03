'use server';
import { saveKit, saveProduct } from '@nutra/domain';
import { act, fields, jsonField, type ActionState } from '@/lib/actions';

export async function saveProductAction(_: ActionState, f: FormData) {
  const id = (f.get('id') as string) || null;
  return act((tx, c) => saveProduct(tx, c.org.organizationId, id, fields(f)), id ? 'Produto atualizado.' : 'Produto cadastrado.', ['/produtos']);
}
export async function saveKitAction(_: ActionState, f: FormData) {
  const id = (f.get('id') as string) || null;
  return act((tx, c) => saveKit(tx, c.org.organizationId, id, { ...fields(f), items: jsonField(f, 'items') }), id ? 'Kit atualizado.' : 'Kit cadastrado.', ['/produtos']);
}
