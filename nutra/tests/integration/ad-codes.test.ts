import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  adAccountsDiscovered, adCodesReport, addMember, marketingReport, attributeInbound, chooseAdAccounts, createAdCodes, createCustomer, createOrder, createOrganization,
  deleteAdCode, ingestInbound, listAdAccounts, orderAdOrigin, saveProduct, setOrderAdCode, storeAdLogin, storeAdSync, transitionOrder,
} from '@nutra/domain';
import { adCodesInput } from '@nutra/validation';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());
const ago = (n: number) => { const x = new Date(`${today()}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - n); return x.toISOString().slice(0, 10); };

describe('linhas "Conjunto / Criativo"', () => {
  it('separa conjunto e criativo; linha sem conjunto vai para "Conjunto 1"', () => {
    expect(adCodesInput.parse({ campaignName: 'Camp', lines: 'Homens 45+ / Vídeo\n\n  Aberto › Imagem  \nSó criativo' }).lines).toEqual([
      { adset: 'Homens 45+', ad: 'Vídeo' }, { adset: 'Aberto', ad: 'Imagem' }, { adset: 'Conjunto 1', ad: 'Só criativo' },
    ]);
    expect(() => adCodesInput.parse({ campaignName: 'Camp', lines: '  \n ' })).toThrow();
  });
});

d('Rastreio por criativo: código no nome do anúncio e na mensagem (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let seller: { id: string; email: string }; let other: { id: string; email: string }; let org: string;

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'cod-dono'); seller = await createUser(db, 'cod-vend'); other = await createUser(db, 'cod-vend2');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Códigos', slug: uniqueSlug('codigos') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: other.email, role: 'seller' }));
  });
  afterAll(() => db.end());

  it('gera códigos → importação liga o anúncio → pedido pela mensagem → resultado por criativo', async () => {
    await expect(asUser(db, seller.id, (tx) => createAdCodes(tx, org, { campaignName: 'Urovix Dez', lines: 'A / B' }))).rejects.toThrow();
    const camp = await asUser(db, owner.id, (tx) => createAdCodes(tx, org, { campaignName: 'Urovix Dez', lines: 'Homens 45+ / Vídeo depoimento\nHomens 45+ / Imagem\nAberto / Vídeo médico' }));
    // repetir não duplica e completa a mesma campanha
    expect(await asUser(db, owner.id, (tx) => createAdCodes(tx, org, { campaignName: 'urovix dez', lines: 'Homens 45+ / Imagem\nAberto / Carrossel' }))).toBe(camp);
    let rep = await asUser(db, owner.id, (tx) => adCodesReport(tx, org, { from: ago(30), to: today() }));
    expect(rep).toHaveLength(4);
    expect(new Set(rep.map((r) => r.code)).size).toBe(4);
    for (const r of rep) expect(r.code).toMatch(/^[A-Z0-9]{5}$/);
    const video = rep.find((r) => r.ad === 'Vídeo depoimento')!; const medico = rep.find((r) => r.ad === 'Vídeo médico')!;
    expect(video.adId).toBeNull();

    // importação da Meta: anúncios com o código no nome (como o Nutra mostra para copiar)
    const loginId = await asUser(db, owner.id, (tx) => storeAdLogin(tx, org, { provider: 'meta', externalUserId: '77', label: 'Dono', token: 'token-cod-teste', expiresAt: null }));
    await asUser(db, owner.id, (tx) => adAccountsDiscovered(tx, org, loginId, [{ id: 'act_9', name: 'Conta', currency: 'BRL', status: 'Ativa' }]));
    const acc = (await asUser(db, owner.id, (tx) => listAdAccounts(tx, org)))[0]!;
    await asUser(db, owner.id, (tx) => chooseAdAccounts(tx, org, { loginId, accountIds: [acc.id] }));
    await asService(db, (tx) => storeAdSync(tx, org, acc.id, ago(29), today(), [
      { day: ago(1), campaignId: '61', campaignName: 'Urovix Dezembro (nome diferente)', spendCents: 10000, impressions: 900, clicks: 40,
        adId: '7001', adName: `Vídeo depoimento [${video.code}]`, adsetId: '51', adsetName: 'Homens 45+', conversations: 7 },
      { day: ago(1), campaignId: '61', campaignName: 'Urovix Dezembro (nome diferente)', spendCents: 5000, impressions: 300, clicks: 9,
        adId: '7002', adName: `Médico — #${medico.code.toLowerCase()}`, adsetId: '52', adsetName: 'Aberto' },
    ], 'BRL'));
    rep = await asUser(db, owner.id, (tx) => adCodesReport(tx, org, { from: ago(30), to: today() }));
    // sem o WhatsApp oficial: as conversas iniciadas que a Meta contou aparecem no criativo
    expect(rep.find((r) => r.id === video.id)).toMatchObject({ adId: '7001', spendCents: 10000, clicks: 40, conversations: 7 });
    expect(rep.find((r) => r.id === medico.id)).toMatchObject({ adId: '7002', spendCents: 5000, conversations: 0 });
    const camp7 = (await asUser(db, owner.id, (tx) => marketingReport(tx, org, { from: ago(30), to: today(), group: 'campaign' }))).rows.find((r) => r.key === camp);
    expect(camp7).toMatchObject({ spendCents: 15000, conversations: 7 });
    // a campanha da Meta passa a contar na campanha dos códigos (sem criar outra)
    const links = await asService(db, (tx) => tx.query('select campaign_id from public.ad_platform_campaigns where organization_id = $1', [org]));
    expect(links.rows.map((r) => r.campaign_id)).toEqual([camp]);
    const dup = await asService(db, (tx) => tx.query("select count(*)::int n from public.campaigns where organization_id = $1 and name ilike 'Urovix Dezembro%'", [org]));
    expect(dup.rows[0].n).toBe(0);

    // pedido: quem vende cola a mensagem do cliente
    const productId = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'COD-1', name: 'Kit', priceCents: '300,00', costCents: '50,00', active: 'on' }));
    const customerId = await asUser(db, seller.id, (tx) => createCustomer(tx, org, { name: 'Cliente Código', phone: '5591972000001', tags: '' }));
    const orderId = await asUser(db, seller.id, (tx) => createOrder(tx, org, { customerId, items: [{ productId, quantity: 1 }], discountCents: '0', shippingCents: '0' }));
    await expect(asUser(db, seller.id, (tx) => setOrderAdCode(tx, org, { orderId, origin: 'Olá! Quero saber mais' }))).rejects.toThrow(/código/);
    await expect(asUser(db, other.id, (tx) => setOrderAdCode(tx, org, { orderId, origin: `#${video.code}` }))).rejects.toThrow(); // pedido de outra pessoa
    expect(await asUser(db, seller.id, (tx) => setOrderAdCode(tx, org, { orderId, origin: `Olá! Quero saber mais #${video.code}` }))).toEqual({ code: video.code });
    expect(await asUser(db, seller.id, (tx) => orderAdOrigin(tx, org, orderId))).toEqual({ key: 'ad:7001', code: video.code, ad: 'Vídeo depoimento', adset: 'Homens 45+', campaign: 'Urovix Dez' });
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId, axis: 'commercial', to: 'confirmed' }));

    // conversa pelo WhatsApp oficial vinda do anúncio 7002 (clique) e outra com o código digitado
    await asService(db, async (tx) => {
      await ingestInbound(tx, org, { waId: '5591972000002', name: 'Contato A', externalId: `wamid.COD${Date.now()}a`, kind: 'text', body: 'Oi', at: null });
      await attributeInbound(tx, org, '5591972000002', 'Oi', { sourceId: '7002', sourceType: 'ad', ctwaClid: 'clid-cod', headline: 'Médico' });
      await ingestInbound(tx, org, { waId: '5591972000003', name: 'Contato B', externalId: `wamid.COD${Date.now()}b`, kind: 'text', body: `quero #${video.code}`, at: null });
      await attributeInbound(tx, org, '5591972000003', `quero #${video.code}`, null);
    });
    rep = await asUser(db, owner.id, (tx) => adCodesReport(tx, org, { from: ago(30), to: today() }));
    // a mesma conversa não conta duas vezes: vale o maior número (Meta 7 × WhatsApp 1 no vídeo; Meta 0 × WhatsApp 1 no médico)
    expect(rep.find((r) => r.id === video.id)).toMatchObject({ orders: 1, revenueCents: 30000, conversations: 7 });
    expect(rep.find((r) => r.id === medico.id)).toMatchObject({ orders: 0, conversations: 1 });
    expect((await asUser(db, owner.id, (tx) => adCodesReport(tx, org, { from: ago(90), to: ago(60) }))).every((r) => r.spendCents === 0 && r.orders === 0)).toBe(true);

    // remover o criativo: o pedido fica só com a campanha
    await expect(asUser(db, seller.id, (tx) => deleteAdCode(tx, org, { adCodeId: video.id }))).rejects.toThrow();
    await asUser(db, owner.id, (tx) => deleteAdCode(tx, org, { adCodeId: video.id }));
    expect(await asUser(db, owner.id, (tx) => orderAdOrigin(tx, org, orderId))).toBeNull();
    const o = await asService(db, (tx) => tx.query('select campaign_id from public.orders where id = $1', [orderId]));
    expect(o.rows[0].campaign_id).toBe(camp);
  });

  it('palavras comuns não viram código; quem é de fora não vê', async () => {
    const outsider = await createUser(db, 'cod-fora');
    await expect(asUser(db, outsider.id, (tx) => adCodesReport(tx, org, { from: ago(7), to: today() }))).rejects.toThrow();
    const r = await asService(db, (tx) => tx.query("select private.ad_code_find($1, 'Quero saber MAIS sobre o kit') as f", [org]));
    expect(r.rows[0].f).toBeNull();
  });
});

describe('mensagem pronta do WhatsApp', () => {
  it('termina com #código e é achada pelo Nutra', async () => {
    const { adCodeMessage } = await import('@nutra/domain');
    expect(adCodeMessage('WUL5R')).toBe('Olá! Quero iniciar minha consulta gratuita! #WUL5R');
  });
});
