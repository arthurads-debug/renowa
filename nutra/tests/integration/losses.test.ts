import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { addCommissionVersion, addMember, advanceReturn, createCommissionPlan, createOrganization, dre, financeSummary, getOrder, listReturns, log123CatalogSave, log123Map, log123Save, profitReport, quickOrder, receiveOrder, saveProduct, setOrderFreightCost, stockCount, transitionOrder } from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());

d('Devolvido, roubado e frustração esperada (Postgres real)', () => {
  let db: Db; let org: string; let p: string; let n = 0;
  let owner: { id: string; email: string }; let seller: { id: string; email: string };
  const address = { zip: '66035-000', street: 'Av. Teste', number: '100', district: 'Centro', city: 'Belém', state: 'pa' };
  const period = () => ({ from: today(), to: today() });
  const move = (orderId: string, to: string) => asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId, axis: 'logistics', to }));
  const stock = async (prod = p) => Number((await db.pool.query('select quantity from public.stock_items where product_id = $1', [prod])).rows[0]?.quantity);
  const report = () => asUser(db, owner.id, (tx) => profitReport(tx, org, period()));
  const order = async (id: string) => (await asUser(db, owner.id, (tx) => getOrder(tx, org, id))).order;
  const sent = async (freight = '20,00') => {
    const id = await asUser(db, seller.id, (tx) => quickOrder(tx, org, { name: 'Cliente', phone: `9195000${1000 + n++}`, ...address, discountCents: '0', shippingCents: '0', paymentMethod: 'pix', items: [{ productId: p, quantity: 4 }], agreedCents: '500,00' }));
    await move(id, 'posted'); await asUser(db, owner.id, (tx) => setOrderFreightCost(tx, org, { orderId: id, freightCents: freight }));
    return id;
  };

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'ls-dono'); seller = await createUser(db, 'ls-vend');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Perdas', slug: uniqueSlug('ls') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    p = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'LS', name: 'Frasco', priceCents: '125,00', costCents: '7,00', active: 'on' }));
    const plan = await asUser(db, owner.id, (tx) => createCommissionPlan(tx, org, { name: 'Padrão' }));
    await asUser(db, owner.id, (tx) => addCommissionVersion(tx, org, { planId: plan, effectiveFrom: '2020-01-01', ratePercent: '10' }));
    await asUser(db, owner.id, (tx) => stockCount(tx, org, { productId: p, quantity: 100 }));
  });
  afterAll(() => db.end());

  it('devolvido perde só o frete e volta ao estoque uma vez; descartado perde o produto; roubado perde os dois', async () => {
    const back = await sent(); const gone = await sent('30,00'); const open = await sent();
    expect(await stock()).toBe(88);
    await move(back, 'returned');
    expect(await stock()).toBe(92);
    await move(gone, 'stolen');
    expect(await stock()).toBe(92);
    expect(await order(gone)).toMatchObject({ logistics: 'stolen', financial: 'frustrated' });
    const r = await report(); const of = (id: string) => r.orders.find((o) => o.id === id)!;
    expect(of(back)).toMatchObject({ net: 0, product: 0, freight: 2000, commission: 0, profit: -2000 });
    expect(of(gone)).toMatchObject({ net: 0, product: 2800, freight: 3000, commission: 0, profit: -5800 });
    expect(r.losses).toEqual([
      { kind: 'returned', orders: 1, sold: 50000, product: 0, freight: 2000, handling: 0, loss: 2000, noFreight: 0 },
      { kind: 'stolen', orders: 1, sold: 50000, product: 2800, freight: 3000, handling: 0, loss: 5800, noFreight: 0 }]);
    expect(r.open).toEqual({ orders: 1, net: 50000, product: 2800, commission: 5000, tax: 0 });
    expect(r.total.sold - r.total.net).toBe(100000);
    expect((await asUser(db, owner.id, (tx) => financeSummary(tx, org))).toReceiveCents).toBe(50000);
    const x = await asUser(db, owner.id, (tx) => dre(tx, org, period()));
    expect(x).toMatchObject({ netRevenueCents: 50000, cogsCents: 5600, freightCostCents: 7000 });

    // devolução registrada sozinha; concluir como "voltou" não repõe de novo
    const list = await asUser(db, owner.id, (tx) => listReturns(tx, org, { status: 'active' }));
    expect(list).toHaveLength(1); expect(list[0]).toMatchObject({ orderId: back, status: 'received' });
    await asUser(db, owner.id, (tx) => advanceReturn(tx, org, { returnId: list[0]!.id, to: 'closed', outcome: 'restocked' }));
    expect(await stock()).toBe(92);

    // veio estragado: sai do estoque de novo e o produto vira prejuízo
    const broken = await sent(); await move(broken, 'returned'); expect(await stock()).toBe(92);
    const ret = (await asUser(db, owner.id, (tx) => listReturns(tx, org, { status: 'active' })))[0]!;
    await asUser(db, owner.id, (tx) => advanceReturn(tx, org, { returnId: ret.id, to: 'closed', outcome: 'discarded' }));
    expect(await stock()).toBe(88);
    expect((await report()).orders.find((o) => o.id === broken)).toMatchObject({ product: 2800, profit: -4800 });

    // roubado que foi achado volta a receber; voltando já conta como perdido, sem perder o produto
    await move(gone, 'in_transit');
    expect(await order(gone)).toMatchObject({ logistics: 'in_transit', financial: 'to_receive' });
    await move(open, 'returning');
    expect((await report()).orders.find((o) => o.id === open)).toMatchObject({ net: 0, product: 0, profit: -2000 });
    await move(open, 'returned'); expect(await stock()).toBe(92);
  });

  it('pago não muda ao ser roubado; vendedora não marca perda', async () => {
    const id = await sent();
    await expect(asUser(db, seller.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'logistics', to: 'stolen' }))).rejects.toThrow(/permiss/);
    await asUser(db, owner.id, (tx) => receiveOrder(tx, org, { orderId: id, amountCents: '500,00', method: 'pix' }));
    await move(id, 'stolen');
    expect(await order(id)).toMatchObject({ financial: 'received', receivedCents: 50000 });
  });

  it('produto guardado na 123log: o Nutra não soma, o saldo volta com o de lá', async () => {
    await asUser(db, owner.id, (tx) => log123Save(tx, org, 'chave-123log-perdas'));
    const offers = [{ code: 'OF', name: 'Venda direta', price_cents: 100, contents: '1× F', stock_code: 'F', stock_units: 1, per_unit: true }];
    const sync = (q: number) => asService(db, (tx) => log123CatalogSave(tx, org, offers, [{ code: 'F', name: 'F', quantity: q }]));
    await sync(50);
    await asUser(db, owner.id, (tx) => log123Map(tx, org, 'product', p, 'OF'));
    expect(await stock()).toBe(50);
    const id = await sent();
    await db.pool.query("insert into public.log123_shipments (organization_id, order_id, remote_number, status, remote_status) values ($1, $2, 'NUTRA-T', 'sent', 'done')", [org, id]);
    await sync(46); expect(await stock()).toBe(46);
    await move(id, 'returned'); expect(await stock()).toBe(46);
    await sync(50); expect(await stock()).toBe(50); // retorno de estoque lançado pela 123log
  });
});
