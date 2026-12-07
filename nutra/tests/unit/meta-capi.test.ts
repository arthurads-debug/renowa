import { describe, expect, it } from 'vitest';
import { metaCapi } from '@nutra/integrations';

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const cfg = { token: 'tok-teste', version: 'v26.0' };
const purchase = { wabaId: '1234567', ctwaClid: 'ARAkLk-clid', valueCents: 25990, currency: 'BRL', eventTime: 1796600000 };

describe('API de Conversões para mensagens (respostas simuladas)', () => {
  it('corpo da compra no formato do guia (business_messaging / whatsapp / ctwa_clid)', () => {
    expect(metaCapi.purchasePayload(purchase)).toEqual({ data: [{
      event_name: 'Purchase', event_time: 1796600000, action_source: 'business_messaging', messaging_channel: 'whatsapp',
      user_data: { whatsapp_business_account_id: '1234567', ctwa_clid: 'ARAkLk-clid' }, custom_data: { currency: 'BRL', value: 259.9 },
    }] });
  });
  it('conjunto de dados pelo WABA e envio do evento com o token na query', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return url.includes('/dataset') ? reply({ id: '998877' }) : reply({ events_received: 1 });
    }) as unknown as typeof fetch;
    const ds = await metaCapi.capiDataset(cfg, '1234567', f);
    expect(ds).toBe('998877');
    await metaCapi.capiSendPurchase(cfg, ds, purchase, f);
    expect(calls[0]!.url).toMatch(/^https:\/\/graph\.facebook\.com\/v26\.0\/1234567\/dataset\?access_token=tok-teste$/);
    expect(calls[0]!.init?.method).toBe('POST');
    expect(calls[1]!.url).toMatch(/\/v26\.0\/998877\/events\?access_token=tok-teste$/);
    expect(JSON.parse(String(calls[1]!.init?.body)).data[0].event_name).toBe('Purchase');
  });
  it('sem permissão vira mensagem clara; limite de chamadas tenta de novo', async () => {
    const denied = (async () => reply({ error: { code: 200, message: 'perm' } }, 403)) as unknown as typeof fetch;
    await expect(metaCapi.capiSendPurchase(cfg, '1', purchase, denied)).rejects.toMatchObject({ retry: false, message: expect.stringMatching(/manage_events/) });
    const limited = (async () => reply({ error: { code: 4, message: 'limit' } }, 400)) as unknown as typeof fetch;
    await expect(metaCapi.capiSendPurchase(cfg, '1', purchase, limited)).rejects.toMatchObject({ retry: true });
  });
  it('etapa do pedido: mesmo formato, sem valor, uma por requisição', async () => {
    const ev = { eventName: 'OrderDelivered' as const, wabaId: '1234567', ctwaClid: 'ARAkLk-clid', eventTime: 1796600000 };
    expect(metaCapi.orderEventPayload(ev)).toEqual({ data: [{
      event_name: 'OrderDelivered', event_time: 1796600000, action_source: 'business_messaging', messaging_channel: 'whatsapp',
      user_data: { whatsapp_business_account_id: '1234567', ctwa_clid: 'ARAkLk-clid' },
    }] });
    const bodies: string[] = [];
    const f = (async (_u: string, init?: RequestInit) => { bodies.push(String(init?.body)); return reply({ events_received: 1 }); }) as unknown as typeof fetch;
    await metaCapi.capiSendOrderEvent(cfg, '998877', ev, f);
    expect(JSON.parse(bodies[0]!).data).toHaveLength(1);
  });
});
