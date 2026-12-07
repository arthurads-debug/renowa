/**
 * Notificação por webhook: Pushcut (https://www.pushcut.io/support/notifications) ou qualquer aplicativo que receba um POST JSON.
 * Pushcut: POST em https://api.pushcut.io/<segredo>/notifications/<nome>, JSON com title, text e defaultAction.url (abrir ao tocar);
 * 200 = enviado; 404 "Invalid secret."/"Invalid notification name."; 400 JSON inválido ou aparelho desconhecido.
 * Título e texto dinâmicos exigem o plano Pro do Pushcut (no grátis chega o texto fixo da notificação criada no app).
 */
export type WebhookKind = 'pushcut' | 'generic';
export interface WebhookNotification { title: string; body: string | null; link: string | null; kind: string; createdAt?: Date | string | null }

/** Corpo do POST. `openUrl` é o link absoluto da tela no Nutra. */
export function webhookBody(kind: WebhookKind, n: WebhookNotification, openUrl: string): Record<string, unknown> {
  if (kind === 'pushcut') {
    return { title: n.title, text: n.body || n.title, defaultAction: { name: 'Abrir no Nutra', url: openUrl }, threadId: `nutra-${n.kind}`, isTimeSensitive: true };
  }
  return {
    source: 'nutra', event: 'notification', kind: n.kind, title: n.title, body: n.body ?? '', url: openUrl,
    created_at: n.createdAt ? new Date(n.createdAt).toISOString() : new Date().toISOString(),
  };
}

/** Envia e traduz a resposta em uma frase para a tela. Não segue redirecionamentos. */
export async function sendWebhook(kind: WebhookKind, url: string, n: WebhookNotification, openUrl: string, f: typeof fetch = fetch, timeoutMs = 8000): Promise<{ ok: boolean; error: string | null }> {
  try {
    const res = await f(url, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'content-type': 'application/json', 'user-agent': 'Nutra-Notificacoes/1.0' },
      body: JSON.stringify(webhookBody(kind, n, openUrl)),
    });
    if (res.status >= 200 && res.status < 300) return { ok: true, error: null };
    const text = (await res.text().catch(() => '')).slice(0, 200);
    let msg = text;
    try { const j = JSON.parse(text) as { error?: unknown }; if (typeof j.error === 'string') msg = j.error; } catch { /* corpo não é JSON */ }
    if (kind === 'pushcut' && res.status === 404) {
      return { ok: false, error: /secret/i.test(msg) ? 'O Pushcut não reconheceu o segredo do link (foi gerado um novo?). Copie o Webhook URL de novo.' : 'O Pushcut não achou essa notificação. Confira o nome no fim do link.' };
    }
    if (res.status >= 300 && res.status < 400) return { ok: false, error: `O endereço redirecionou (HTTP ${res.status}); use o link final.` };
    return { ok: false, error: `O aplicativo respondeu HTTP ${res.status}${msg ? `: ${msg}` : ''}` };
  } catch (e) {
    const name = (e as Error)?.name;
    return { ok: false, error: name === 'TimeoutError' || name === 'AbortError' ? 'O aplicativo não respondeu em 8 segundos.' : 'Não foi possível alcançar o endereço.' };
  }
}
