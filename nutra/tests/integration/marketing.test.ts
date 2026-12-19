import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addMember, attributeInbound, capiOrderEventEnqueue, capiOrderEventPrepare, capiOrderEventResult, capiOrderEventTargets, capiPrepare, capiResult, capiSummary, claimConversation, createCampaign, createCustomer, createDemoOrganization, createOrder, createOrganization,
  getConversation, ingestInbound, linkAdToCampaign, listAdSpend, listCampaigns, marketingReport, trafficDashboard, receiveOrder, recordAdSpend, saveProduct,
  setConversationCampaign, setOrderCampaign, trackingSummary, transitionOrder, updateCampaign, campaignUtmLink, campaignWhatsAppLink,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
let seq = 0;
const wamid = () => `wamid.MKT${Date.now()}${++seq}`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());

d('Fase 6 · Marketing (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let mkt: { id: string; email: string }; let seller: { id: string; email: string };
  let org: string; let product: string;

  const arrive = async (waId: string, body: string, ref: { sourceId: string; headline?: string } | null = null) => {
    await asService(db, async (tx) => {
      const id = await ingestInbound(tx, org, { waId, name: 'Contato Teste', externalId: wamid(), kind: 'text', body, at: null });
      if (id !== null) await attributeInbound(tx, org, waId, body, ref ? { sourceId: ref.sourceId, sourceType: 'ad', ctwaClid: 'clid', headline: ref.headline ?? null } : null);
    });
    return (await asService(db, (tx) => tx.query('select * from public.conversations where organization_id = $1 and contact_wa_id = $2', [org, waId]))).rows[0]!;
  };

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'mk-dono'); mkt = await createUser(db, 'mk-mkt'); seller = await createUser(db, 'mk-vend');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Marketing', slug: uniqueSlug('mk') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: mkt.email, role: 'marketing' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    product = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'MK-1', name: 'Produto teste', priceCents: '100,00', costCents: '10', active: 'on' }));
  });
  afterAll(() => db.end());

  it('marketing cria campanha com código único; vendedor vê mas não cria; ID de anúncio inválido é recusado', async () => {
    const id = await asUser(db, mkt.id, (tx) => createCampaign(tx, org, { name: 'Reels Colágeno', platform: 'meta', adIds: '1202200000001\n1202200000002' }));
    const list = await asUser(db, seller.id, (tx) => listCampaigns(tx, org));
    const c = list.find((x) => x.id === id)!;
    expect(c.code).toMatch(/^[A-Z0-9]{5}$/);
    expect(c.adIds).toEqual(['1202200000001', '1202200000002']);
    await expect(asUser(db, seller.id, (tx) => createCampaign(tx, org, { name: 'X', platform: 'meta' }))).rejects.toThrow();
    await expect(asUser(db, mkt.id, (tx) => createCampaign(tx, org, { name: 'Ruim', platform: 'meta', adIds: 'id com espaço<script>' }))).rejects.toThrow();
    await expect(asUser(db, seller.id, (tx) => listAdSpend(tx, org))).rejects.toThrow();
  });

  it('atribuição automática: anúncio Click-to-WhatsApp, código na mensagem, primeiro toque; reentrega não reatribui', async () => {
    const [meta] = await asUser(db, mkt.id, (tx) => listCampaigns(tx, org));
    const google = await asUser(db, mkt.id, (tx) => createCampaign(tx, org, { name: 'Pesquisa', platform: 'google' }));
    const gcode = (await asUser(db, mkt.id, (tx) => listCampaigns(tx, org))).find((c) => c.id === google)!.code;

    const a = await arrive('5591970000001', 'Oi, vi o anúncio', { sourceId: '1202200000002', headline: 'Colágeno' });
    expect(a.campaign_id).toBe(meta!.id); expect(a.attribution).toBe('ad_referral'); expect(a.ad_headline).toBe('Colágeno');

    const b = await arrive('5591970000002', `Olá! Quero saber mais #${gcode.toLowerCase()}`);
    expect(b.campaign_id).toBe(google); expect(b.attribution).toBe('code');

    // Primeiro toque: a mensagem seguinte com outro código não muda a origem
    const b2 = await arrive('5591970000002', `#${meta!.code}`);
    expect(b2.campaign_id).toBe(google);

    const none = await arrive('5591970000003', 'Bom dia #ZZZZZ');
    expect(none.campaign_id).toBeNull();

    // Anúncio desconhecido fica registrado e aparece como "anúncio sem campanha"
    const u = await arrive('5591970000004', 'Oi', { sourceId: '999000111', headline: 'Promo inverno' });
    expect(u.campaign_id).toBeNull(); expect(u.ad_source_id).toBe('999000111');
    const s = await asUser(db, mkt.id, (tx) => trackingSummary(tx, org, { from: today(), to: today() }));
    expect(s.unmappedAds.map((x) => x.sourceId)).toContain('999000111');

    // Ligar o anúncio à campanha atribui as conversas já recebidas
    await asUser(db, mkt.id, (tx) => linkAdToCampaign(tx, org, { campaignId: meta!.id, adId: '999000111' }));
    const u2 = (await asService(db, (tx) => tx.query('select campaign_id, attribution from public.conversations where id = $1', [u.id]))).rows[0]!;
    expect(u2.campaign_id).toBe(meta!.id); expect(u2.attribution).toBe('ad_referral');

    // Atribuir é só do serviço
    await expect(asUser(db, owner.id, (tx) => attributeInbound(tx, org, '5591970000003', `#${gcode}`, null))).rejects.toThrow();
  });

  it('pedido criado no atendimento herda a origem; equipe corrige a origem; relatório calcula CPA e ROAS sobre o recebido', async () => {
    const meta = (await asUser(db, mkt.id, (tx) => listCampaigns(tx, org))).find((c) => c.platform === 'meta');
    const conv = await arrive('5591970000010', 'Quero', { sourceId: '1202200000001' });
    const cust = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Cliente Teste', phone: '5591970000010', tags: '' }));
    await asService(db, (tx) => tx.query('update public.conversations set customer_id = $2 where id = $1', [conv.id, cust]));
    await asUser(db, seller.id, (tx) => claimConversation(tx, org, conv.id));
    const o1 = await asUser(db, seller.id, (tx) => createOrder(tx, org, { customerId: cust, conversationId: conv.id, items: [{ productId: product, quantity: 2 }], discountCents: '0', shippingCents: '0' }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: o1, axis: 'commercial', to: 'confirmed' }));
    const row = (await asService(db, (tx) => tx.query('select campaign_id, attribution from public.orders where id = $1', [o1]))).rows[0]!;
    expect(row.campaign_id).toBe(meta!.id); expect(row.attribution).toBe('conversation');

    // Pedido avulso, sem origem; depois marcado manualmente
    const o2 = await asUser(db, owner.id, (tx) => createOrder(tx, org, { customerId: cust, items: [{ productId: product, quantity: 1 }], discountCents: '0', shippingCents: '0' }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: o2, axis: 'commercial', to: 'confirmed' }));

    await asUser(db, mkt.id, (tx) => recordAdSpend(tx, org, { campaignId: meta!.id, day: today(), spendCents: '50,00', clicks: '10' }));
    await asUser(db, mkt.id, (tx) => recordAdSpend(tx, org, { campaignId: meta!.id, day: today(), spendCents: '80,00', clicks: '12' }));  // substitui
    await expect(asUser(db, mkt.id, (tx) => recordAdSpend(tx, org, { campaignId: meta!.id, day: '2999-01-01', spendCents: '1,00' }))).rejects.toThrow(/futuro/);

    await asUser(db, owner.id, (tx) => receiveOrder(tx, org, { orderId: o1, amountCents: '100,00', method: 'pix' }));
    let r = await asUser(db, mkt.id, (tx) => marketingReport(tx, org, { from: today(), to: today(), group: 'campaign' }));
    const m = r.rows.find((x) => x.key === meta!.id)!;
    expect(m.spendCents).toBe(8000); expect(m.clicks).toBe(12);
    expect(m.orders).toBe(1); expect(m.revenueCents).toBe(20000); expect(m.receivedCents).toBe(10000);
    expect(m.cpaCents).toBe(8000); expect(m.roas).toBe(1.25); expect(m.roasBooked).toBe(2.5);
    expect(r.rows.find((x) => x.key === 'none')!.orders).toBe(1);
    expect(r.totals.orders).toBe(2); expect(r.totals.attributedOrders).toBe(1);
    // por dia, o pedido sem origem conta como pedido, mas não como venda de anúncio: os totais são os mesmos de qualquer agrupamento
    const byDay = await asUser(db, mkt.id, (tx) => marketingReport(tx, org, { from: today(), to: today(), group: 'day' }));
    expect(byDay.totals).toEqual(r.totals);
    expect(byDay.rows[0]).toMatchObject({ orders: 2, cpaCents: 8000, roas: 1.25, roasBooked: 2.5 });

    await asUser(db, owner.id, (tx) => setOrderCampaign(tx, org, { orderId: o2, campaignId: meta!.id }));
    r = await asUser(db, mkt.id, (tx) => marketingReport(tx, org, { from: today(), to: today(), group: 'platform' }));
    expect(r.rows.find((x) => x.key === 'meta')!.orders).toBe(2);
    await expect(asUser(db, mkt.id, (tx) => setOrderCampaign(tx, org, { orderId: o2, campaignId: null }))).rejects.toThrow();

    // Dashboard de tráfego: mesmos números do relatório, mais funil, horas, dias da semana e período anterior
    const d = await asUser(db, mkt.id, (tx) => trafficDashboard(tx, org, { from: today(), to: today() }));
    expect(d.totals.spendCents).toBe(8000); expect(d.totals.clicks).toBe(12);
    expect(d.totals.orders).toBe(2); expect(d.totals.attributedOrders).toBe(2);
    expect(d.hours).toHaveLength(24); expect(d.weekdays).toHaveLength(7);
    expect(d.hours.reduce((a, h) => a + h.orders, 0)).toBe(2);
    expect(d.weekdays.reduce((a, w) => a + w.orders, 0)).toBe(2);
    expect(d.prevTo < d.from).toBe(true); expect(d.prev.orders).toBe(0);
    expect(d.platforms.find((x) => x.key === 'meta')!.orders).toBe(2);
    // lucro = vendido atribuído − custo congelado dos itens − investido
    const cost = Number((await asService(db, (tx) => tx.query('select sum(quantity * unit_cost_cents)::bigint c from public.order_items where order_id = any($1)', [[o1, o2]]))).rows[0]!.c);
    expect(d.totals.attributedCostCents).toBe(cost);
    expect(d.totals.profitCents).toBe(30000 - cost - 8000);
    expect(d.campaigns.find((x) => x.key === meta!.id)!.profitCents).toBe(30000 - cost - 8000);

    // compra devolvida para a Meta: só a venda que veio do clique no anúncio; uma vez por pedido
    await expect(asUser(db, owner.id, (tx) => capiPrepare(tx, org, o1))).rejects.toThrow();
    const prep = await asService(db, (tx) => capiPrepare(tx, org, o1));
    expect(prep).toMatchObject({ orderId: o1, valueCents: 20000, ctwaClid: 'clid', wabaId: null });
    expect((await asService(db, (tx) => capiPrepare(tx, org, o2))).skip).toMatch(/sem clique/);
    await asService(db, (tx) => capiResult(tx, org, o1, 'waiting', 'Aguardando o token'));
    expect(await asUser(db, mkt.id, (tx) => capiSummary(tx, org))).toMatchObject({ sent: 0, waiting: 1, failed: 0, lastReason: 'Aguardando o token' });
    await asService(db, (tx) => capiResult(tx, org, o1, 'sent', null));
    expect((await asService(db, (tx) => capiPrepare(tx, org, o1))).skip).toBe('já enviado');
    await asService(db, (tx) => capiResult(tx, org, o1, 'failed', 'não deve sobrescrever'));
    expect(await asUser(db, mkt.id, (tx) => capiSummary(tx, org))).toMatchObject({ sent: 1, sentValueCents: 20000, waiting: 0, failed: 0 });

    // etapas do pedido para a Meta: só depois da compra do mesmo pedido, uma de cada tipo, sem valor
    await expect(asUser(db, owner.id, (tx) => capiOrderEventEnqueue(tx, org, o1, 'logistics', 'posted'))).rejects.toThrow();
    expect((await asService(db, (tx) => capiOrderEventEnqueue(tx, org, o2, 'logistics', 'posted'))).skip).toMatch(/sem clique/);
    expect((await asService(db, (tx) => capiOrderEventEnqueue(tx, org, o1, 'logistics', 'in_transit'))).skip).toBe('etapa sem evento');
    expect(await asService(db, (tx) => capiOrderEventEnqueue(tx, org, o1, 'logistics', 'posted'))).toEqual({ eventName: 'OrderShipped' });
    expect(await asService(db, (tx) => capiOrderEventEnqueue(tx, org, o1, 'logistics', 'posted'))).toEqual({ eventName: 'OrderShipped' });
    expect(await asService(db, (tx) => capiOrderEventEnqueue(tx, org, o1, 'financial', 'frustrated'))).toEqual({ eventName: 'OrderCanceled' });
    expect(await asService(db, (tx) => capiOrderEventEnqueue(tx, org, o1, 'commercial', 'canceled'))).toEqual({ eventName: 'OrderCanceled' });
    const rows = (await asService(db, (tx) => tx.query<{ event_name: string }>('select event_name from public.ad_order_events where order_id = $1 order by event_name', [o1]))).rows;
    expect(rows.map((x) => x.event_name)).toEqual(['OrderCanceled', 'OrderShipped']);
    const targets = await asService(db, (tx) => capiOrderEventTargets(tx, 200));
    expect(targets.filter((t) => t.orderId === o1).map((t) => t.eventName).sort()).toEqual(['OrderCanceled', 'OrderShipped']);
    await expect(asUser(db, owner.id, (tx) => capiOrderEventTargets(tx, 10))).rejects.toThrow();
    expect(await asService(db, (tx) => capiOrderEventPrepare(tx, org, o1, 'OrderShipped'))).toMatchObject({ eventName: 'OrderShipped', ctwaClid: 'clid', wabaId: null });
    await asService(db, (tx) => capiOrderEventResult(tx, org, o1, 'OrderShipped', 'sent', null));
    expect((await asService(db, (tx) => capiOrderEventPrepare(tx, org, o1, 'OrderShipped'))).skip).toBe('já enviado');
    // compra ainda não enviada → a etapa espera
    await asService(db, (tx) => tx.query(`update public.ad_conversion_events set status = 'waiting' where order_id = $1`, [o1]));
    expect((await asService(db, (tx) => capiOrderEventPrepare(tx, org, o1, 'OrderCanceled'))).hold).toMatch(/compra/);
    await asService(db, (tx) => tx.query(`update public.ad_conversion_events set status = 'sent' where order_id = $1`, [o1]));
    await asService(db, (tx) => capiOrderEventResult(tx, org, o1, 'OrderCanceled', 'failed', 'recusado'));
    expect(await asUser(db, mkt.id, (tx) => capiSummary(tx, org))).toMatchObject({
      sent: 1, sentValueCents: 20000, orderEvents: { OrderShipped: 1, OrderDelivered: 0, OrderCanceled: 0, OrderReturned: 0 }, orderEventsWaiting: 0, orderEventsFailed: 1,
    });

    const outsider = await createUser(db, 'mk-fora');
    await expect(asUser(db, outsider.id, (tx) => trafficDashboard(tx, org, {}))).rejects.toThrow();

    // Vendedor responsável informa a origem do atendimento (system message registrada)
    const g = (await asUser(db, mkt.id, (tx) => listCampaigns(tx, org))).find((c) => c.platform === 'google')!;
    await asUser(db, seller.id, (tx) => setConversationCampaign(tx, org, { conversationId: conv.id, campaignId: g.id }));
    const view = await asUser(db, seller.id, (tx) => getConversation(tx, org, conv.id));
    expect(view.conversation.origin.campaignId).toBe(g.id); expect(view.conversation.origin.attribution).toBe('manual');
    expect(view.messages.some((x) => x.body?.startsWith('Origem: Pesquisa'))).toBe(true);
    // pedido manual não é sobrescrito; o herdado acompanha a conversa
    const after = (await asService(db, (tx) => tx.query('select id, campaign_id from public.orders where id = any($1)', [[o1, o2]]))).rows;
    expect(after.find((x) => x.id === o1)!.campaign_id).toBe(g.id);
    expect(after.find((x) => x.id === o2)!.campaign_id).toBe(meta!.id);

    // Arquivada deixa de atribuir automaticamente
    await asUser(db, mkt.id, (tx) => updateCampaign(tx, org, { campaignId: g.id, name: g.name, platform: g.platform, status: 'archived' }));
    const late = await arrive('5591970000020', `#${g.code}`);
    expect(late.campaign_id).toBeNull();
  });

  it('links de rastreio: wa.me com o código e UTM com utm_content', () => {
    expect(campaignWhatsAppLink('+55 (91) 99999-0000', 'AB12C')).toBe('https://wa.me/5591999990000?text=Ol%C3%A1!%20Quero%20saber%20mais%20%23AB12C');
    expect(campaignUtmLink('https://loja.exemplo/p?x=1', { code: 'AB12C', utmSource: 'facebook', utmMedium: 'paid_social', utmCampaign: 'col' }))
      .toBe('https://loja.exemplo/p?x=1&utm_source=facebook&utm_medium=paid_social&utm_campaign=col&utm_content=AB12C');
    expect(campaignUtmLink('javascript:alert(1)', { code: 'A', utmSource: null, utmMedium: null, utmCampaign: null })).toBeNull();
  });

  it('demonstração ganha campanhas, investimento e atribuição; organização real fica vazia', async () => {
    const u = await createUser(db, 'mk-demo');
    const demo = await asUser(db, u.id, (tx) => createDemoOrganization(tx));
    const r = await asUser(db, u.id, (tx) => marketingReport(tx, demo, {}));
    expect(r.totals.spendCents).toBeGreaterThan(0);
    expect(r.totals.attributedOrders).toBeGreaterThan(0);
    const t = await asUser(db, u.id, (tx) => trackingSummary(tx, demo, {}));
    expect(t.unmappedAds.length).toBeGreaterThan(0);
    const real = await asUser(db, owner.id, (tx) => tx.query('select count(*)::int n from public.campaigns where organization_id <> $1 and organization_id in (select id from public.organizations where not is_demo) and name like $2', [org, '%Reels — %']));
    expect(real.rows[0]!.n).toBe(0);
  });
});
