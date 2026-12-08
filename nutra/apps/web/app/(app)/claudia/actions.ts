'use server';
import { revalidatePath } from 'next/cache';
import { claudiaArchive, claudiaCanAct, claudiaSave, claudiaThread, listNotifications, markNotificationsRead, type ClaudiaTimelineItem } from '@nutra/domain';
import { claudiaMessage } from '@nutra/validation';
import { appContext, asCurrentUser } from '@/lib/session';
import { claudiaAvailability, claudiaDeps, type ClaudiaAvailability } from '@/lib/claudia';
import { claudiaTurn, MAX_MESSAGES, type ClaudiaInput } from '@/lib/claudia-core';

export interface ClaudiaView {
  availability: ClaudiaAvailability;
  /** proprietário ou administrador: pode pedir alterações */
  canAct: boolean;
  timeline: ClaudiaTimelineItem[];
  pending: string[] | null;
  error?: string;
}

async function view(error?: string): Promise<ClaudiaView> {
  const ctx = await appContext();
  const availability = await claudiaAvailability(ctx);
  const t = availability === 'ready' ? await asCurrentUser((tx) => claudiaThread(tx, ctx.org.organizationId)) : null;
  return {
    availability, canAct: claudiaCanAct(ctx.org.role), timeline: t?.timeline ?? [],
    pending: t?.pending ? t.pending.filter((p) => p.text).map((p) => p.text!) : null,
    ...(error ? { error } : {}),
  };
}

export async function claudiaLoadAction(): Promise<ClaudiaView> {
  return view();
}

async function turn(input: ClaudiaInput): Promise<ClaudiaView> {
  const ctx = await appContext();
  if ((await claudiaAvailability(ctx)) !== 'ready') return view();
  const org = ctx.org.organizationId;
  let thread = await asCurrentUser((tx) => claudiaThread(tx, org));
  // conversa muito longa e sem nada pendente: começa outra (a anterior fica guardada)
  if (thread && !thread.pending && 'text' in input && thread.messages.length > MAX_MESSAGES) {
    await asCurrentUser((tx) => claudiaArchive(tx, org));
    thread = null;
  }
  const deps = await claudiaDeps(ctx);
  const s = await claudiaTurn(deps, thread, input);
  await asCurrentUser((tx) => claudiaSave(tx, org, s));
  if ('confirm' in input && input.confirm) revalidatePath('/', 'layout');
  return view();
}

export async function claudiaSendAction(text: string): Promise<ClaudiaView> {
  const parsed = claudiaMessage.safeParse(text);
  if (!parsed.success) return view(parsed.error.issues[0]?.message ?? 'Mensagem inválida.');
  try { return await turn({ text: parsed.data }); } catch (e) { console.error('[claudia]', e); return view('Não consegui falar com a Cláudia agora. Tente de novo.'); }
}

export async function claudiaConfirmAction(confirm: boolean): Promise<ClaudiaView> {
  try { return await turn({ confirm }); } catch (e) { console.error('[claudia]', e); return view('Não consegui concluir. Tente de novo.'); }
}

export async function claudiaResetAction(): Promise<ClaudiaView> {
  const ctx = await appContext();
  await asCurrentUser((tx) => claudiaArchive(tx, ctx.org.organizationId));
  return view();
}

export interface ClaudiaNotification { id: string; title: string; body: string | null; link: string | null; at: string }

/** Notificações não lidas, para ver dentro da Cláudia. Ao abrir a lista, elas ficam lidas (como na aba Notificações). */
export async function claudiaNotificationsAction(): Promise<ClaudiaNotification[]> {
  const ctx = await appContext();
  if (!ctx.permissions.has('notifications.read')) return [];
  const org = ctx.org.organizationId;
  const rows = await asCurrentUser(async (tx) => {
    const unread = (await listNotifications(tx, org, 50)).filter((n) => !n.readAt);
    await markNotificationsRead(tx, org);
    return unread;
  });
  revalidatePath('/', 'layout');
  return rows.map((n) => ({ id: n.id, title: n.title, body: n.body, link: n.link, at: new Date(n.createdAt).toISOString() }));
}
