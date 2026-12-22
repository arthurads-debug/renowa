import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addCommissionVersion, addMember, createCommissionPlan, createOrganization, createPayable, dre, getOrder, importFreightReport, listOrders, ownerReport, profitReport, quickOrder, receiveOrder,
  saveCostSetting, saveProduct, setOrderFreightCost,
} from '@nutra/domain';
import { allowOrgCreation, asService, asUser, createUser, hasDb, testDb, uniqueSlug } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());

d('Custos e lucro em 7 partes (Postgres real)', () => {
  let db: Db; let org: string; let owner: { id: string; email: string }; let seller: { id: string; email: string }; let mkt: { id: string; email: string }; let analyst: { id: string; email: string };
  let a: string; let b: string; let c: string;
  const addr = { zip: '01001000', street: 'Praça da Sé', number: '1', district: 'Sé', city: 'São Paulo', state: 'SP' };
  const t = today(); const month = t.slice(0, 7);
  const report = (from = t, to = t) => asUser(db, owner.id, (tx) => profitReport(tx, org, { from, to }));

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'pr-dono'); seller = await createUser(db, 'pr-vend'); mkt = await createUser(db, 'pr-mkt'); analyst = await createUser(db, 'pr-ana');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Lucro', slug: uniqueSlug('pr') }));
    for (const [u, role] of [[seller, 'seller'], [mkt, 'marketing'], [analyst, 'analyst']] as const) await asUser(db, owner.id, (tx) => addMember(tx, org, { email: u.email, role }));
    const prod = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'PR-1', name: 'Frasco', priceCents: '100,00', costCents: '7,00', active: 'on' }));
    const order = (i: number, quantity: number) => asUser(db, seller.id, (tx) => quickOrder(tx, org, { name: `Cliente ${i}`, phone: `9199000100${i}`, ...addr, items: [{ productId: prod, quantity }], discountCents: '0', shippingCents: '0' }));
    a = await order(1, 4); b = await order(2, 6); c = await order(3, 5);
    await asService(db, (tx) => tx.query("update public.orders set confirmed_at = now(), commercial_status = 'confirmed' where organization_id = $1", [org]));
    await asUser(db, owner.id, (tx) => receiveOrder(tx, org, { orderId: a, amountCents: '400,00', method: 'pix' }));
  });
  afterAll(() => db.end());

  it('nome do kit pela quantidade: 4 e 6 unidades são kits, o resto é oferta personalizada', async () => {
    const r = await report();
    expect(r.kits.map((k) => [k.label, k.orders, k.units])).toEqual([['Kit 6 unidades', 1, 6], ['Oferta personalizada · 5 un.', 1, 5], ['Kit 4 unidades', 1, 4]]);
    expect((await asUser(db, owner.id, (tx) => getOrder(tx, org, a))).items[0]!.kitLabel).toBe('Kit 4 unidades');
    expect((await asUser(db, owner.id, (tx) => listOrders(tx, org, {}))).rows.find((o) => o.id === b)?.kit).toBe('Kit 6 unidades');
  });

  it('oferta de conteúdo fixo da 123log usa o nome de lá', async () => {
    await asService(db, async (tx) => {
      await tx.query("insert into public.log123_offers (organization_id, code, name, stock_units, per_unit) values ($1, 'K12', 'Combo família', 12, false)", [org]);
      const { rows } = await tx.query("select * from private.item_kit($1, gen_random_uuid(), null, 'Combo família', 1)", [org]);
      expect(rows[0]).toEqual({ label: 'Combo família', units: 12 });
    });
  });

  it('as 7 partes somam, o lucro fecha e as visões batem entre si', async () => {
    await asUser(db, owner.id, async (tx) => addCommissionVersion(tx, org, { planId: await createCommissionPlan(tx, org, { name: 'Vendedoras' }), effectiveFrom: t, ratePercent: '5' }));
    await asUser(db, owner.id, (tx) => setOrderFreightCost(tx, org, { orderId: a, freightCents: '25,00' }));
    await asUser(db, owner.id, (tx) => saveCostSetting(tx, org, { kind: 'salary', value: '1.000,00', month }));
    await asUser(db, owner.id, (tx) => saveCostSetting(tx, org, { kind: 'tools', value: '300,00', month }));
    await asUser(db, owner.id, (tx) => saveCostSetting(tx, org, { kind: 'tax', value: '6%', month }));
    const r = await report();
    expect(r.total).toMatchObject({ orders: 3, units: 15, sold: 150000, net: 150000, received: 40000, product: 10500, freight: 2500, commission: 7500, tax: 9000, waiting: 2, missing: 0, ads: 0, other: 0 });
    const s = r.total;
    expect(s.profit).toBe(150000 - 10500 - 2500 - 7500 - 9000 - s.salary - s.tools);
    for (const k of ['sold', 'net', 'product', 'freight', 'commission', 'tax'] as const) {
      for (const list of [r.days, r.kits, r.sellers, r.orders]) expect((list as unknown as Record<string, number>[]).reduce((x, y) => x + y[k]!, 0), k).toBe(s[k]);
    }
    // mês inteiro: o valor mensal fecha sem perder centavos
    const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
    const full = await report(`${month}-01`, last);
    expect(full.total).toMatchObject({ salary: 100000, tools: 30000 });
    expect(full.days.reduce((x, y) => x + y.profit, 0)).toBe(full.total.profit);
  });

  it('valor definido ocupa o lugar da despesa da mesma categoria, também na DRE; as demais entram em outras', async () => {
    await asUser(db, owner.id, (tx) => createPayable(tx, org, { description: 'Folha', category: 'payroll', amountCents: '900,00', dueDate: t }));
    await asUser(db, owner.id, (tx) => createPayable(tx, org, { description: 'Aluguel', category: 'rent', amountCents: '50,00', dueDate: t }));
    await asUser(db, owner.id, (tx) => createPayable(tx, org, { description: 'Influenciadora', category: 'marketing', amountCents: '80,00', dueDate: t }));
    const r = await report();
    expect(r.configured.sort()).toEqual(['payroll', 'software', 'taxes']);
    expect(r.total.salary).toBeLessThan(5000);
    expect(r.total).toMatchObject({ other: 5000, ads: 8000 }); // sem conta de anúncio, vale a despesa
    const x = await asUser(db, owner.id, (tx) => dre(tx, org, { from: t, to: t }));
    expect(x.expenses).toEqual({ payroll: r.total.salary, software: r.total.tools, taxes: 9000, rent: 5000, marketing: 8000 });
  });

  it('apagar o valor do mês volta às despesas lançadas; percentual absurdo é recusado', async () => {
    await asUser(db, owner.id, (tx) => saveCostSetting(tx, org, { kind: 'salary', value: '', month }));
    expect((await report()).total.salary).toBe(90000);
    await expect(asUser(db, owner.id, (tx) => saveCostSetting(tx, org, { kind: 'tax', value: '101', month }))).rejects.toThrow();
  });

  it('frustrado conta só o que entrou; custos e comissão acompanham', async () => {
    await asService(db, (tx) => tx.query("update public.orders set financial_status = 'frustrated' where id = $1", [c]));
    const o = (await report()).orders.find((x) => x.id === c)!;
    expect(o).toMatchObject({ sold: 50000, net: 0, product: 3500, commission: 0, tax: 0, profit: -3500 });
  });

  it('frete pelo relatório da 123log: grava pelo número de lá, repete sem mexer e aponta o que não achou', async () => {
    await asService(db, (tx) => tx.query("insert into public.log123_shipments (organization_id, order_id, remote_number, status) values ($1, $2, 'MAN777', 'sent')", [org, b]));
    const text = 'ID\tFrete\nMAN777\tR$ 31,40\nMAN000\tR$ 10,00';
    expect(await asUser(db, owner.id, (tx) => importFreightReport(tx, org, text))).toEqual({ saved: 1, same: 0, unknown: ['MAN000'] });
    expect(await asUser(db, owner.id, (tx) => importFreightReport(tx, org, text))).toMatchObject({ saved: 0, same: 1 });
    expect((await report()).orders.find((x) => x.id === b)).toMatchObject({ freight: 3140, handling: null, freightState: 'ok' });
    // com a coluna Logística: custo próprio, que sai do lucro do pedido, do total e da DRE
    const before = await report(); const dreBefore = await asUser(db, owner.id, (tx) => dre(tx, org, { from: t, to: t }));
    const full = 'ID\tFrete\tLogística\nMAN777\tR$ 31,40\tR$ 7,00';
    expect(await asUser(db, owner.id, (tx) => importFreightReport(tx, org, full))).toMatchObject({ saved: 1, same: 0 });
    expect(await asUser(db, owner.id, (tx) => importFreightReport(tx, org, full))).toMatchObject({ saved: 0, same: 1 });
    expect(await asUser(db, owner.id, (tx) => importFreightReport(tx, org, text))).toMatchObject({ saved: 0, same: 1 }); // sem a coluna: não apaga
    const after = await report(); const dreAfter = await asUser(db, owner.id, (tx) => dre(tx, org, { from: t, to: t }));
    expect(after.total).toMatchObject({ handling: 700, freight: before.total.freight, profit: before.total.profit - 700 });
    expect(after.handlingMissing).toBe(before.handlingMissing - 1);
    const pick = (r: typeof after) => r.orders.find((x) => x.id === b)!;
    expect(pick(after)).toMatchObject({ handling: 700, profit: pick(before).profit - 700 });
    for (const g of [after.kits, after.sellers, after.days]) expect(g.reduce((s, x) => s + x.handling, 0)).toBe(700);
    expect(dreAfter).toMatchObject({ handlingCostCents: 700, resultCents: dreBefore.resultCents - 700 });
  });

  it('permissões: só quem vê o financeiro lê o lucro; só quem gerencia define valores', async () => {
    const p = { from: t, to: t };
    for (const u of [seller, mkt]) await expect(asUser(db, u.id, (tx) => profitReport(tx, org, p))).rejects.toMatchObject({ code: 'forbidden' });
    await asUser(db, mkt.id, (tx) => ownerReport(tx, org, p));
    expect((await asUser(db, analyst.id, (tx) => profitReport(tx, org, p))).orders).toHaveLength(3);
    for (const u of [seller, analyst]) {
      await expect(asUser(db, u.id, (tx) => saveCostSetting(tx, org, { kind: 'tools', value: '1', month }))).rejects.toMatchObject({ code: 'forbidden' });
      await expect(asUser(db, u.id, (tx) => importFreightReport(tx, org, 'ID;Frete\nMAN777;1,00'))).rejects.toMatchObject({ code: 'forbidden' });
    }
    expect((await asUser(db, mkt.id, (tx) => tx.query('select * from public.cost_settings where organization_id = $1', [org]))).rows).toHaveLength(0);
  });

  it('convite que recebe as vendas sem vendedora: assume os da 123log até a data marcada, e só uma vez', async () => {
    const nova = await createUser(db, 'pr-nova');
    await asService(db, async (tx) => {
      await tx.query("update public.orders set seller_user_id = null, external_source = '123log', external_code = 'MAN777' where id = $1", [b]);
      await tx.query("update public.orders set seller_user_id = null, external_source = '123log', external_code = 'MAN778', confirmed_at = now() + interval '1 hour' where id = $1", [c]);
      await tx.query("insert into public.invitations (organization_id, email, role_key, takes_orders_until) values ($1, $2, 'seller', now())", [org, nova.email]);
    });
    await asUser(db, nova.id, (tx) => tx.query('select public.accept_my_invitations()'));
    const { rows } = await asService(db, (tx) => tx.query('select id, seller_user_id from public.orders where organization_id = $1', [org]));
    expect(rows.find((x) => x.id === b)!.seller_user_id).toBe(nova.id);
    expect(rows.find((x) => x.id === c)!.seller_user_id).toBeNull();
    expect(rows.find((x) => x.id === a)!.seller_user_id).toBe(seller.id);
    expect((await asService(db, (tx) => tx.query('select takes_orders_until from public.invitations where organization_id = $1 and email = $2', [org, nova.email]))).rows[0]!.takes_orders_until).toBeNull();
  });
});
