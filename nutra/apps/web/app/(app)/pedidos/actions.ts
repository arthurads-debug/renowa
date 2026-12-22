'use server';
import { cancelOrder, changeOrderValue, createOrder, receiveOrder, setOrderAdCode, setOrderFreightCost, setOrderPaymentMethod, transitionOrder } from '@nutra/domain';
import { act, fields, jsonField, type ActionState } from '@/lib/actions';

export async function createOrderAction(_: ActionState, f: FormData) {
  return act(async (tx, c) => {
    const id = await createOrder(tx, c.org.organizationId, { ...fields(f), items: jsonField(f, 'items') });
    // origem: mensagem do cliente ou código do anúncio (opcional)
    const origin = String(f.get('origin') ?? '').trim();
    if (origin) await setOrderAdCode(tx, c.org.organizationId, { orderId: id, origin });
    return id;
  }, 'Pedido criado como rascunho.', ['/pedidos', '/atendimentos', '/tracking']);
}
export async function transitionAction(_: ActionState, f: FormData) {
  const id = String(f.get('orderId'));
  return act((tx, c) => transitionOrder(tx, c.org.organizationId, fields(f)), 'Status atualizado.', ['/pedidos', `/pedidos/${id}`, '/financeiro', '/financeiro/receber', '/financeiro/frustrados', '/relatorios', '/devolucoes', '/estoque', '/financeiro/dre']);
}
export async function receiveAction(_: ActionState, f: FormData) {
  const id = String(f.get('orderId'));
  return act((tx, c) => receiveOrder(tx, c.org.organizationId, fields(f)), 'Recebimento registrado.', ['/pedidos', `/pedidos/${id}`, '/financeiro', '/financeiro/receber', '/financeiro/pagamentos', '/financeiro/conciliacao', '/financeiro/frustrados']);
}
export async function cancelOrderAction(_: ActionState, f: FormData) {
  return act((tx, c) => cancelOrder(tx, c.org.organizationId, fields(f)), 'Pedido cancelado. Se já estava na 123log, confira o quadro "123log" em alguns minutos.',
    [`/pedidos/${String(f.get('orderId'))}`, '/pedidos', '/vendedor', '/logistica', '/financeiro/receber']);
}
export async function changeValueAction(_: ActionState, f: FormData) {
  return act((tx, c) => changeOrderValue(tx, c.org.organizationId, fields(f)), 'Valor alterado. Metas, comissão e relatórios já usam o novo valor.',
    [`/pedidos/${String(f.get('orderId'))}`, '/pedidos', '/', '/vendedor', '/financeiro', '/financeiro/receber', '/financeiro/frustrados', '/financeiro/dre', '/relatorios', '/trafego', '/equipe/comissoes', '/equipe/metas']);
}
export async function paymentMethodAction(_: ActionState, f: FormData) {
  return act((tx, c) => setOrderPaymentMethod(tx, c.org.organizationId, fields(f)), 'Forma de pagamento salva.', [`/pedidos/${String(f.get('orderId'))}`, '/financeiro/receber', '/financeiro/frustrados']);
}
export async function freightCostAction(_: ActionState, f: FormData) {
  const id = String(f.get('orderId'));
  return act((tx, c) => setOrderFreightCost(tx, c.org.organizationId, fields(f)), 'Custo do frete salvo.', [`/pedidos/${id}`, '/financeiro/dre', '/relatorios', '/trafego']);
}
