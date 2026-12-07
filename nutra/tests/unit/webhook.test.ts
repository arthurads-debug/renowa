import { describe, expect, it, vi } from 'vitest';
import { webhook } from '@nutra/integrations';
import { checkWebhookUrl } from '@nutra/validation';

// Formato do Pushcut conforme https://www.pushcut.io/support/notifications (ver INTEGRATIONS.md).
const N = { title: 'Venda fechada · #12 · R$ 200,00', body: 'Maria · vendedora Ana', link: '/pedidos/abc', kind: 'order.confirmed', createdAt: '2026-12-07T12:00:00Z' };

describe('webhook de notificação', () => {
  it('aceita só https público e reconhece o Pushcut', () => {
    expect(checkWebhookUrl('https://api.pushcut.io/abc123/notifications/Nutra')).toMatchObject({ ok: true, kind: 'pushcut' });
    expect(checkWebhookUrl('https://hooks.zapier.com/hooks/catch/1/2')).toMatchObject({ ok: true, kind: 'generic' });
    for (const bad of ['http://x.com/a', 'https://localhost/a', 'https://10.0.0.1/a', 'https://[::1]/a', 'https://user:pw@x.com/a', 'https://x.com:8443/a', 'https://intranet/a', 'nada'])
      expect(checkWebhookUrl(bad).ok).toBe(false);
  });

  it('corpo do Pushcut: título, texto e abrir a tela ao tocar; genérico: JSON com o evento', () => {
    expect(webhook.webhookBody('pushcut', N, 'https://site/nutra/pedidos/abc')).toMatchObject({
      title: N.title, text: N.body, defaultAction: { name: 'Abrir no Nutra', url: 'https://site/nutra/pedidos/abc' },
    });
    expect(webhook.webhookBody('generic', N, 'https://site/nutra/pedidos/abc')).toEqual({
      source: 'nutra', event: 'notification', kind: 'order.confirmed', title: N.title, body: N.body, url: 'https://site/nutra/pedidos/abc', created_at: '2026-12-07T12:00:00.000Z',
    });
  });

  it('envio: 200 = ok; 404 do Pushcut vira mensagem clara; redirecionamento e queda de rede são falha', async () => {
    const ok = vi.fn(async () => new Response('{"id":"x"}', { status: 200 }));
    expect(await webhook.sendWebhook('pushcut', 'https://api.pushcut.io/a/notifications/b', N, 'https://s', ok as unknown as typeof fetch)).toEqual({ ok: true, error: null });
    const [, init] = ok.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');

    const secret = vi.fn(async () => new Response('{"error":"Invalid secret."}', { status: 404 }));
    expect((await webhook.sendWebhook('pushcut', 'https://api.pushcut.io/a/notifications/b', N, 'https://s', secret as unknown as typeof fetch)).error).toMatch(/segredo/);
    const name = vi.fn(async () => new Response('{"error":"Invalid notification name."}', { status: 404 }));
    expect((await webhook.sendWebhook('pushcut', 'https://api.pushcut.io/a/notifications/b', N, 'https://s', name as unknown as typeof fetch)).error).toMatch(/nome/);
    const redir = vi.fn(async () => new Response(null, { status: 302 }));
    expect((await webhook.sendWebhook('generic', 'https://x.com/h', N, 'https://s', redir as unknown as typeof fetch)).error).toMatch(/redirecionou/);
    const down = vi.fn(async () => { throw new TypeError('fetch failed'); });
    expect((await webhook.sendWebhook('generic', 'https://x.com/h', N, 'https://s', down as unknown as typeof fetch)).ok).toBe(false);
  });
});
