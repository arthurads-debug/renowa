import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { adAccountsDiscovered, addMember, chooseAdAccounts, createOrganization, listAdAccounts, quickOrder, receiveOrder, salesFunnelCampaigns, salesFunnelReport, saveProduct, storeAdLogin, storeAdSync } from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());

d('Funil de vendas (Postgres real)', () => {
  let db: Db; let org: string; const id = {} as Record<'dono' | 'vend' | 'mkt', { id: string; email: string }>;
  const p = () => ({ from: today(), to: today() });
  beforeAll(async () => {
    db = testDb();
    for (const k of ['dono', 'vend', 'mkt'] as const) id[k] = await createUser(db, `funil-${k}`);
    await allowOrgCreation(db, id.dono.id);
    org = await asUser(db, id.dono.id, (tx) => createOrganization(tx, { name: 'Funil', slug: uniqueSlug('funil') }));
    await asUser(db, id.dono.id, (tx) => addMember(tx, org, { email: id.vend.email, role: 'seller' }));
    await asUser(db, id.dono.id, (tx) => addMember(tx, org, { email: id.mkt.email, role: 'marketing' }));
    const prod = await asUser(db, id.dono.id, (tx) => saveProduct(tx, org, null, { sku: 'FU-1', name: 'Produto Funil', priceCents: '100,00', costCents: '30,00', active: 'on' }));
    const mk = (i: number) => asUser(db, id.vend.id, (tx) => quickOrder(tx, org, { name: `Cliente ${i}`, phone: `9199000010${i}`, zip: '01001000', street: 'Rua', number: '1', district: 'Sé', city: 'São Paulo', state: 'SP', items: [{ productId: prod, quantity: 1 }], discountCents: '0', shippingCents: '0' }));
    const paid = await mk(1); await mk(2); const back = await mk(3); const unpaid = await mk(4); const road = await mk(5);
    await asUser(db, id.dono.id, (tx) => receiveOrder(tx, org, { orderId: paid, amountCents: '100,00', method: 'pix' }));
    await asService(db, async (tx) => {
      await tx.query("update public.orders set logistics_status = 'returned' where id = $1", [back]);
      await tx.query("update public.orders set logistics_status = 'delivered', financial_status = 'frustrated' where id = $1", [unpaid]);
      await tx.query("update public.orders set logistics_status = 'in_transit' where id = $1", [road]);
    });
    const login = await asUser(db, id.dono.id, (tx) => storeAdLogin(tx, org, { provider: 'meta', externalUserId: '909', label: 'Perfil', token: 'token-funil-teste', expiresAt: null }));
    await asUser(db, id.dono.id, (tx) => adAccountsDiscovered(tx, org, login, [{ id: 'act_909', name: 'Conta', currency: 'BRL', status: 'Ativa' }]));
    const acc = (await asUser(db, id.dono.id, (tx) => listAdAccounts(tx, org)))[0]!.id;
    await asUser(db, id.dono.id, (tx) => chooseAdAccounts(tx, org, { loginId: login, accountIds: [acc] }));
    await asService(db, (tx) => storeAdSync(tx, org, acc, today(), today(), [{ day: today(), campaignId: 'f1', campaignName: 'Campanha F', spendCents: 5000, impressions: 4000, clicks: 90, linkClicks: 60, conversations: 12, adId: 'f-a', adName: 'Anúncio F' }], 'BRL'));
  });
  afterAll(() => db.end());

  it('soma anúncios e pedidos, cada pedido em uma situação só', async () => {
    const f = await asUser(db, id.dono.id, (tx) => salesFunnelReport(tx, org, p(), true));
    expect(f.steps.map((s) => [s.key, s.count])).toEqual([['seen', 4000], ['clicked', 60], ['talked', 12], ['bought', 5], ['sent', 4], ['delivered', 2], ['paid', 1]]);
    expect(f.stages).toEqual({ paid: { n: 1, cents: 10000 }, collect: { n: 0, cents: 0 }, transit: { n: 1, cents: 10000 }, waiting: { n: 1, cents: 10000 }, unpaid: { n: 1, cents: 10000 }, back: { n: 1, cents: 10000 } });
    expect(f.soldCents).toBe(50000);
    const c = await asUser(db, id.dono.id, (tx) => salesFunnelCampaigns(tx, org, p()));
    expect(c).toMatchObject({ more: 0, rows: [{ name: 'Campanha F', clicks: 60, conversations: 12, talkRate: .2, orders: 0, costPerOrderCents: null }] });
  });
  it('Marketing vê os totais mesmo sem acesso à lista de pedidos; vendedora não abre; sem tráfego começa na compra', async () => {
    expect((await asUser(db, id.mkt.id, (tx) => salesFunnelReport(tx, org, p(), true))).orders).toBe(5);
    await expect(asUser(db, id.vend.id, (tx) => salesFunnelReport(tx, org, p(), false))).rejects.toThrow();
    await expect(asUser(db, id.vend.id, (tx) => tx.query('select public.sales_funnel_orders($1, current_date, current_date)', [org]))).rejects.toThrow();
    expect((await asUser(db, id.dono.id, (tx) => salesFunnelReport(tx, org, p(), false))).steps[0]!.key).toBe('bought');
  });
});
