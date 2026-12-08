import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db } from '@nutra/database';
import {
  adAccountsDiscovered, addMember, attributeInbound, chooseAdAccounts, connectWhatsapp, createCustomer, createOrder, createOrganization, customerJourney,
  funnelStepStats, ingestInbound, journeyLive, listAdAccounts, originLabel, recordReplyId, saveFunnel, saveProduct, setFunnelEnabled, storeAdLogin,
  storeAdSync, transitionOrder,
} from '@nutra/domain';
import { drainOnce } from '@nutra/events/outbox';
import { funnelConsumer, runFunnels } from '@nutra/automation-engine';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const day = (offset: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date(Date.now() - offset * 86400_000));

d('Jornada do cliente: anúncio → funil → atendente → venda (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let seller: { id: string; email: string }; let outsider: { id: string }; let org: string;
  let seq = 0;
  const fakeFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null;
    if (body?.typing_indicator) return new Response(JSON.stringify({ success: true }), { status: 200 });
    return new Response(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: `wamid.JOUT${++seq}` }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const deps = () => ({ run: <T,>(fn: (tx: import('@nutra/database').Tx) => Promise<T>) => asService(db, fn),
    whatsapp: { token: 'test-token-xyz', version: 'v27.0', appId: null, appSecret: null }, fetch: fakeFetch, sleep: async () => {} });
  const drain = async () => { for (let i = 0; i < 5; i++) { const r = await drainOnce(db, [funnelConsumer()], 200); if (!r.published && !r.failed) break; } };

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'jr-dono'); seller = await createUser(db, 'jr-vend'); outsider = await createUser(db, 'jr-fora');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Jornada', slug: uniqueSlug('jr') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => connectWhatsapp(tx, org, { phoneNumberId: String(700000000000 + Math.floor(Math.random() * 1e9)), wabaId: '123456789', display: '+55 91 0000-0000' }));
    // conta de anúncios com um criativo importado (nome, conjunto e campanha vêm da Meta)
    const loginId = await asUser(db, owner.id, (tx) => storeAdLogin(tx, org, { provider: 'meta', externalUserId: '42', label: 'Gestor', token: 'token-meta-jr-teste', expiresAt: null }));
    await asUser(db, owner.id, (tx) => adAccountsDiscovered(tx, org, loginId, [{ id: 'act_jr', name: 'Conta', currency: 'BRL', status: 'Ativa' }]));
    const acc = (await asUser(db, owner.id, (tx) => listAdAccounts(tx, org)))[0]!;
    await asUser(db, owner.id, (tx) => chooseAdAccounts(tx, org, { loginId, accountIds: [acc.id] }));
    await asService(db, (tx) => storeAdSync(tx, org, acc.id, day(3), day(0), [
      { day: day(1), campaignId: '601', campaignName: 'Emagrecimento WhatsApp', spendCents: 5000, impressions: 900, clicks: 40, adId: '9101', adName: 'Vídeo antes e depois', adsetId: '811', adsetName: 'Mulheres 30-45' },
    ], 'BRL'));
  });
  afterAll(() => db.end());

  it('o administrador acompanha cada etapa ao vivo e sabe de qual criativo veio a venda', async () => {
    const funnel = await asUser(db, owner.id, (tx) => saveFunnel(tx, org, { name: 'Anúncio emagrecer', trigger: 'ad', keywords: [], campaignIds: [], adIds: ['9101'], flow: { start: 'q', nodes: [
      { id: 'q', type: 'question', text: 'Qual o seu objetivo?', options: [{ id: 'o1', label: 'Emagrecer', next: 'h' }, { id: 'o2', label: 'Disposição', next: 'h' }],
        listButton: 'Ver opções', otherNext: null, timeout: null, timeoutNext: null, typing: 0, x: 0, y: 0 },
      { id: 'h', type: 'handoff', note: 'Lead do anúncio', x: 0, y: 0 },
    ] } }));
    await asUser(db, owner.id, (tx) => setFunnelEnabled(tx, org, { funnelId: funnel, enabled: 'true' }));

    // 1) clique no anúncio: a primeira mensagem traz o anúncio de origem
    const wa = '5591977770001';
    await asService(db, async (tx) => {
      await ingestInbound(tx, org, { waId: wa, name: 'Joana Lima', externalId: 'wamid.JIN1', kind: 'text', body: 'Oi, vi o anúncio', at: null });
      await attributeInbound(tx, org, wa, 'Oi, vi o anúncio', { sourceId: '9101', sourceType: 'ad', ctwaClid: 'clid-jr', headline: 'Seque em 30 dias' });
    });
    await drain();
    let live = await asUser(db, owner.id, (tx) => journeyLive(tx, org));
    expect(live.inFunnel).toBe(1);
    expect(live).toMatchObject({ contactsToday: 1, contactsTodayAd: 1 });
    const contact = live.feed.find((e) => e.kind === 'contact')!;
    expect(contact.who).toBe('Joana');
    expect(contact.origin).toMatchObject({ adId: '9101', adName: 'Vídeo antes e depois', adset: 'Mulheres 30-45', platformCampaign: 'Emagrecimento WhatsApp' });
    expect(originLabel(contact.origin)).toBe('Vídeo antes e depois');
    expect(live.feed.some((e) => e.kind === 'funnel' && e.text === 'Anúncio emagrecer')).toBe(true);

    // 2) percorre o funil e é passada para a atendente
    await runFunnels(deps());
    await asService(db, async (tx) => {
      await ingestInbound(tx, org, { waId: wa, name: 'Joana Lima', externalId: 'wamid.JIN2', kind: 'interactive', body: 'Emagrecer', at: null });
      await recordReplyId(tx, org, 'wamid.JIN2', 'q.o1');
    });
    await drain();
    await runFunnels(deps());
    live = await asUser(db, owner.id, (tx) => journeyLive(tx, org));
    expect(live).toMatchObject({ inFunnel: 0, waitingAttendant: 1 });
    expect(live.feed.find((e) => e.kind === 'answer')!.text).toBe('Emagrecer');
    expect(live.feed.some((e) => e.kind === 'handoff')).toBe(true);

    // 3) a atendente responde: sai da espera
    const conv = (await asService(db, (tx) => tx.query('select id from public.conversations where organization_id = $1 and contact_wa_id = $2', [org, wa]))).rows[0]!.id as string;
    await asService(db, (tx) => tx.query(`insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, status, author_user_id)
      values ($1, $2, 'out', 'text', 'Oi Joana, aqui é a vendedora', 'sent', $3)`, [org, conv, seller.id]));
    live = await asUser(db, owner.id, (tx) => journeyLive(tx, org));
    expect(live.waitingAttendant).toBe(0);
    expect(live.feed.some((e) => e.kind === 'attendant')).toBe(true);

    // 4) venda fechada na conversa: herda a origem e aparece no ranking de criativos do dia
    const productId = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'JR-1', name: 'Kit 30 dias', priceCents: '197,00', costCents: '40,00', active: 'on' }));
    let customerId = (await asService(db, (tx) => tx.query('select customer_id from public.conversations where id = $1', [conv]))).rows[0]!.customer_id as string | null;
    if (!customerId) {
      customerId = await asUser(db, seller.id, (tx) => createCustomer(tx, org, { name: 'Joana Lima', phone: wa, tags: '' }));
      await asService(db, (tx) => tx.query('update public.conversations set customer_id = $2 where id = $1', [conv, customerId]));
    }
    const orderId = await asUser(db, seller.id, (tx) => createOrder(tx, org, { customerId, conversationId: conv, items: [{ productId, quantity: 1 }], discountCents: '0', shippingCents: '0' }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId, axis: 'commercial', to: 'confirmed' }));
    live = await asUser(db, owner.id, (tx) => journeyLive(tx, org));
    expect(live).toMatchObject({ salesToday: 1, salesTodayCents: 19700, salesTodayAd: 1, salesTodayAdCents: 19700 });
    expect(live.creatives[0]).toMatchObject({ contacts: 1, orders: 1, cents: 19700, origin: { adName: 'Vídeo antes e depois' } });
    const sale = live.feed.find((e) => e.kind === 'sale')!;
    expect(sale).toMatchObject({ orderId, cents: 19700, origin: { adName: 'Vídeo antes e depois' } });

    // 5) linha do tempo do cliente, pela conversa e pelo pedido
    const byConv = (await asUser(db, owner.id, (tx) => customerJourney(tx, org, { conversationId: conv })))!;
    expect(byConv.ctwa).toBe(true);
    expect(byConv.origin).toMatchObject({ adName: 'Vídeo antes e depois', campaign: 'Emagrecimento WhatsApp' });
    expect(byConv.events.map((e) => e.kind)).toEqual(['contact', 'funnel', 'answer', 'handoff', 'attendant', 'order_created', 'sale']);
    // outro pedido do mesmo cliente, fora deste atendimento, não entra na jornada do anúncio
    const other = await asUser(db, seller.id, (tx) => createOrder(tx, org, { customerId, items: [{ productId, quantity: 2 }], discountCents: '0', shippingCents: '0' }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: other, axis: 'commercial', to: 'confirmed' }));
    expect((await asUser(db, owner.id, (tx) => customerJourney(tx, org, { conversationId: conv })))!.events).toHaveLength(byConv.events.length);
    const byOrder = (await asUser(db, owner.id, (tx) => customerJourney(tx, org, { orderId })))!;
    expect(byOrder.origin?.adName).toBe('Vídeo antes e depois');
    expect(byOrder.events.at(-1)!.kind).toBe('sale');

    // 6) funil: quantos chegaram em cada passo e qual botão escolheram
    const stats = await asUser(db, owner.id, (tx) => funnelStepStats(tx, org, funnel));
    expect(stats).toMatchObject({ started: 1, reached: { q: 1, h: 1 }, answers: { q: { Emagrecer: 1 } } });

    // permissões: quem não é da empresa não vê nada; vendedora não vê o painel do administrador
    await expect(asUser(db, outsider.id, (tx) => journeyLive(tx, org))).rejects.toThrow();
    await expect(asUser(db, outsider.id, (tx) => customerJourney(tx, org, { conversationId: conv }))).rejects.toThrow();
    await expect(asUser(db, seller.id, (tx) => journeyLive(tx, org))).rejects.toThrow();
  });
});
