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

describe('Envio manual da venda (respostas simuladas)', () => {
  const p = { orderId: '11111111-1111-4111-8111-111111111111', phone: '+5591999990000', valueCents: 25990, currency: 'BRL', eventTime: 1797800000.7 };
  it('telefone só como SHA-256, igual ao exemplo da documentação da Meta', () => {
    expect(metaCapi.hashPhone('+1 (650) 555-1212')).toBe('e323ec626319ca94ee8bff2e4c87cf613be6ea19919ed1364124e16807ab3176');
    const body = metaCapi.manualPurchasePayload(p);
    expect(body).toEqual({ data: [{
      event_name: 'Purchase', event_time: 1797800000, event_id: `nutra-${p.orderId}`, action_source: 'chat',
      user_data: { ph: [metaCapi.hashPhone(p.phone)] }, custom_data: { currency: 'BRL', value: 259.9, order_id: p.orderId },
    }] });
    expect(JSON.stringify(body)).not.toContain('99999');
  });
  it('aceito, código vencido, conjunto errado, limite e nada recebido', async () => {
    const f = (b: unknown, s = 200) => (async () => reply(b, s)) as unknown as typeof fetch;
    const send = (x: typeof fetch) => metaCapi.capiSendManualPurchase(cfg, '12345', p, x);
    await expect(send(f({ events_received: 1 }))).resolves.toBeUndefined();
    await expect(send(f({ error: { code: 190, message: 'x' } }, 400))).rejects.toMatchObject({ retry: false, message: expect.stringMatching(/não vale mais/) });
    await expect(send(f({ error: { code: 100, message: 'x' } }, 400))).rejects.toMatchObject({ retry: false, message: expect.stringMatching(/conjunto de dados/) });
    await expect(send(f({ error: { code: 4, message: 'x' } }, 400))).rejects.toMatchObject({ retry: true });
    await expect(send(f({ events_received: 0 }))).rejects.toThrow();
  });
  it('conferência do código: nome, sem permissão de leitura e código inválido', async () => {
    const f = (b: unknown, s = 200) => (async () => reply(b, s)) as unknown as typeof fetch;
    expect(await metaCapi.capiDatasetName(cfg, '12345', f({ id: '12345', name: 'Pixel Teste' }))).toBe('Pixel Teste');
    expect(await metaCapi.capiDatasetName(cfg, '12345', f({ error: { code: 100 } }, 400))).toBeNull();
    await expect(metaCapi.capiDatasetName(cfg, '12345', f({ error: { code: 190 } }, 400))).rejects.toThrow(/não vale mais/);
  });
});
