import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addMember, cancelPayable, createCustomer, createExpense, dashboardSummary, createDemoOrganization, createOrder, createOrganization, createPayable, dre, financeSummary,
  listFrustrated, listPayables, listPayments, listReceivables, payPayable, receiveOrder, reconcilePayment, saveProduct, setOrderFreightCost, getOrder, ownerReport, transitionOrder,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;

const todayLocal = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());
const monthStart = () => `${todayLocal().slice(0, 8)}01`;

d('Fase 7 · Financeiro (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let fin: { id: string; email: string }; let seller: { id: string; email: string }; let analyst: { id: string; email: string };
  let org: string; let productId: string; let customerId: string;

  const confirmedOrder = async () => {
    const id = await asUser(db, owner.id, (tx) => createOrder(tx, org, { customerId, items: [{ productId, quantity: 2 }], discountCents: '0', shippingCents: '0' }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'commercial', to: 'confirmed' }));
    return id;
  };

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'fin-dono'); fin = await createUser(db, 'fin-fin'); seller = await createUser(db, 'fin-vend'); analyst = await createUser(db, 'fin-anal');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Financeiro', slug: uniqueSlug('fn') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: fin.email, role: 'finance' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: analyst.email, role: 'analyst' }));
    productId = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'FN-1', name: 'Produto', priceCents: '50,00', costCents: '20,00', active: 'on' }));
    customerId = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Cliente Financeiro', tags: '' }));
  });
  afterAll(() => db.end());

  it('custo do item fica congelado no pedido (base do CMV)', async () => {
    const id = await confirmedOrder();
    await asUser(db, owner.id, (tx) => saveProduct(tx, org, productId, { sku: 'FN-1', name: 'Produto', priceCents: '50,00', costCents: '35,00', active: 'on' }));
    const { rows } = await asService(db, (tx) => tx.query('select unit_cost_cents from public.order_items where order_id = $1', [id]));
    expect(Number(rows[0]!.unit_cost_cents)).toBe(2000);
    await asUser(db, owner.id, (tx) => saveProduct(tx, org, productId, { sku: 'FN-1', name: 'Produto', priceCents: '50,00', costCents: '20,00', active: 'on' }));
  });

  it('recebimento registra forma, data e entra para conciliação; data futura é recusada', async () => {
    const id = await confirmedOrder();
    await asUser(db, fin.id, (tx) => receiveOrder(tx, org, { orderId: id, amountCents: '40,00', method: 'boleto' }));
    await expect(asUser(db, fin.id, (tx) => receiveOrder(tx, org, { orderId: id, amountCents: '10,00', paidAt: '2999-01-01' }))).rejects.toThrow(/futuro/);
    await asUser(db, fin.id, (tx) => receiveOrder(tx, org, { orderId: id, amountCents: '60,00', method: 'pix', paidAt: todayLocal() }));
    const pays = await asUser(db, fin.id, (tx) => listPayments(tx, org, { reconciled: 'no' }));
    const mine = pays.rows.filter((p) => p.orderId === id);
    expect(mine.map((p) => p.method).sort()).toEqual(['boleto', 'pix']);
    expect(mine.reduce((a, p) => a + p.amountCents, 0)).toBe(10000);

    // vendedor não concilia; analista lê mas não concilia; financeiro concilia e desfaz
    await expect(asUser(db, seller.id, (tx) => reconcilePayment(tx, org, { paymentId: mine[0]!.id, reconciled: '1' }))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(asUser(db, analyst.id, (tx) => reconcilePayment(tx, org, { paymentId: mine[0]!.id, reconciled: '1' }))).rejects.toMatchObject({ code: 'forbidden' });
    await asUser(db, fin.id, (tx) => reconcilePayment(tx, org, { paymentId: mine[0]!.id, reconciled: '1', note: 'Extrato 03/12' }));
    const after = await asUser(db, analyst.id, (tx) => listPayments(tx, org, { reconciled: 'yes' }));
    expect(after.rows.find((p) => p.id === mine[0]!.id)?.reconciliationNote).toBe('Extrato 03/12');
    await asUser(db, fin.id, (tx) => reconcilePayment(tx, org, { paymentId: mine[0]!.id, reconciled: '0' }));
    expect((await asUser(db, fin.id, (tx) => listPayments(tx, org, { reconciled: 'yes' }))).rows.find((p) => p.id === mine[0]!.id)).toBeUndefined();

    // ninguém escreve direto na tabela
    await expect(asUser(db, fin.id, (tx) => tx.query('update public.order_payments set amount_cents = 1 where organization_id = $1', [org]))).rejects.toThrow();
  });

  it('contas a receber e frustrados', async () => {
    const open = await confirmedOrder();
    const r = await asUser(db, fin.id, (tx) => listReceivables(tx, org, { bucket: 'all' }));
    expect(r.rows.find((x) => x.id === open)?.balanceCents).toBe(10000);
    const fr = await confirmedOrder();
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: fr, axis: 'logistics', to: 'posted' }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: fr, axis: 'logistics', to: 'in_transit' }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: fr, axis: 'logistics', to: 'delivered' }));
    await asUser(db, fin.id, (tx) => transitionOrder(tx, org, { orderId: fr, axis: 'financial', to: 'frustrated' }));
    const f = await asUser(db, fin.id, (tx) => listFrustrated(tx, org));
    expect(f.rows.find((x) => x.id === fr)?.frustratedAt).not.toBeNull();
    const s = await asUser(db, fin.id, (tx) => financeSummary(tx, org));
    expect(s.frustratedMonthCents).toBeGreaterThanOrEqual(10000);
    expect(s.series).toHaveLength(30);
    // frustrado ainda pode ser recebido depois (cliente pagou atrasado)
    await asUser(db, fin.id, (tx) => receiveOrder(tx, org, { orderId: fr, amountCents: '100,00', method: 'cash' }));
    expect((await asUser(db, fin.id, (tx) => listFrustrated(tx, org))).rows.find((x) => x.id === fr)).toBeUndefined();
  });

  it('contas a pagar: lança, paga, cancela; vendedor e analista não lançam', async () => {
    const t = todayLocal();
    const a = await asUser(db, fin.id, (tx) => createPayable(tx, org, { description: 'Aluguel', category: 'rent', amountCents: '1.500,00', dueDate: t }));
    const b = await asUser(db, fin.id, (tx) => createPayable(tx, org, { description: 'Anúncios', category: 'marketing', amountCents: '300,00', dueDate: '2020-01-10', competenceDate: t }));
    await expect(asUser(db, seller.id, (tx) => createPayable(tx, org, { description: 'Teste', category: 'other', amountCents: '1,00', dueDate: t }))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(asUser(db, analyst.id, (tx) => createPayable(tx, org, { description: 'Teste', category: 'other', amountCents: '1,00', dueDate: t }))).rejects.toMatchObject({ code: 'forbidden' });
    expect((await asUser(db, fin.id, (tx) => listPayables(tx, org, { status: 'overdue' }))).rows.map((r) => r.id)).toContain(b);
    await expect(asUser(db, fin.id, (tx) => payPayable(tx, org, { payableId: a, paidAt: '2999-01-01' }))).rejects.toThrow(/futuro/);
    await asUser(db, fin.id, (tx) => payPayable(tx, org, { payableId: a, method: 'transfer' }));
    await expect(asUser(db, fin.id, (tx) => payPayable(tx, org, { payableId: a }))).rejects.toThrow(/aberto/);
    await asUser(db, fin.id, (tx) => cancelPayable(tx, org, b));
    await expect(asUser(db, fin.id, (tx) => cancelPayable(tx, org, b))).rejects.toThrow();
    const paid = await asUser(db, fin.id, (tx) => listPayables(tx, org, { status: 'paid' }));
    expect(paid.rows.find((r) => r.id === a)?.paidCents).toBe(150000);
    const s = await asUser(db, fin.id, (tx) => financeSummary(tx, org));
    expect(s.paidMonthCents).toBeGreaterThanOrEqual(150000);
  });

  it('custo do frete: só o financeiro lança, sai do lucro, não muda o total, e vazio volta a "não informado"', async () => {
    const period = { from: monthStart(), to: todayLocal() };
    const id = await confirmedOrder();
    const before = await asUser(db, fin.id, (tx) => dre(tx, org, period));
    const set = (who: string, freightCents: string) => asUser(db, who, (tx) => setOrderFreightCost(tx, org, { orderId: id, freightCents }));
    await expect(set(seller.id, '10,00')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(set(fin.id, '-5,00')).rejects.toThrow();
    await set(fin.id, '24,90');
    const after = await asUser(db, fin.id, (tx) => dre(tx, org, period));
    expect(after.freightCostCents).toBe(2490);
    expect(after.freightMissing).toBe(before.freightMissing - 1);
    expect(after.resultCents).toBe(before.resultCents - 2490);
    expect(after.netRevenueCents).toBe(before.netRevenueCents);
    expect((await asUser(db, owner.id, (tx) => ownerReport(tx, org, period))).kpi).toMatchObject({ freight: 2490, freightMissing: after.freightMissing });
    const ads = (await asUser(db, owner.id, (tx) => tx.query('select public.traffic_ads($1,$2,$3) as j', [org, period.from, period.to]))).rows[0]!.j;
    expect(ads.costs[0].cost_cents).toBe(after.cogsCents + 2490);
    expect((await asUser(db, fin.id, (tx) => getOrder(tx, org, id))).order).toMatchObject({ freightCostCents: 2490, totalCents: 10000 });
    expect((await asUser(db, seller.id, (tx) => getOrder(tx, org, id))).order.freightCostCents).toBeNull();
    await set(fin.id, '0'); // frete grátis é diferente de não informado
    expect((await asUser(db, fin.id, (tx) => getOrder(tx, org, id))).order.freightCostCents).toBe(0);
    await set(fin.id, '');
    expect((await asUser(db, fin.id, (tx) => dre(tx, org, period))).freightMissing).toBe(before.freightMissing);
    await set(fin.id, '24,90');
  });

  it('DRE fecha as contas: receita, deduções, CMV, comissões, despesas e resultado', async () => {
    const period = { from: monthStart(), to: todayLocal() };
    const r = await asUser(db, fin.id, (tx) => dre(tx, org, period));
    expect(r.orders).toBeGreaterThan(0);
    expect(r.cogsCents).toBe(r.orders * 2 * 2000);
    expect(r.netRevenueCents).toBe(r.grossCents + r.shippingCents - r.discountsCents - r.frustratedCents - r.refundedCents - r.returnedCents);
    expect(r.grossProfitCents).toBe(r.netRevenueCents - r.cogsCents);
    expect(r.expenses.rent).toBe(150000);
    expect(r.expenses.marketing).toBeUndefined(); // cancelada não entra
    expect(r.resultCents).toBe(r.grossProfitCents - r.freightCostCents - r.handlingCostCents - r.commissionsCents - r.expensesTotalCents);
    await expect(asUser(db, seller.id, (tx) => dre(tx, org, period))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(asUser(db, fin.id, (tx) => dre(tx, org, { from: '2020-01-01', to: '2025-01-01' }))).rejects.toThrow();
  });

  it('despesa lançada já paga ou em aberto; vendedor não lança', async () => {
    const paid = await asUser(db, fin.id, (tx) => createExpense(tx, org, { description: 'Anúncios Meta', category: 'marketing', amountCents: '150,00',
      dueDate: todayLocal(), paidNow: 'on', method: 'card', paidAt: todayLocal() }));
    const open = await asUser(db, fin.id, (tx) => createExpense(tx, org, { description: 'Frete semana', category: 'shipping', amountCents: '80,00', dueDate: todayLocal() }));
    const all = (await asUser(db, fin.id, (tx) => listPayables(tx, org, { status: 'all', limit: 200 }))).rows;
    expect(all.find((r) => r.id === paid)).toMatchObject({ status: 'paid', paidCents: 15000, method: 'card' });
    expect(all.find((r) => r.id === open)).toMatchObject({ status: 'open', paidAt: null });
    await expect(asUser(db, seller.id, (tx) => createExpense(tx, org, { description: 'Despesa', category: 'other', amountCents: '1,00', dueDate: todayLocal(), paidNow: 'on' })))
      .rejects.toMatchObject({ code: 'forbidden' });
  });

  it('a receber: acha o pedido pelo telefone; frustrado sai da lista e volta se o cliente pagar', async () => {
    const cust = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Cliente Pix', phone: '(91) 98123-4567', tags: '' }));
    const id = await asUser(db, owner.id, (tx) => createOrder(tx, org, { customerId: cust, items: [{ productId, quantity: 1 }], discountCents: '0', shippingCents: '0' }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'commercial', to: 'confirmed' }));
    const byPhone = await asUser(db, fin.id, (tx) => listReceivables(tx, org, { q: '91 98123-4567' }));
    expect(byPhone.rows.map((r) => r.id)).toEqual([id]);
    expect(byPhone.rows[0]!.customerPhone).toBe('+5591981234567');
    await expect(asUser(db, seller.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'financial', to: 'frustrated' }))).rejects.toBeTruthy();
    await asUser(db, fin.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'financial', to: 'frustrated', note: 'recusou na entrega' }));
    expect((await asUser(db, fin.id, (tx) => listReceivables(tx, org, { q: '98123-4567' }))).rows).toHaveLength(0);
    expect((await asUser(db, fin.id, (tx) => listFrustrated(tx, org, { q: 'Cliente Pix' }))).rows.map((r) => r.id)).toEqual([id]);
    await asUser(db, fin.id, (tx) => receiveOrder(tx, org, { orderId: id, amountCents: '50,00', method: 'pix', note: 'Pix no banco' }));
    expect((await asUser(db, fin.id, (tx) => listFrustrated(tx, org, { q: 'Cliente Pix' }))).rows).toHaveLength(0);
  });

  it('pedido voltando ao remetente sai de "a receber" e tem a lista própria', async () => {
    const before = await asUser(db, fin.id, (tx) => financeSummary(tx, org));
    const id = await confirmedOrder();
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'logistics', to: 'posted' }));
    const mid = await asUser(db, fin.id, (tx) => financeSummary(tx, org));
    expect(mid.toReceiveCents - before.toReceiveCents).toBe(10000);
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'logistics', to: 'returning' }));
    const after = await asUser(db, fin.id, (tx) => financeSummary(tx, org));
    expect(after.toReceiveCents).toBe(before.toReceiveCents);
    expect(after.returningCents - before.returningCents).toBe(10000);
    expect(after.returningCount - before.returningCount).toBe(1);
    expect((await asUser(db, fin.id, (tx) => listReceivables(tx, org, { bucket: 'all', limit: 200 }))).rows.some((r) => r.id === id)).toBe(false);
    expect((await asUser(db, fin.id, (tx) => listReceivables(tx, org, { bucket: 'in_route', limit: 200 }))).rows.some((r) => r.id === id)).toBe(false);
    const ret = await asUser(db, fin.id, (tx) => listReceivables(tx, org, { bucket: 'returning' }));
    expect(ret.rows.map((r) => r.id)).toContain(id);
    const dash = await asUser(db, owner.id, (tx) => dashboardSummary(tx, org));
    expect(dash.toReceiveCents).toBe(after.toReceiveCents);
    expect(dash.returningCents).toBe(after.returningCents);
  });

  it('demonstração já vem com recebimentos, conciliação e contas a pagar', async () => {
    const demo = await asUser(db, seller.id, (tx) => createDemoOrganization(tx));
    const s = await asUser(db, seller.id, (tx) => financeSummary(tx, demo));
    expect(s.receivedMonthCents + s.paidMonthCents).toBeGreaterThan(0);
    expect(s.payablesOverdueCount).toBeGreaterThan(0);
    expect(Object.keys(s.byMethod).length).toBeGreaterThan(1);
    const pays = await asUser(db, seller.id, (tx) => listPayments(tx, demo, { reconciled: 'yes', limit: 1 }));
    expect(pays.total).toBeGreaterThan(0);
    const r = await asUser(db, seller.id, (tx) => dre(tx, demo, { from: monthStart(), to: todayLocal() }));
    expect(r.cogsCents).toBeGreaterThan(0);
    // recebido no pedido = soma dos pagamentos registrados
    const { rows: bad } = await asService(db, (tx) => tx.query(`
      select o.id from public.orders o where o.organization_id = $1 and o.financial_status <> 'refunded'
         and o.received_cents <> coalesce((select sum(amount_cents) from public.order_payments p where p.order_id = o.id), 0)`, [demo]));
    expect(bad).toEqual([]);
  });
});
