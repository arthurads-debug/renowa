'use server';
import { cancelInvoice, registerInvoice } from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';

const P = ['/financeiro/notas'];
export async function registerInvoiceAction(_: ActionState, f: FormData) {
  return act((tx, c) => registerInvoice(tx, c.org.organizationId, fields(f)), 'Nota registrada.', P);
}
export async function cancelInvoiceAction(_: ActionState, f: FormData) {
  return act((tx, c) => cancelInvoice(tx, c.org.organizationId, fields(f)), 'Nota marcada como cancelada.', P);
}
