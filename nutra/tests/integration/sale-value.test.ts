import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addCommissionVersion, addMember, changeOrderValue, createCommissionPlan, createCustomer, createOrder, createOrganization, dashboardSummary, dre, financeSummary, getOrder, listOrders, log123Import, log123Save, ownerReport, salesReport,
  profitReport, quickOrder, receiveOrder, saveKit, saveProduct, sellerDashboard, transitionOrder,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());

d('Valor da venda × taxa do parcelamento (Postgres real)', () => {
  let db: Db; let org: string; let p: string; let k4: string; let k6: string; let n = 0;
  let owner: { id: string; email: string }; let seller: { id: string; email: string };
  const address = { zip: '66035-000', street: 'Av. Teste', number: '100', district: 'Centro', city: 'Belém', state: 'pa' };
  const read = async (id: string) => asUser(db, owner.id, (tx) => getOrder(tx, org, id));
  const sell = async (over: Record<string, unknown>) => {
    const id = await asUser(db, seller.id, (tx) => quickOrder(tx, org, { name: 'Cliente', phone: `9198000${String(1000 + n++)}`, ...address, discountCents: '0', shippingCents: '0', ...over }));
    return (await read(id)).order;
  };
  const change = (u: string, orderId: string, totalCents: string, cardFeeCents = '0', reason = 'Desconto combinado') => asUser(db, u, (tx) => changeOrderValue(tx, org, { orderId, totalCents, cardFeeCents, reason }));

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'vv-dono'); seller = await createUser(db, 'vv-vend');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Valor da venda', slug: uniqueSlug('vv') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    p = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'FR', name: 'Frasco', priceCents: '122,00', costCents: '7,00', active: 'on' }));
    k4 = await asUser(db, owner.id, (tx) => saveKit(tx, org, null, { sku: 'K4', name: 'Kit 4', priceCents: '488,00', active: 'on', items: [{ productId: p, quantity: 4 }] }));
    k6 = await asUser(db, owner.id, (tx) => saveKit(tx, org, null, { sku: 'K6', name: 'Kit 6', priceCents: '688,00', active: 'on', items: [{ productId: p, quantity: 6 }] }));
    const plan = await asUser(db, owner.id, (tx) => createCommissionPlan(tx, org, { name: 'Padrão' }));
    await asUser(db, owner.id, (tx) => addCommissionVersion(tx, org, { planId: plan, effectiveFrom: '2020-01-01', ratePercent: '5' }));
  });
  afterAll(() => db.end());

  it('lançamento: 4 frascos valem 488 e 6 valem 688; o resto é taxa, digitada de qualquer um dos dois jeitos', async () => {
    const card = { paymentMethod: 'card' };
    expect(await sell({ items: [{ kitId: k4, quantity: 1 }], agreedCents: '531,32', ...card })).toMatchObject({ totalCents: 48800, cardFeeCents: 4332, commercial: 'confirmed' });
    expect(await sell({ items: [{ kitId: k4, quantity: 1 }], cardTotalCents: '531,32', ...card })).toMatchObject({ totalCents: 48800, cardFeeCents: 4332 });
    expect(await sell({ items: [{ kitId: k6, quantity: 1 }], agreedCents: '853,92', cardTotalCents: '853,92', ...card })).toMatchObject({ totalCents: 68800, cardFeeCents: 16592 });
    // frascos avulsos na mesma quantidade
    expect(await sell({ items: [{ productId: p, quantity: 6 }], agreedCents: '761,70', ...card })).toMatchObject({ totalCents: 68800, cardFeeCents: 7370 });
    // desconto com parcelamento
    expect(await sell({ items: [{ kitId: k4, quantity: 1 }], agreedCents: '450,00', cardTotalCents: '490,00', ...card })).toMatchObject({ totalCents: 45000, cardFeeCents: 4000, discountCents: 3800 });
    // personalizado (sem kit igual): vale o combinado
    expect(await sell({ items: [{ productId: p, quantity: 5 }], agreedCents: '600,00', cardTotalCents: '650,00', ...card })).toMatchObject({ totalCents: 60000, cardFeeCents: 5000 });
    // sem taxa
    expect(await sell({ items: [{ kitId: k6, quantity: 1 }], paymentMethod: 'pix' })).toMatchObject({ totalCents: 68800, cardFeeCents: 0 });
  });

  it('valor a mais fora do cartão e total do cartão menor que a venda são recusados', async () => {
    await expect(sell({ items: [{ kitId: k4, quantity: 1 }], agreedCents: '531,32', paymentMethod: 'pix' })).rejects.toThrow(/só no cartão/);
    await expect(sell({ items: [{ kitId: k4, quantity: 1 }], cardTotalCents: '531,32', paymentMethod: 'boleto' })).rejects.toThrow(/só existe no cartão/);
    await expect(sell({ items: [{ kitId: k4, quantity: 1 }], cardTotalCents: '400,00', paymentMethod: 'card' })).rejects.toThrow(/menor/);
  });

  it('rascunho editado recalcula a taxa; pedido montado com 6 avulsos sai pelo preço do kit, sem taxa', async () => {
    const a = await sell({ items: [{ kitId: k4, quantity: 1 }], agreedCents: '531,32', paymentMethod: 'card', confirm: '0' });
    expect(a).toMatchObject({ commercial: 'draft', totalCents: 48800, cardFeeCents: 4332 });
    const b = await sell({ orderId: a.id, items: [{ kitId: k6, quantity: 1 }], paymentMethod: 'pix', confirm: '0' });
    expect(b).toMatchObject({ number: a.number, totalCents: 68800, cardFeeCents: 0 });
    const cid = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Direto' }));
    const make = async (over: Record<string, unknown>) => (await read(await asUser(db, owner.id, (tx) => createOrder(tx, org, { customerId: cid, discountCents: '0', shippingCents: '0', ...over })))).order;
    expect(await make({ items: [{ productId: p, quantity: 6 }], shippingCents: '20,00' })).toMatchObject({ totalCents: 70800, shippingCents: 2000, cardFeeCents: 0 });
    expect(await make({ items: [{ productId: p, quantity: 6 }], discountCents: '82,00' })).toMatchObject({ totalCents: 65000, discountCents: 8200 });
  });

  it('alterar valor: gestão muda com motivo; vendedora só no rascunho; pago ou cancelado não muda', async () => {
    const a = await sell({ items: [{ kitId: k4, quantity: 1 }], paymentMethod: 'pix' });
    await expect(change(seller.id, a.id, '400,00')).rejects.toThrow(/gestão/);
    await expect(change(owner.id, a.id, '400,00', '0', 'x')).rejects.toThrow();
    await expect(change(owner.id, a.id, '0')).rejects.toThrow();
    await expect(change(owner.id, a.id, '488,00')).rejects.toThrow(/já é esse/);
    await change(owner.id, a.id, '400,00');
    let r = await read(a.id);
    expect(r.order).toMatchObject({ totalCents: 40000, subtotalCents: 48800, discountCents: 8800 });
    expect(r.valueChanges[0]).toMatchObject({ oldTotalCents: 48800, newTotalCents: 40000, reason: 'Desconto combinado' });
    // acima do preço do kit, a pedido da gestão: vale o que foi escrito
    await change(owner.id, a.id, '560,00', '30,00', 'Kit personalizado');
    r = await read(a.id);
    expect(r.order).toMatchObject({ totalCents: 56000, cardFeeCents: 3000, discountCents: 0 });
    expect(r.valueChanges).toHaveLength(2);
    // recebimento parcial limita; quitado trava
    await asUser(db, owner.id, (tx) => receiveOrder(tx, org, { orderId: a.id, amountCents: '100,00', method: 'pix' }));
    await expect(change(owner.id, a.id, '100,00')).rejects.toThrow(/já recebido/);
    await change(owner.id, a.id, '300,00');
    await asUser(db, owner.id, (tx) => receiveOrder(tx, org, { orderId: a.id, amountCents: '200,00', method: 'pix' }));
    expect((await read(a.id)).order).toMatchObject({ financial: 'received', totalCents: 30000 });
    await expect(change(owner.id, a.id, '250,00')).rejects.toThrow(/já foi pago/);
    const b = await sell({ items: [{ kitId: k4, quantity: 1 }], paymentMethod: 'pix', confirm: '0' });
    await change(seller.id, b.id, '470,00');
    expect((await read(b.id)).order.totalCents).toBe(47000);
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: b.id, axis: 'commercial', to: 'canceled' }));
    await expect(change(owner.id, b.id, '450,00')).rejects.toThrow(/cancelado/);
  });

  it('pedido lançado na 123log com a taxa entra separado; com desconto fica como veio; para lá vai o que o cliente paga', async () => {
    await asUser(db, owner.id, (tx) => log123Save(tx, org, 'chave-123log-valor-venda'));
    const bring = async (number: string, total: number, quantity: number) => {
      expect(await asService(db, (tx) => log123Import(tx, org, { number, status: 'preparation', target: 'awaiting_shipment', total_cents: total, date: new Date().toISOString(),
        customer: { name: `Cliente ${number}`, phone: `9197000${1000 + n++}` }, address: {}, items: [{ code: 'FR', name: 'Frasco', quantity, total_cents: total }] }, false))).toBe('importado');
      return (await asUser(db, owner.id, (tx) => listOrders(tx, org, { limit: 200 }))).rows.find((o) => o.externalCode === number)!;
    };
    const a = await bring('VV-1', 61200, 4);
    expect(a).toMatchObject({ totalCents: 48800, cardFeeCents: 12400, commercial: 'confirmed' });
    expect((await read(a.id)).items[0]).toMatchObject({ quantity: 4, unitPriceCents: 12200, totalCents: 48800 });
    expect(await bring('VV-2', 76170, 6)).toMatchObject({ totalCents: 68800, cardFeeCents: 7370 });
    expect(await bring('VV-3', 45000, 4)).toMatchObject({ totalCents: 45000, cardFeeCents: 0 });
    expect(await bring('VV-4', 90000, 8)).toMatchObject({ totalCents: 90000, cardFeeCents: 0 });
    // aviso à gestão já sai com o valor certo
    const notes = await asService(db, (tx) => tx.query<{ t: string }>(`select concat(title, ' ', body) as t from public.notifications where organization_id = $1 and concat(title, body) like '%VV-1%'`, [org]));
    expect(notes.rows.length).toBeGreaterThan(0);
    for (const x of notes.rows) expect(x.t).not.toContain('612');
    const sum = async (id: string) => Number((await asService(db, (tx) => tx.query('select sum(total_cents) as s from private.log123_lines($1,$2)', [org, id]))).rows[0].s);
    expect(await sum(a.id)).toBe(61200);
  });

  it('a taxa não entra em meta, a receber, relatório, DRE nem comissão', async () => {
    const o2 = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Contas', slug: uniqueSlug('vv2') }));
    await asUser(db, owner.id, (tx) => addMember(tx, o2, { email: seller.email, role: 'seller' }));
    const f = await asUser(db, owner.id, (tx) => saveProduct(tx, o2, null, { sku: 'F', name: 'Frasco', priceCents: '122,00', costCents: '7,00', active: 'on' }));
    const kit = await asUser(db, owner.id, (tx) => saveKit(tx, o2, null, { sku: 'K', name: 'Kit 4', priceCents: '488,00', active: 'on', items: [{ productId: f, quantity: 4 }] }));
    const plan = await asUser(db, owner.id, (tx) => createCommissionPlan(tx, o2, { name: 'Padrão' }));
    await asUser(db, owner.id, (tx) => addCommissionVersion(tx, o2, { planId: plan, effectiveFrom: '2020-01-01', ratePercent: '5' }));
    const id = await asUser(db, seller.id, (tx) => quickOrder(tx, o2, { name: 'Cliente', phone: '91977776666', ...address, items: [{ kitId: kit, quantity: 1 }], discountCents: '0', shippingCents: '0', agreedCents: '531,32', paymentMethod: 'card' }));
    const period = { from: today(), to: today() };
    expect((await asUser(db, owner.id, (tx) => financeSummary(tx, o2))).toReceiveCents).toBe(48800);
    await asUser(db, owner.id, (tx) => receiveOrder(tx, o2, { orderId: id, amountCents: '488,00', method: 'card' }));
    const profit = await asUser(db, owner.id, (tx) => profitReport(tx, o2, period));
    expect(profit.orders[0]).toMatchObject({ sold: 48800, received: 48800, commission: 2440, product: 2800 });
    const x = await asUser(db, owner.id, (tx) => dre(tx, o2, period));
    expect(x).toMatchObject({ netRevenueCents: 48800, commissionsCents: 2440, cashInCents: 48800 });
    expect(JSON.stringify(await asUser(db, seller.id, (tx) => sellerDashboard(tx, o2, period)))).not.toContain('53132');
  });

  it('mais vendidos e relatórios por produto somam exatamente o que foi vendido, com desconto e sem centavo de arredondamento', async () => {
    const o3 = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Itens', slug: uniqueSlug('vv3') }));
    const a1 = await asUser(db, owner.id, (tx) => saveProduct(tx, o3, null, { sku: 'A', name: 'Frasco A', priceCents: '122,00', active: 'on' }));
    const b1 = await asUser(db, owner.id, (tx) => saveProduct(tx, o3, null, { sku: 'B', name: 'Frasco B', priceCents: '99,99', active: 'on' }));
    const kit = await asUser(db, owner.id, (tx) => saveKit(tx, o3, null, { sku: 'K6', name: 'Kit 6', priceCents: '688,00', active: 'on', items: [{ productId: a1, quantity: 6 }] }));
    const put = (over: Record<string, unknown>) => asUser(db, owner.id, (tx) => quickOrder(tx, o3, { name: 'Cliente', phone: `9196000${1000 + n++}`, ...address, discountCents: '0', shippingCents: '0', paymentMethod: 'pix', ...over }));
    await put({ items: [{ productId: a1, quantity: 6 }], agreedCents: '688,00' });
    await put({ items: [{ kitId: kit, quantity: 1 }], agreedCents: '650,00' });
    const mixed = await put({ items: [{ productId: a1, quantity: 3 }, { productId: b1, quantity: 7 }], agreedCents: '333,33' });
    const period = { from: today(), to: today() }; const total = 68800 + 65000 + 33333;
    const sum = (xs: { cents: number }[]) => xs.reduce((s, x) => s + x.cents, 0);
    const dash = await asUser(db, owner.id, (tx) => dashboardSummary(tx, o3, period));
    expect(dash.topProducts.find((x) => x.name === 'Kit 6')).toMatchObject({ cents: 68800 + 65000 });
    expect(sum(dash.topProducts)).toBe(total);
    expect(sum((await asUser(db, owner.id, (tx) => ownerReport(tx, o3, period))).products)).toBe(total);
    expect(sum((await asUser(db, owner.id, (tx) => sellerDashboard(tx, o3, period))).topProducts)).toBe(total);
    expect((await asUser(db, owner.id, (tx) => salesReport(tx, o3, { ...period, group: 'product' }))).rows.reduce((s, x) => s + x.totalCents, 0)).toBe(total);
    const parts = await asService(db, (tx) => tx.query('select sum(private.item_net(id)) as s, count(*) as n from public.order_items where order_id = $1', [mixed]));
    expect(parts.rows[0]).toEqual({ s: '33333', n: '2' });
  });

  it('correção dos pedidos antigos: separa a taxa uma vez, guarda o valor de antes e não toca no resto', async () => {
    const sql = readFileSync(new URL('../../supabase/migrations/20261221001700_sale_value_card_fee.sql', import.meta.url), 'utf8');
    const fix = sql.slice(sql.lastIndexOf('do $$'));
    const ids: string[] = [];
    for (const [kitId, cents, method] of [[k4, 53132, 'card'], [k6, 85392, 'card'], [k4, 45000, 'pix'], [k4, 53132, 'pix']] as const) {
      const o = await sell({ items: [{ kitId, quantity: 1 }], paymentMethod: method });
      // como estava gravado antes: a taxa dentro do preço do item
      await asService(db, async (tx) => { await tx.query('update public.order_items set unit_price_cents = $2, total_cents = $2 where order_id = $1', [o.id, cents]);
        await tx.query('update public.orders set subtotal_cents = $2, total_cents = $2 where id = $1', [o.id, cents]); });
      ids.push(o.id);
    }
    await db.pool.query(fix); await db.pool.query(fix); // duas vezes: a segunda não muda nada
    const [a, b, c, e] = await Promise.all(ids.map(read));
    expect(a!.order).toMatchObject({ totalCents: 48800, cardFeeCents: 4332, subtotalCents: 48800 });
    expect(a!.valueChanges).toEqual([expect.objectContaining({ oldTotalCents: 53132, newTotalCents: 48800, newCardFeeCents: 4332, actor: null })]);
    expect(b!.order).toMatchObject({ totalCents: 68800, cardFeeCents: 16592 });
    expect(c!.order).toMatchObject({ totalCents: 45000, cardFeeCents: 0 }); expect(c!.valueChanges).toEqual([]);
    expect(e!.order).toMatchObject({ totalCents: 53132, cardFeeCents: 0 });
  });
});
