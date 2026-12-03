'use server';
import { addAddress, createCustomer, removeAddress, saveCustomerPrivate, updateCustomer } from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';

const P = ['/clientes'];
export async function createCustomerAction(_: ActionState, f: FormData) {
  return act((tx, c) => createCustomer(tx, c.org.organizationId, fields(f)), 'Cliente cadastrado.', P);
}
export async function updateCustomerAction(_: ActionState, f: FormData) {
  const id = String(f.get('id'));
  return act((tx, c) => updateCustomer(tx, c.org.organizationId, id, fields(f)), 'Cliente atualizado.', [...P, `/clientes/${id}`]);
}
export async function savePrivateAction(_: ActionState, f: FormData) {
  const id = String(f.get('id'));
  return act((tx, c) => saveCustomerPrivate(tx, c.org.organizationId, id, fields(f)), 'Dados pessoais salvos.', [`/clientes/${id}`]);
}
export async function addAddressAction(_: ActionState, f: FormData) {
  const id = String(f.get('customerId'));
  return act((tx, c) => addAddress(tx, c.org.organizationId, id, fields(f)), 'Endereço adicionado (passa a ser o principal).', [`/clientes/${id}`]);
}
export async function removeAddressAction(_: ActionState, f: FormData) {
  const id = String(f.get('customerId'));
  return act((tx, c) => removeAddress(tx, c.org.organizationId, String(f.get('addressId'))), 'Endereço removido.', [`/clientes/${id}`]);
}
