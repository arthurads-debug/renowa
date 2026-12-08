import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addMember, advanceReturn, createCustomer, createDemoOrganization, createOrder, createOrganization, openReturn, saveKit, saveProduct,
  stockCount, stockEntry, stockMovements, stockOverview, stockReport, stockSettings, transitionOrder,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;

d('Estoque inteligente (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let seller: { id: string; email: string }; let logi: { id: string; email: string };
  let org: string; let colageno: string; let omega: string; let semContagem: string; let kit: string; let customerId: string;

  const qty = async (pid: string) => (await asUser(db, owner.id, (tx) => stockOverview(tx, org))).find((r) => r.productId === pid)!.quantity;
  const sell = async (items: { productId?: string; kitId?: string; quantity: number }[], who = seller.id) => {
    const id = await asUser(db, who, (tx) => createOrder(tx, org, { customerId, items, discountCents: '0', shippingCents: '0' }));
    await asUser(db, who, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'commercial', to: 'confirmed' }));
    return id;
  };

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'est-dono'); seller = await createUser(db, 'est-vend'); logi = await createUser(db, 'est-logi');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Estoque', slug: uniqueSlug('es') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: logi.email, role: 'logistics' }));
    const p = (sku: string, name: string) => asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku, name, priceCents: '100,00', costCents: '40,00', active: 'on' }));
    colageno = await p('EST-COL', 'Colágeno'); omega = await p('EST-OME', 'Ômega'); semContagem = await p('EST-NOV', 'Sem contagem');
    kit = await asUser(db, owner.id, (tx) => saveKit(tx, org, null, { sku: 'EST-KIT', name: 'Kit', priceCents: '150,00', active: 'on', items: [{ productId: colageno, quantity: 2 }, { productId: omega, quantity: 1 }] }));
    customerId = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Cliente Estoque', tags: '' }));
    await asUser(db, logi.id, (tx) => stockCount(tx, org, { productId: colageno, quantity: '20' }));
    await asUser(db, logi.id, (tx) => stockCount(tx, org, { productId: omega, quantity: '10' }));
  });
  afterAll(() => db.end());

  it('venda confirmada baixa o estoque; kit baixa cada produto da composição; rascunho não baixa', async () => {
    const draft = await asUser(db, seller.id, (tx) => createOrder(tx, org, { customerId, items: [{ productId: colageno, quantity: 5 }], discountCents: '0', shippingCents: '0' }));
    expect(await qty(colageno)).toBe(20);
    expect((await asUser(db, owner.id, (tx) => stockOverview(tx, org))).find((r) => r.productId === colageno)!.reserved).toBe(5);
    await sell([{ productId: colageno, quantity: 3 }]);
    expect(await qty(colageno)).toBe(17);
    await sell([{ kitId: kit, quantity: 2 }]);
    expect(await qty(colageno)).toBe(13);
    expect(await qty(omega)).toBe(8);
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: draft, axis: 'commercial', to: 'canceled' }));
    expect(await qty(colageno)).toBe(13);
    const mv = await asUser(db, logi.id, (tx) => stockMovements(tx, org, { productId: colageno }));
    expect(mv.slice(0, 2).map((m) => [m.kind, m.quantity, m.balanceAfter])).toEqual([['sale', -4, 13], ['sale', -3, 17]]);
    expect(mv[0]!.orderNumber).not.toBeNull();
  });

  it('cancelar devolve o que saiu; devolução "voltou ao estoque" repõe uma vez só', async () => {
    const a = await sell([{ productId: omega, quantity: 2 }]);
    expect(await qty(omega)).toBe(6);
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: a, axis: 'commercial', to: 'canceled' }));
    expect(await qty(omega)).toBe(8);

    const b = await sell([{ productId: omega, quantity: 1 }]);
    expect(await qty(omega)).toBe(7);
    const r = await asUser(db, logi.id, (tx) => openReturn(tx, org, { orderId: b, reason: 'refused' }));
    await asUser(db, logi.id, (tx) => advanceReturn(tx, org, { returnId: r, to: 'received' }));
    await asUser(db, logi.id, (tx) => advanceReturn(tx, org, { returnId: r, to: 'closed', outcome: 'restocked' }));
    expect(await qty(omega)).toBe(8);
    // cancelar depois da devolução não repõe de novo
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: b, axis: 'commercial', to: 'canceled' }));
    expect(await qty(omega)).toBe(8);
  });

  it('produto sem contagem não é controlado; entrada de compra atualiza o custo médio; perdas e ajustes', async () => {
    await sell([{ productId: semContagem, quantity: 2 }]);
    const novo = (await asUser(db, owner.id, (tx) => stockOverview(tx, org))).find((r) => r.productId === semContagem)!;
    expect(novo.tracked).toBe(false);
    expect(novo.status).toBe('untracked');
    await expect(asUser(db, logi.id, (tx) => stockEntry(tx, org, { productId: semContagem, kind: 'purchase', quantity: '5' }))).rejects.toThrow(/primeira contagem/);

    const before = await qty(omega);
    await asUser(db, logi.id, (tx) => stockEntry(tx, org, { productId: omega, kind: 'purchase', quantity: String(before), unitCostCents: '60,00' }));
    expect(await qty(omega)).toBe(before * 2);
    const om = (await asUser(db, owner.id, (tx) => stockOverview(tx, org))).find((r) => r.productId === omega)!;
    expect(om.costCents).toBe(5000); // (n×40 + n×60) / 2n
    await asUser(db, logi.id, (tx) => stockEntry(tx, org, { productId: omega, kind: 'loss', quantity: '1', note: 'Avaria' }));
    await asUser(db, logi.id, (tx) => stockEntry(tx, org, { productId: omega, kind: 'adjustment', quantity: '-1' }));
    expect(await qty(omega)).toBe(before * 2 - 2);
    await asUser(db, logi.id, (tx) => stockCount(tx, org, { productId: omega, quantity: '3' }));
    expect(await qty(omega)).toBe(3);
    await asUser(db, logi.id, (tx) => stockSettings(tx, org, { productId: omega, minQuantity: '5', leadDays: '10' }));
    const low = (await asUser(db, owner.id, (tx) => stockOverview(tx, org))).find((r) => r.productId === omega)!;
    expect(low.reorderPoint).toBe(5);
    expect(['low', 'critical']).toContain(low.status);
    expect(low.suggestedBuy).toBeGreaterThan(0);
  });

  it('vendedor vê o estoque mas não lança; ninguém escreve direto nas tabelas', async () => {
    expect((await asUser(db, seller.id, (tx) => stockOverview(tx, org))).length).toBeGreaterThan(0);
    await expect(asUser(db, seller.id, (tx) => stockCount(tx, org, { productId: colageno, quantity: '99' }))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => tx.query('update public.stock_items set quantity = 999 where product_id = $1', [colageno]))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => tx.query(`insert into public.stock_movements (organization_id, product_id, kind, quantity, balance_after) values ($1,$2,'purchase',1,1)`, [org, colageno]))).rejects.toThrow();
  });

  it('acabar o estoque avisa quem cuida do estoque; relatório traz vendas abertas por produto', async () => {
    await asUser(db, logi.id, (tx) => stockCount(tx, org, { productId: colageno, quantity: '2' }));
    await sell([{ productId: colageno, quantity: 2 }]);
    const { rows } = await asService(db, (tx) => tx.query(`select user_id, title from public.notifications where organization_id = $1 and kind = 'stock.low'`, [org]));
    expect(rows.map((r) => r.user_id)).toEqual(expect.arrayContaining([owner.id, logi.id]));
    expect(rows.map((r) => r.user_id)).not.toContain(seller.id);
    expect(rows[0]!.title).toMatch(/Acabou/);

    const today = new Date().toISOString().slice(0, 10);
    const rep = await asUser(db, owner.id, (tx) => stockReport(tx, org, { from: new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10), to: today }));
    const col = rep.find((r) => r.productId === colageno)!;
    expect(col.sold).toBe(3 + 4 + 2);
    expect(col.balance).toBe(0);
    expect(rep.find((r) => r.productId === omega)!.purchased).toBeGreaterThan(0);
  });

  it('demonstração já vem com estoque contado, movimentos e situações variadas', async () => {
    const demo = await asUser(db, owner.id, (tx) => createDemoOrganization(tx));
    const rows = await asUser(db, owner.id, (tx) => stockOverview(tx, demo));
    expect(rows.every((r) => r.tracked)).toBe(true);
    const st = new Set(rows.map((r) => r.status));
    expect(st.has('out')).toBe(true);
    expect([...st].some((s) => s === 'critical' || s === 'low')).toBe(true);
    const kinds = new Set<string>();
    // o saldo de cada produto bate com a soma dos movimentos, e o saldo depois do último movimento é o saldo atual
    for (const r of rows) {
      const mv = await asUser(db, owner.id, (tx) => stockMovements(tx, demo, { productId: r.productId, limit: 500 }));
      mv.forEach((m) => kinds.add(m.kind));
      expect(mv.reduce((a, m) => a + m.quantity, 0)).toBe(r.quantity);
      expect(mv[0]!.balanceAfter).toBe(r.quantity);
      expect(Math.min(...mv.map((m) => m.balanceAfter))).toBeGreaterThanOrEqual(0);
    }
    expect(kinds).toEqual(new Set(['count', 'purchase', 'sale', 'loss']));
  });
});
