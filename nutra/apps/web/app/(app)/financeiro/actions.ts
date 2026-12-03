'use server';
import { cancelPayable, createPayable, payPayable, receiveOrder, reconcilePayment } from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';

const PATHS = ['/financeiro', '/financeiro/receber', '/financeiro/pagamentos', '/financeiro/conciliacao', '/financeiro/frustrados', '/financeiro/pagar', '/financeiro/dre', '/visao-geral'];

export async function receiveFinanceAction(_: ActionState, f: FormData) {
  const id = String(f.get('orderId') ?? '');
  return act((tx, c) => receiveOrder(tx, c.org.organizationId, fields(f)), 'Recebimento registrado.', [...PATHS, '/pedidos', `/pedidos/${id}`]);
}
export async function reconcileAction(_: ActionState, f: FormData) {
  return act((tx, c) => reconcilePayment(tx, c.org.organizationId, fields(f)), f.get('reconciled') === '1' ? 'Conciliado.' : 'Conciliação desfeita.', PATHS);
}
export async function createPayableAction(_: ActionState, f: FormData) {
  return act((tx, c) => createPayable(tx, c.org.organizationId, fields(f)), 'Conta lançada.', PATHS);
}
export async function payPayableAction(_: ActionState, f: FormData) {
  return act((tx, c) => payPayable(tx, c.org.organizationId, fields(f)), 'Pagamento registrado.', PATHS);
}
export async function cancelPayableAction(_: ActionState, f: FormData) {
  return act((tx, c) => cancelPayable(tx, c.org.organizationId, f.get('payableId')), 'Conta cancelada.', PATHS);
}
