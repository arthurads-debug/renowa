'use server';
import { afterpayDisconnect, afterpaySave, focusDisconnect, focusSave, connectWhatsapp, disconnectWhatsapp, linkAfterpayPerson } from '@nutra/domain';
import { waConnectInput } from '@nutra/validation';
import { act, fields, type ActionState } from '@/lib/actions';
import { prepareNumber } from '@/lib/whatsapp';
import { requirePermission } from '@/lib/session';

const PATHS = ['/admin/integracoes', '/admin/integracoes/whatsapp', '/atendimentos'];

export async function connectWhatsappAction(_: ActionState, f: FormData): Promise<ActionState> {
  await requirePermission('integrations.manage');
  const parsed = waConnectInput.safeParse(fields(f));
  if (!parsed.success) return { ok: false, message: 'Número inválido.' };
  const check = await prepareNumber(parsed.data.wabaId, parsed.data.phoneNumberId);
  if (!check.ok) return { ok: false, message: check.message };
  return act((tx, ctx) => connectWhatsapp(tx, ctx.org.organizationId, { ...parsed.data, display: check.display ?? parsed.data.display }),
    'WhatsApp conectado: as mensagens novas chegam em Atendimentos.', PATHS);
}

export async function disconnectWhatsappAction(): Promise<ActionState> {
  return act((tx, ctx) => disconnectWhatsapp(tx, ctx.org.organizationId), 'WhatsApp desconectado.', PATHS);
}

const AP_PATHS = ['/admin/integracoes', '/admin/integracoes/paylog'];

/** Segredo do webhook ou token da API da AfterPay: vão direto para o Vault (o valor nunca volta para a tela). */
export async function saveAfterpayAction(_: ActionState, f: FormData): Promise<ActionState> {
  const kind = f.get('kind') === 'api_token' ? 'api_token' : 'webhook_secret';
  const value = String(f.get('value') ?? '');
  return act((tx, ctx) => afterpaySave(tx, ctx.org.organizationId, kind, value),
    kind === 'api_token' ? 'Token salvo. A importação dos pedidos começa em até 1 minuto.' : 'Segredo salvo. Os avisos novos da AfterPay já entram no Nutra.', AP_PATHS);
}

export async function disconnectAfterpayAction(): Promise<ActionState> {
  return act((tx, ctx) => afterpayDisconnect(tx, ctx.org.organizationId), 'AfterPay desconectada. Os pedidos já importados continuam no Nutra.', AP_PATHS);
}

export async function linkAfterpayPersonAction(_: ActionState, f: FormData): Promise<ActionState> {
  const code = String(f.get('code') ?? '');
  const user = String(f.get('userId') ?? '') || null;
  return act(async (tx, ctx) => { await linkAfterpayPerson(tx, ctx.org.organizationId, code, user); },
    user ? 'Ligado: os pedidos dessa pessoa passam a contar para o vendedor.' : 'Desligado.', [...AP_PATHS, '/vendas']);
}

const FOCUS_PATHS = ['/admin/integracoes', '/admin/integracoes/invoices', '/financeiro/notas'];
export async function saveFocusAction(_: ActionState, f: FormData): Promise<ActionState> {
  const env = f.get('environment') === 'producao' ? 'producao' : 'homologacao';
  const token = String(f.get('token') ?? '');
  return act((tx, ctx) => focusSave(tx, ctx.org.organizationId, env, token),
    env === 'producao' ? 'Token de produção salvo: as notas emitidas agora valem de verdade.' : 'Token de homologação salvo: emita uma nota de teste em Notas fiscais.', FOCUS_PATHS);
}
export async function disconnectFocusAction(): Promise<ActionState> {
  return act((tx, ctx) => focusDisconnect(tx, ctx.org.organizationId), 'Focus NFe desconectada. As notas já emitidas continuam registradas.', FOCUS_PATHS);
}
