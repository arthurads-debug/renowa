'use server';
import { createOrder, receiveOrder, transitionOrder } from '@nutra/domain';
import { act, fields, jsonField, type ActionState } from '@/lib/actions';

export async function createOrderAction(_: ActionState, f: FormData) {
  return act((tx, c) => createOrder(tx, c.org.organizationId, { ...fields(f), items: jsonField(f, 'items') }), 'Pedido criado como rascunho.', ['/pedidos', '/atendimentos']);
}
export async function transitionAction(_: ActionState, f: FormData) {
  const id = String(f.get('orderId'));
  return act((tx, c) => transitionOrder(tx, c.org.organizationId, fields(f)), 'Status atualizado.', ['/pedidos', `/pedidos/${id}`, '/financeiro', '/financeiro/receber', '/financeiro/frustrados']);
}
export async function receiveAction(_: ActionState, f: FormData) {
  const id = String(f.get('orderId'));
  return act((tx, c) => receiveOrder(tx, c.org.organizationId, fields(f)), 'Recebimento registrado.', ['/pedidos', `/pedidos/${id}`, '/financeiro', '/financeiro/receber', '/financeiro/pagamentos', '/financeiro/conciliacao', '/financeiro/frustrados']);
}
