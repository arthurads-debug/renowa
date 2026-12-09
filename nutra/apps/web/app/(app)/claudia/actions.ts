'use server';
import { revalidatePath } from 'next/cache';
import {
  claudiaArchive, claudiaCanAct, claudiaSave, claudiaThread, listNotifications, markNotificationsRead, ninaBriefFacts, ninaBriefOfDay, ninaInsightFeed, ninaMarkSeen, ninaSaveBrief,
  type ClaudiaTimelineItem, type NinaInsight,
} from '@nutra/domain';
import { businessDate, isImportantNotification } from '@nutra/shared';
import { claudiaMessage } from '@nutra/validation';
import { appContext, asCurrentUser } from '@/lib/session';
import { claudiaAvailability, claudiaDeps, writeDailyBrief, type ClaudiaAvailability } from '@/lib/claudia';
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
  try { return await turn({ text: parsed.data }); } catch (e) { console.error('[claudia]', e); return view('Não consegui falar com a Nina agora. Tente de novo.'); }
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

/** Notificações importantes não lidas, para ver dentro da Nina. As que ela mostra ficam lidas; as de rotina continuam na aba Notificações. */
export async function claudiaNotificationsAction(): Promise<ClaudiaNotification[]> {
  const ctx = await appContext();
  if (!ctx.permissions.has('notifications.read')) return [];
  const org = ctx.org.organizationId;
  const rows = await asCurrentUser(async (tx) => {
    const unread = (await listNotifications(tx, org, 100)).filter((n) => !n.readAt && isImportantNotification(n.kind)).slice(0, 30);
    for (const n of unread) await markNotificationsRead(tx, org, n.id);
    return unread;
  });
  revalidatePath('/', 'layout');
  return rows.map((n) => ({ id: n.id, title: n.title, body: n.body, link: n.link, at: new Date(n.createdAt).toISOString() }));
}

// =====================================================================
// Avisos (insights) e resumo do dia
// =====================================================================
export interface NinaFeed {
  insights: NinaInsight[];
  /** o que a Nina mostra sozinha agora (novidade, fora do intervalo de 30 min); null = fica quieta */
  popup: { key: string; level: NinaInsight['level']; title: string; body: string; href: string | null } | null;
  brief: string | null;
}

export async function ninaFeedAction(): Promise<NinaFeed> {
  const ctx = await appContext();
  const org = ctx.org.organizationId;
  const feed = await asCurrentUser((tx) => ninaInsightFeed(tx, org));
  let brief = await asCurrentUser((tx) => ninaBriefOfDay(tx, org)).catch(() => null);
  const briefKey = `brief:${businessDate()}`;
  const briefSeen = await asCurrentUser(async (tx) => (await tx.query('select 1 from public.assistant_insight_seen where organization_id = $1 and user_id = auth.uid() and key = $2', [org, briefKey])).rowCount! > 0);
  // primeiro acesso do dia: a IA escreve o resumo (uma vez por pessoa e dia)
  if (!brief && !briefSeen && (await claudiaAvailability(ctx)) === 'ready') {
    try {
      const deps = await claudiaDeps(ctx);
      const facts = await asCurrentUser((tx) => ninaBriefFacts(tx, org));
      const text = await writeDailyBrief(deps.who.name, facts);
      if (text) { await asCurrentUser((tx) => ninaSaveBrief(tx, org, text)); brief = text; }
    } catch (e) {
      console.error('[nina] resumo do dia', e);
      // não tenta de novo a cada tela: hoje fica sem resumo (os avisos por regra continuam)
      await asCurrentUser((tx) => ninaMarkSeen(tx, org, [briefKey])).catch(() => undefined);
    }
  }
  const popup = !feed.cooling && brief && !briefSeen
    ? { key: briefKey, level: 'info' as const, title: 'Resumo do dia', body: brief, href: null }
    : feed.fresh ? { key: feed.fresh.key, level: feed.fresh.level, title: feed.fresh.title, body: feed.fresh.body, href: feed.fresh.href } : null;
  return { insights: feed.insights, popup, brief };
}

/** A Nina mostrou estes avisos (ou a pessoa abriu a lista): não repetir. */
export async function ninaSeenAction(keys: string[]): Promise<void> {
  const ctx = await appContext();
  if (!Array.isArray(keys)) return;
  await asCurrentUser((tx) => ninaMarkSeen(tx, ctx.org.organizationId, keys.map(String)));
}
