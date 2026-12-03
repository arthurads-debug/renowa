'use server';
import { addTrackingEvent, advanceReturn, openIncident, openReturn, setTracking, updateIncident } from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';

const PATHS = ['/rastreamento', '/ocorrencias', '/devolucoes', '/pedidos', '/visao-geral'];
const withOrder = (f: FormData) => [...PATHS, `/pedidos/${String(f.get('orderId') ?? '')}`];

export async function setTrackingAction(_: ActionState, f: FormData) {
  return act((tx, c) => setTracking(tx, c.org.organizationId, fields(f)), 'Rastreio salvo.', withOrder(f));
}
export async function trackingEventAction(_: ActionState, f: FormData) {
  return act((tx, c) => addTrackingEvent(tx, c.org.organizationId, fields(f)), 'Evento registrado.', withOrder(f));
}
export async function openIncidentAction(_: ActionState, f: FormData) {
  return act((tx, c) => openIncident(tx, c.org.organizationId, { ...fields(f), markOrder: f.get('markOrder') === 'on' }), 'Ocorrência aberta.', withOrder(f));
}
export async function updateIncidentAction(_: ActionState, f: FormData) {
  return act((tx, c) => updateIncident(tx, c.org.organizationId, fields(f)), 'Ocorrência atualizada.', PATHS);
}
export async function openReturnAction(_: ActionState, f: FormData) {
  return act((tx, c) => openReturn(tx, c.org.organizationId, fields(f)), 'Devolução aberta.', withOrder(f));
}
export async function advanceReturnAction(_: ActionState, f: FormData) {
  return act((tx, c) => advanceReturn(tx, c.org.organizationId, fields(f)), 'Devolução atualizada.', PATHS);
}
