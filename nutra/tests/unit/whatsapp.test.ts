import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { whatsapp } from '@nutra/integrations';

// Formato conforme os exemplos da documentação oficial da WhatsApp Cloud API (ver INTEGRATIONS.md).
const payload = {
  object: 'whatsapp_business_account',
  entry: [{ id: '102290129340398', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: '15550783881', phone_number_id: '106540352242922' },
    contacts: [{ profile: { name: 'Sheena Nelson' }, wa_id: '16505551234' }],
    messages: [
      { from: '16505551234', id: 'wamid.A', timestamp: '1749416383', type: 'text', text: { body: 'Does it come in another color?' } },
      { from: '16505551234', id: 'wamid.B', timestamp: '1749416390', type: 'image', image: { caption: 'foto do produto', id: 'm1' } },
    ],
    statuses: [{ id: 'wamid.OUT', status: 'failed', timestamp: '1749416400', recipient_id: '16505551234', errors: [{ code: 131049, title: 'Not delivered' }] }],
  } }] }],
};

describe('WhatsApp Cloud API · webhook', () => {
  it('assinatura HMAC-SHA256 do corpo bruto com o app secret', () => {
    const raw = JSON.stringify(payload);
    const sig = `sha256=${createHmac('sha256', 'segredo-teste').update(raw).digest('hex')}`;
    expect(whatsapp.verifySignature(raw, sig, 'segredo-teste')).toBe(true);
    expect(whatsapp.verifySignature(raw, sig, 'outro')).toBe(false);
    expect(whatsapp.verifySignature(`${raw} `, sig, 'segredo-teste')).toBe(false);
    expect(whatsapp.verifySignature(raw, null, 'segredo-teste')).toBe(false);
    expect(whatsapp.verifySignature(raw, 'sha256=zz', 'segredo-teste')).toBe(false);
    expect(whatsapp.verifySignature(raw, sig, '')).toBe(false);
  });

  it('verificação do endpoint devolve o challenge só com o token certo', () => {
    const q = (t: string) => new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': t, 'hub.challenge': '1158201444' });
    expect(whatsapp.verifyChallenge(q('tok'), 'tok')).toBe('1158201444');
    expect(whatsapp.verifyChallenge(q('errado'), 'tok')).toBeNull();
    expect(whatsapp.verifyChallenge(q('tok'), '')).toBeNull();
  });

  it('extrai mensagens, nome do contato e status', () => {
    const { inbound, statuses } = whatsapp.parseWebhook(payload);
    expect(inbound).toHaveLength(2);
    expect(inbound[0]).toMatchObject({ phoneNumberId: '106540352242922', waId: '16505551234', name: 'Sheena Nelson', externalId: 'wamid.A', kind: 'text', body: 'Does it come in another color?' });
    expect(inbound[0]!.at!.toISOString()).toBe(new Date(1749416383 * 1000).toISOString());
    expect(inbound[1]).toMatchObject({ kind: 'image', body: 'foto do produto' });
    expect(statuses).toEqual([{ phoneNumberId: '106540352242922', externalId: 'wamid.OUT', status: 'failed', error: 'Not delivered' }]);
    expect(whatsapp.parseWebhook({ object: 'page' })).toEqual({ inbound: [], statuses: [] });
    expect(whatsapp.parseWebhook(null)).toEqual({ inbound: [], statuses: [] });
  });
  it('anúncio Click-to-WhatsApp: lê referral (source_id, ctwa_clid, headline); sem referral → null', () => {
    const p = {
      object: 'whatsapp_business_account',
      entry: [{ id: 'W', changes: [{ field: 'messages', value: {
        messaging_product: 'whatsapp', metadata: { display_phone_number: '15550001111', phone_number_id: '106540352242922' },
        contacts: [{ profile: { name: 'Lead' }, wa_id: '5591999990000' }],
        messages: [
          { from: '5591999990000', id: 'wamid.R1', timestamp: '1749416383', type: 'text', text: { body: 'Quero saber mais' },
            referral: { source_url: 'https://fb.me/x', source_id: '120226305854810', source_type: 'ad', headline: 'Colágeno', body: 'Oferta', media_type: 'image', ctwa_clid: 'Afd-clid' } },
          { from: '5591999990000', id: 'wamid.R2', timestamp: '1749416384', type: 'text', text: { body: 'oi' } },
          { from: '5591999990000', id: 'wamid.R3', timestamp: '1749416385', type: 'text', text: { body: 'oi' }, referral: { source_id: 'id inválido <x>' } },
        ],
      } }] }],
    };
    const { inbound } = whatsapp.parseWebhook(p);
    expect(inbound[0]!.referral).toEqual({ sourceId: '120226305854810', sourceType: 'ad', sourceUrl: 'https://fb.me/x', headline: 'Colágeno', ctwaClid: 'Afd-clid' });
    expect(inbound[1]!.referral).toBeNull();
    expect(inbound[2]!.referral).toBeNull();
  });
});
