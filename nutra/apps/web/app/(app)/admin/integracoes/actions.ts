'use server';
import { connectWhatsapp, disconnectWhatsapp } from '@nutra/domain';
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
