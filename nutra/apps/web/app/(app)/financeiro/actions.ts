'use server';
import { cancelPayable, createExpense, createPayable, payPayable, receiveOrder, reconcilePayment, transitionOrder } from '@nutra/domain';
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

/** Despesa: lança e, se marcada "já está paga", registra o pagamento junto. */
export async function createExpenseAction(_: ActionState, f: FormData) {
  return act((tx, c) => createExpense(tx, c.org.organizationId, fields(f)), f.get('paidNow') ? 'Despesa lançada como paga.' : 'Despesa lançada.', PATHS);
}
/** Pedido entregue e não pago: fica frustrado (só quem gerencia o financeiro; o banco confere). */
export async function markFrustratedAction(_: ActionState, f: FormData) {
  const id = String(f.get('orderId') ?? '');
  const note = String(f.get('note') ?? '').trim();
  return act((tx, c) => transitionOrder(tx, c.org.organizationId, { orderId: id, axis: 'financial', to: 'frustrated', note: note || 'Marcado como frustrado no Financeiro' }),
    'Pedido marcado como frustrado.', [...PATHS, '/pedidos', `/pedidos/${id}`]);
}
