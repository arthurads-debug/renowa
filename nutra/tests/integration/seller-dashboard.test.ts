import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addCommissionVersion, addMember, adAccountsDiscovered, chooseAdAccounts, createCommissionPlan, createOrganization, findCustomerByPhone, listAdAccounts,
  listSellerCampaigns, quickOrder, receiveOrder, saveProduct, sellerDashboard, setCampaignSeller, storeAdLogin, storeAdSync,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());

d('Painel da vendedora: gasto por campanha, CPA, comissão e lançamento rápido (Postgres real)', () => {
  let db: Db; let org: string; let product: string; let campaignId: string;
  let owner: { id: string; email: string }; let seller: { id: string; email: string }; let other: { id: string; email: string };
  const address = { zip: '66035-000', street: 'Av. Teste', number: '100', district: 'Centro', city: 'Belém', state: 'pa' };

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'sd-dono'); seller = await createUser(db, 'sd-vend'); other = await createUser(db, 'sd-vend2');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Painel vendedora', slug: uniqueSlug('sd') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: other.email, role: 'seller' }));
    product = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'SD-1', name: 'Produto SD', priceCents: '200,00', costCents: '20', active: 'on' }));
    const plan = await asUser(db, owner.id, (tx) => createCommissionPlan(tx, org, { name: 'Padrão' }));
    await asUser(db, owner.id, (tx) => addCommissionVersion(tx, org, { planId: plan, effectiveFrom: '2020-01-01', ratePercent: '10' }));
    // uma campanha com R$ 100 de gasto hoje e 4 conversas
    const l = await asUser(db, owner.id, (tx) => storeAdLogin(tx, org, { provider: 'meta', externalUserId: '303', label: 'Perfil SD', token: 'token-sd-teste', expiresAt: null }));
    await asUser(db, owner.id, (tx) => adAccountsDiscovered(tx, org, l, [{ id: 'act_303', name: 'Conta SD', currency: 'BRL', status: 'Ativa' }]));
    const acc = (await asUser(db, owner.id, (tx) => listAdAccounts(tx, org))).find((a) => a.externalId === 'act_303')!.id;
    await asUser(db, owner.id, (tx) => chooseAdAccounts(tx, org, { loginId: l, accountIds: [acc] }));
    await asService(db, (tx) => storeAdSync(tx, org, acc, today(), today(), [
      { day: today(), campaignId: 'csd', campaignName: 'Campanha da Ana', spendCents: 10000, impressions: 1000, clicks: 20, conversations: 4, adId: 'ad-sd', adName: 'Anúncio SD' }], 'BRL'));
    campaignId = (await asUser(db, owner.id, (tx) => listSellerCampaigns(tx, org)))[0]!.id;
  });
  afterAll(() => db.end());

  it('lançamento rápido: cria cliente, CPF, endereço e pedido confirmado em nome da vendedora; telefone repetido reaproveita o cliente', async () => {
    const id = await asUser(db, seller.id, (tx) => quickOrder(tx, org, {
      name: 'Maria Teste', phone: '(91) 99888-7766', cpf: '529.982.247-25', ...address, items: [{ productId: product, quantity: 2 }], discountCents: '0', shippingCents: '0' }));
    const o = (await asService(db, (tx) => tx.query('select seller_user_id, commercial_status, logistics_status, total_cents, shipping_address from public.orders where id = $1', [id]))).rows[0];
    expect(o).toMatchObject({ seller_user_id: seller.id, commercial_status: 'confirmed', logistics_status: 'awaiting_shipment' });
    expect(Number(o.total_cents)).toBe(40000);
    expect(o.shipping_address).toMatchObject({ zip: '66035000', city: 'Belém', state: 'PA' });

    const found = await asUser(db, seller.id, (tx) => findCustomerByPhone(tx, org, '91998887766'));
    expect(found).toMatchObject({ name: 'Maria Teste', cpf: '52998224725', address: { zip: '66035000', number: '100' } });

    // mesmo telefone e endereço: não duplica cliente nem endereço; rascunho quando não confirma
    const id2 = await asUser(db, seller.id, (tx) => quickOrder(tx, org, {
      name: 'Maria T.', phone: '91998887766', ...address, items: [{ productId: product, quantity: 1 }], discountCents: '0', shippingCents: '0', confirm: '0' }));
    const counts = (await asService(db, (tx) => tx.query(`select (select count(*) from public.customers where organization_id = $1)::int as c,
      (select count(*) from public.customer_addresses where organization_id = $1)::int as a,
      (select commercial_status from public.orders where id = $2) as s`, [org, id2]))).rows[0];
    expect(counts).toEqual({ c: 1, a: 1, s: 'draft' });

    await expect(asUser(db, seller.id, (tx) => quickOrder(tx, org, { name: 'X', phone: '1', ...address, items: [], discountCents: '0', shippingCents: '0' }))).rejects.toThrow();
  });

  it('painel: gasto só das campanhas da vendedora, CPA, comissão liberada e prevista; colega e vendedora não veem outra pessoa', async () => {
    const t = today();
    // sem campanha ligada, sem gasto
    let p = await asUser(db, seller.id, (tx) => sellerDashboard(tx, org, { from: t, to: t }));
    expect(p.ads).toMatchObject({ spend: 0, campaigns: 0 });
    expect(p.totals).toMatchObject({ soldCount: 1, soldCents: 40000 });
    expect(p.hourly).toBe(true);
    expect(p.series).toHaveLength(24);
    expect(p.commission).toMatchObject({ rateBp: 1000, forecast: 4000, forecastOrders: 1, all: 0 });

    // só o gestor de marketing liga campanha; a vendedora não pode
    await expect(asUser(db, seller.id, (tx) => setCampaignSeller(tx, org, { campaignId, userId: seller.id }))).rejects.toThrow();
    await asUser(db, owner.id, (tx) => setCampaignSeller(tx, org, { campaignId, userId: seller.id }));

    // pedido pago: comissão liberada de 10%
    const paid = (await asService(db, (tx) => tx.query(`select id from public.orders where organization_id = $1 and commercial_status = 'confirmed'`, [org]))).rows[0]!.id as string;
    await asUser(db, owner.id, (tx) => receiveOrder(tx, org, { orderId: paid, amountCents: '400,00', method: 'pix' }));

    p = await asUser(db, seller.id, (tx) => sellerDashboard(tx, org, { from: t, to: t }));
    expect(p.ads).toMatchObject({ spend: 10000, conversations: 4, campaigns: 1 });
    expect(p.ads.byCampaign).toEqual([{ name: 'Campanha da Ana', spend: 10000, conversations: 4 }]);
    expect(p.totals).toMatchObject({ paidCount: 1, paidCents: 40000 });
    expect(p.commission).toMatchObject({ today: 4000, week: 4000, month: 4000, all: 4000, period: 4000, forecast: 0 });
    expect(p.series.reduce((s, x) => s + x.paid, 0)).toBe(40000);
    expect(p.recent.map((r) => r.customer)).toEqual(['Maria Teste', 'Maria Teste']);
    expect(p.topProducts[0]).toMatchObject({ name: 'Produto SD', qty: 2 });
    expect(p.tiers).toEqual([]); // organização nova: placas só pelas sugeridas em Premiações

    // 7 dias: um ponto por dia, com o gasto do dia
    const week = await asUser(db, seller.id, (tx) => sellerDashboard(tx, org, { from: new Date(Date.parse(`${t}T12:00:00Z`) - 6 * 864e5).toISOString().slice(0, 10), to: t }));
    expect(week.series).toHaveLength(7);
    expect(week.series.at(-1)!.spend).toBe(10000);

    // a outra vendedora não tem o gasto da campanha, nem pode ver o painel da colega; o gestor pode
    expect((await asUser(db, other.id, (tx) => sellerDashboard(tx, org, { from: t, to: t }))).ads.spend).toBe(0);
    await expect(asUser(db, other.id, (tx) => sellerDashboard(tx, org, { userId: seller.id, from: t, to: t }))).rejects.toThrow();
    expect((await asUser(db, owner.id, (tx) => sellerDashboard(tx, org, { userId: seller.id, from: t, to: t }))).commission.all).toBe(4000);
  });
});
