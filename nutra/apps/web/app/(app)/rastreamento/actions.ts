'use server';
import type { Tx } from '@nutra/database';
import { addTrackingEvent, advanceReturn, log123Send, log123Shipment, log123Suspend, openIncident, openReturn, setTracking, updateIncident } from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';
import { syncLog123 } from '@/lib/log123-core';
import { serviceRun } from '@/lib/whatsapp';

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

/** Coloca na fila e já tenta na hora; se a 123log demorar, a rotina de cada minuto continua. */
async function runLog123(f: FormData, start: (tx: Tx, org: string, order: string) => Promise<void>): Promise<ActionState> {
  const order = String(f.get('orderId') ?? ''); let org = '';
  const r = await act(async (tx, c) => { org = c.org.organizationId; await start(tx, org, order); }, 'ok', withOrder(f));
  if (!r?.ok) return r;
  await syncLog123(serviceRun, fetch, { org, max: 3 }).catch((e) => console.error('[123log]', (e as Error).name));
  let msg = ''; let ok = true;
  const after = await act(async (tx) => {
    const s = await log123Shipment(tx, org, order);
    ok = s?.status !== 'error';
    msg = !s ? '' : s.status === 'sent' ? (s.message ?? 'Pedido enviado para a 123log.') : s.status === 'error' ? (s.message ?? 'A 123log não aceitou o pedido.')
      : ['suspended', 'canceled'].includes(s.status) ? 'Envio cancelado.' : 'Na fila: o Nutra conclui em alguns minutos.';
  }, 'ok', withOrder(f));
  return after?.ok ? { ok, message: msg } : after;
}
export async function sendLog123Action(_: ActionState, f: FormData) { return runLog123(f, (tx, org, order) => log123Send(tx, org, order)); }
export async function suspendLog123Action(_: ActionState, f: FormData) {
  return runLog123(f, (tx, org, order) => log123Suspend(tx, org, order, String(f.get('reason') ?? '')));
}
