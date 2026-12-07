'use server';
import { revalidatePath } from 'next/cache';
import {
  addWebhook, deliverySince, markNotificationsRead, ownWebhookUrl, removePushSubscription, removeWebhook, savePushSubscription, sendTestNotification,
  setMemberWhatsapp, simulateNotification, webhookResult, type SimulationStep,
} from '@nutra/domain';
import { webhook } from '@nutra/integrations';
import { act, fields, toState, type ActionState } from '@/lib/actions';
import { asCurrentUser } from '@/lib/session';
import { openUrl } from '@/lib/push';
import { drainEvents } from '@/lib/whatsapp';

const P = ['/notificacoes'];

export async function markReadAction(_: ActionState, f: FormData) {
  const id = (f.get('id') as string) || undefined;
  return act((tx, c) => markNotificationsRead(tx, c.org.organizationId, id), id ? 'Marcada como lida.' : 'Todas marcadas como lidas.', ['/notificacoes', '/']);
}

/** Inscrição do aparelho (o navegador manda endpoint e chaves). */
export async function savePushAction(sub: unknown): Promise<ActionState> {
  return act((tx) => savePushSubscription(tx, sub), 'Notificações ativadas neste aparelho.', P);
}
export async function removePushAction(endpoint: string): Promise<ActionState> {
  return act((tx) => removePushSubscription(tx, endpoint), 'Notificações desativadas neste aparelho.', P);
}

/**
 * Teste completo: cria um aviso para a própria pessoa, processa a fila na hora e conta onde chegou
 * (celulares que confirmaram e webhooks que responderam, com o erro de cada um).
 */
export async function testPushAction(_: ActionState): Promise<ActionState> {
  const since = new Date(Date.now() - 1000);
  const r = await act((tx, c) => sendTestNotification(tx, c.org.organizationId), 'ok', ['/notificacoes', '/']);
  if (!r?.ok) return r;
  await drainEvents(2).catch((e) => console.error('[push test]', (e as Error).message));
  try {
    const got = await asCurrentUser((tx) => deliverySince(tx, since));
    if (got.length === 0) return { ok: false, message: 'O aviso foi criado no sino, mas nenhum celular ou webhook confirmou. Ative neste aparelho ou cadastre um webhook e teste de novo.' };
    const ok = got.filter((g) => g.ok); const bad = got.filter((g) => !g.ok);
    const parts = [
      ok.length ? `Entregue em: ${ok.map((g) => g.name).join(', ')}.` : '',
      bad.length ? `Falhou em: ${bad.map((g) => `${g.name} (${g.error ?? 'erro'})`).join('; ')}.` : '',
    ].filter(Boolean);
    return { ok: bad.length === 0, message: parts.join(' ') };
  } catch (e) { return toState(e); }
}

export async function saveWhatsappAction(_: ActionState, f: FormData) {
  return act((tx, c) => setMemberWhatsapp(tx, c.org.organizationId, fields(f)), 'WhatsApp salvo.', ['/notificacoes', '/equipe']);
}

export async function addWebhookAction(_: ActionState, f: FormData) {
  return act((tx) => addWebhook(tx, fields(f)), 'Webhook salvo. Toque em "Testar" para conferir.', P);
}
export async function removeWebhookAction(_: ActionState, f: FormData) {
  return act((tx) => removeWebhook(tx, f.get('webhookId')), 'Webhook removido.', P);
}

/** Manda uma notificação de teste só para este webhook e mostra a resposta do aplicativo. */
export async function testWebhookAction(_: ActionState, f: FormData): Promise<ActionState> {
  try {
    const id = f.get('webhookId');
    const w = await asCurrentUser((tx) => ownWebhookUrl(tx, id));
    if (!w) return { ok: false, message: 'Webhook não encontrado.' };
    const r = await webhook.sendWebhook(w.kind, w.url,
      { title: 'Teste do Nutra ✓', body: 'Se você está vendo isto, as notificações por webhook estão funcionando.', link: '/notificacoes', kind: 'push.test' }, openUrl('/notificacoes'));
    await asCurrentUser((tx) => webhookResult(tx, String(id), r.ok, r.error));
    revalidatePath('/notificacoes');
    return r.ok
      ? { ok: true, message: w.kind === 'pushcut' ? 'O Pushcut aceitou (HTTP 200). Confira o iPhone.' : 'O aplicativo aceitou o envio (HTTP 2xx).' }
      : { ok: false, message: r.error ?? 'Falhou.' };
  } catch (e) { return toState(e); }
}

/**
 * Simulação: um passo da jornada do pedido. Cria o aviso (marcado "Simulação") só para quem clicou,
 * processa a fila na hora e devolve onde chegou. Não cria pedido nem cliente.
 */
export async function simulateStepAction(step: SimulationStep, number: number): Promise<{ ok: boolean; message: string; delivered: string[]; failed: string[] }> {
  const since = new Date(Date.now() - 500);
  try {
    await asCurrentUser((tx, c) => simulateNotification(tx, c.org.organizationId, step, number, SIM_TOTAL, 'Ana'));
  } catch (e) { const s = toState(e); return { ok: false, message: s?.message ?? 'Falhou.', delivered: [], failed: [] }; }
  await drainEvents(1).catch((e) => console.error('[simulação]', (e as Error).message));
  const got = await asCurrentUser((tx) => deliverySince(tx, since)).catch(() => []);
  revalidatePath('/notificacoes'); revalidatePath('/');
  return { ok: true, message: 'ok', delivered: got.filter((g) => g.ok).map((g) => g.name), failed: got.filter((g) => !g.ok).map((g) => `${g.name}: ${g.error ?? 'erro'}`) };
}
const SIM_TOTAL = 29700;
