'use server';
import { after } from 'next/server';
import { cancelInvoice, cancelNfe, registerInvoice, requestNfe, saveFiscalSettings } from '@nutra/domain';
import { act, fields, type ActionState } from '@/lib/actions';
import { processNfe } from '@/lib/focus-core';
import { serviceRun } from '@/lib/whatsapp';

const P = ['/financeiro/notas'];
/** A rotina de cada minuto também faz isso; aqui só adianta para a nota sair na hora. */
const nudge = () => after(async () => {
  await processNfe(serviceRun).catch((e) => console.error('[focus]', (e as Error).message));
  await new Promise((r) => setTimeout(r, 8000));
  await processNfe(serviceRun).catch((e) => console.error('[focus]', (e as Error).message));
});

export async function registerInvoiceAction(_: ActionState, f: FormData) {
  return act((tx, c) => registerInvoice(tx, c.org.organizationId, fields(f)), 'Nota registrada.', P);
}
export async function cancelInvoiceAction(_: ActionState, f: FormData) {
  return act((tx, c) => cancelInvoice(tx, c.org.organizationId, fields(f)), 'Nota marcada como cancelada.', P);
}
export async function saveFiscalSettingsAction(_: ActionState, f: FormData) {
  return act((tx, c) => saveFiscalSettings(tx, c.org.organizationId, fields(f)), 'Dados fiscais salvos.', [...P, '/admin/integracoes/invoices']);
}
export async function requestNfeAction(_: ActionState, f: FormData) {
  const r = await act((tx, c) => requestNfe(tx, c.org.organizationId, String(f.get('orderId') ?? '')), 'Nota enviada para a Focus. Em instantes ela aparece aqui autorizada (ou com o motivo da recusa).', P);
  if (r?.ok) nudge();
  return r;
}
export async function cancelNfeAction(_: ActionState, f: FormData) {
  const r = await act((tx, c) => cancelNfe(tx, c.org.organizationId, fields(f)), 'Cancelamento enviado para a SEFAZ pela Focus.', P);
  if (r?.ok) nudge();
  return r;
}
