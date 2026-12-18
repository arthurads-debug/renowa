import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { addMember, createOrganization, ownerReport, quickOrder, receiveOrder, saveProduct, transitionOrder } from '@nutra/domain';
import { asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());

d('Relatório completo do proprietário (Postgres real)', () => {
  let db: Db; let org: string; let owner: { id: string; email: string }; let seller: { id: string; email: string };
  const addr = { zip: '01001000', street: 'Praça da Sé', number: '1', district: 'Sé', city: 'São Paulo', state: 'SP' };

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'or-dono'); seller = await createUser(db, 'or-vend');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Relatório', slug: uniqueSlug('or') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    const prod = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'OR-1', name: 'Produto OR', priceCents: '100,00', costCents: '30,00', active: 'on' }));
    const a = await asUser(db, seller.id, (tx) => quickOrder(tx, org, { name: 'Cliente A', phone: '91990000001', ...addr, items: [{ productId: prod, quantity: 2 }], discountCents: '0', shippingCents: '0' }));
    const b = await asUser(db, seller.id, (tx) => quickOrder(tx, org, { name: 'Cliente B', phone: '91990000002', ...addr, state: 'PA', items: [{ productId: prod, quantity: 1 }], discountCents: '0', shippingCents: '0' }));
    await asUser(db, owner.id, (tx) => receiveOrder(tx, org, { orderId: a, amountCents: '200,00', method: 'pix' }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: b, axis: 'financial', to: 'frustrated' })).catch(() => undefined);
  });
  afterAll(() => db.end());

  it('indicadores, evolução diária, funil, estados, produtos e vendedoras; vendedora sem acesso', async () => {
    const t = today();
    const r = await asUser(db, owner.id, (tx) => ownerReport(tx, org, { from: t, to: t }));
    expect(r.kpi).toMatchObject({ sold: 30000, orders: 2, paid: 20000, paidN: 1, cost: 9000, customers: 2, returning: 0 });
    expect(r.daily).toEqual([{ day: t, sold: 30000, orders: 2, paid: 20000, spend: 0 }]);
    expect(r.funnel).toMatchObject({ confirmed: 2, paid: 1 });
    expect(r.states.map((s) => s.uf).sort()).toEqual(['PA', 'SP']);
    expect(r.products).toEqual([{ name: 'Produto OR', qty: 3, cents: 30000, cost: 9000 }]);
    expect(r.sellers).toHaveLength(1);
    expect(r.sellers[0]).toMatchObject({ orders: 2, cents: 30000, paid: 20000 });
    expect(r.heat.reduce((s, h) => s + h.n, 0)).toBe(2);
    await expect(asUser(db, seller.id, (tx) => ownerReport(tx, org, { from: t, to: t }))).rejects.toThrow();
  });
});
