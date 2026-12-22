import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addCommissionVersion, addMember, adAccountsDiscovered, cancelOrder, chooseAdAccounts, createCommissionPlan, createOrganization, findCustomerByPhone, listAdAccounts,
  dashboardSummary, getOrder, listReceivables, listSellerCampaigns, quickOrder, receiveOrder, saveKit, saveProduct, setOrderPaymentMethod, transitionOrder, sellerDashboard, setCampaignSeller, storeAdLogin, storeAdSync,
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

  it('kit, quantidade personalizada e forma de pagamento: o combinado é controle, o recebimento guarda como entrou', async () => {
    const o2 = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Kits', slug: uniqueSlug('kits') }));
    await asUser(db, owner.id, (tx) => addMember(tx, o2, { email: seller.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, o2, { email: other.email, role: 'seller' }));
    const p = await asUser(db, owner.id, (tx) => saveProduct(tx, o2, null, { sku: 'U', name: 'Frasco', priceCents: '488,00', costCents: '7,00', active: 'on' }));
    const kit = await asUser(db, owner.id, (tx) => saveKit(tx, o2, null, { sku: 'K4', name: 'Kit 4 unidades', priceCents: '488,00', active: 'on', items: [{ productId: p, quantity: 4 }] }));
    let i = 0;
    const sell = async (over: Record<string, unknown>) => {
      const id = await asUser(db, seller.id, (tx) => quickOrder(tx, o2, { name: 'Cliente', phone: `9199000777${i++}`, ...address, discountCents: '0', shippingCents: '0', ...over }));
      return { id, ...(await asUser(db, owner.id, (tx) => getOrder(tx, o2, id))) };
    };
    // kit no preço da tabela
    const a = await sell({ items: [{ kitId: kit, quantity: 1 }], paymentMethod: 'boleto' });
    expect(a.order).toMatchObject({ commercial: 'confirmed', totalCents: 48800, discountCents: 0, shippingCents: 0, paymentMethod: 'boleto', paidBy: [] });
    expect(a.items[0]).toMatchObject({ kitLabel: 'Kit 4 unidades', quantity: 1 });
    // kit mais barato é desconto; o que passa do preço do kit no cartão é taxa do parcelamento, fora da conta
    expect((await sell({ items: [{ kitId: kit, quantity: 1 }], agreedCents: '450,00', paymentMethod: 'pix' })).order).toMatchObject({ totalCents: 45000, subtotalCents: 48800, discountCents: 3800 });
    expect((await sell({ items: [{ kitId: kit, quantity: 1 }], agreedCents: '531,32', paymentMethod: 'card' })).order).toMatchObject({ totalCents: 48800, cardFeeCents: 4332, subtotalCents: 48800, discountCents: 0, shippingCents: 0 });
    // personalizado: quantidade e valor livres, sem desconto fictício sobre a tabela; a sobra do arredondamento é de centavos
    const c = await sell({ items: [{ productId: p, quantity: 5 }], agreedCents: '600,01', paymentMethod: 'pix' });
    expect(c.order).toMatchObject({ totalCents: 60001, subtotalCents: 60005, discountCents: 4, shippingCents: 0 });
    expect(c.items[0]).toMatchObject({ quantity: 5, unitPriceCents: 12001, kitLabel: 'Oferta personalizada · 5 un.' });
    const two = await asUser(db, owner.id, (tx) => saveProduct(tx, o2, null, { sku: 'V', name: 'Outro', priceCents: '10,00', costCents: '1,00', active: 'on' }));
    const m = await sell({ items: [{ productId: p, quantity: 3 }, { productId: two, quantity: 7 }], agreedCents: '333,33' });
    expect(m.order.totalCents).toBe(33333); expect(m.order.discountCents).toBeLessThan(10); expect(m.order.paymentMethod).toBeNull();

    // quem vendeu corrige a forma; colega não; forma inválida não
    await asUser(db, seller.id, (tx) => setOrderPaymentMethod(tx, o2, { orderId: a.id, method: 'card' }));
    await expect(asUser(db, other.id, (tx) => setOrderPaymentMethod(tx, o2, { orderId: a.id, method: 'pix' }))).rejects.toThrow();
    await expect(asUser(db, seller.id, (tx) => setOrderPaymentMethod(tx, o2, { orderId: a.id, method: 'cheque' }))).rejects.toThrow();
    // valor só muda em rascunho
    await expect(asUser(db, seller.id, (tx) => tx.query('select public.order_set_agreed($1,$2,100)', [o2, a.id]))).rejects.toThrow(/antes de confirmar/);
    expect((await asUser(db, owner.id, (tx) => listReceivables(tx, o2, {}))).rows.find((r) => r.id === a.id)?.paymentMethod).toBe('card');

    // quem vendeu cancela antes do envio, com motivo; colega não; enviado ou pago não
    const cancel = (u: string, orderId: string, reason = 'Cliente desistiu') => asUser(db, u, (tx) => cancelOrder(tx, o2, { orderId, reason }));
    await expect(cancel(other.id, c.id)).rejects.toThrow(/permiss/);
    await expect(cancel(seller.id, c.id, 'x')).rejects.toThrow();
    await cancel(seller.id, c.id);
    const gone = await asUser(db, owner.id, (tx) => getOrder(tx, o2, c.id));
    expect(gone.order.commercial).toBe('canceled');
    expect(gone.history[0]).toMatchObject({ to: 'canceled', note: 'Cliente desistiu' });
    await expect(cancel(seller.id, c.id)).rejects.toThrow(/já está cancelado/);
    // a gestão é avisada com o nome de quem cancelou e o motivo; quem cancelou não recebe o próprio aviso
    const told = (await db.pool.query("select n.user_id, n.title, n.body from public.notifications n where n.organization_id = $1 and n.kind = 'order.canceled'", [o2])).rows;
    const name = (await db.pool.query("select coalesce(nullif(trim(full_name), ''), email) n from public.profiles where id = $1", [seller.id])).rows[0].n;
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ user_id: owner.id, title: `Pedido #${gone.order.number} cancelado por vendedora ${name}` });
    expect(told[0].body).toContain('motivo: Cliente desistiu');
    await asService(db, (tx) => tx.query("update public.orders set logistics_status = 'posted' where id = $1", [m.id]));
    await expect(cancel(seller.id, m.id)).rejects.toThrow(/já foi enviado/);

    // rascunho: guarda kit e valor, aceita sem forma de pagamento, não conta como venda; confirmado depois, vale
    const r = await sell({ items: [{ kitId: kit, quantity: 1 }], confirm: '0' });
    expect(r.order).toMatchObject({ commercial: 'draft', totalCents: 48800, paymentMethod: null });
    await asUser(db, seller.id, (tx) => transitionOrder(tx, o2, { orderId: r.id, axis: 'commercial', to: 'confirmed' }));
    expect((await asUser(db, owner.id, (tx) => getOrder(tx, o2, r.id))).order.commercial).toBe('confirmed');

    // editar rascunho: mesmo pedido e número, outro kit, endereço, nome e pagamento; a colega e o pedido confirmado não
    const e1 = await sell({ items: [{ productId: p, quantity: 1 }], agreedCents: '488,00', paymentMethod: 'pix', confirm: '0' });
    const phone = e1.order.customerPhone;
    const edit = (u: string, over: Record<string, unknown>) => asUser(db, u, (tx) => quickOrder(tx, o2, { orderId: e1.id, name: 'Cliente Certo', phone, ...address, discountCents: '0', shippingCents: '0',
      items: [{ kitId: kit, quantity: 1 }], confirm: '0', ...over }));
    await expect(edit(other.id, {})).rejects.toThrow(/permiss/);
    expect(await edit(seller.id, { street: 'Rua Nova', number: '77', notes: 'portão azul' })).toBe(e1.id);
    const e2 = await asUser(db, owner.id, (tx) => getOrder(tx, o2, e1.id));
    expect(e2.order).toMatchObject({ number: e1.order.number, commercial: 'draft', customerId: e1.order.customerId, customerName: 'Cliente Certo', totalCents: 48800, discountCents: 0, paymentMethod: null,
      notes: 'portão azul', sellerUserId: seller.id, shippingAddress: expect.objectContaining({ street: 'Rua Nova', number: '77' }) });
    expect(e2.items).toEqual([expect.objectContaining({ kitId: kit, productId: null, quantity: 1 })]);
    // gestão edita e lança de vez: a venda continua de quem vendeu
    await edit(owner.id, { items: [{ productId: p, quantity: 5 }], agreedCents: '600,00', paymentMethod: 'boleto', confirm: '1' });
    expect((await asUser(db, owner.id, (tx) => getOrder(tx, o2, e1.id))).order).toMatchObject({ commercial: 'confirmed', totalCents: 60000, paymentMethod: 'boleto', sellerUserId: seller.id });
    await expect(edit(seller.id, { name: 'Outro' })).rejects.toThrow(/rascunho/);
    expect((await asUser(db, owner.id, (tx) => getOrder(tx, o2, e1.id))).order.customerName).toBe('Cliente Certo');

    // combinado cartão, entrou por Pix: os dois ficam registrados
    await asUser(db, owner.id, (tx) => receiveOrder(tx, o2, { orderId: a.id, amountCents: '488,00', method: 'pix' }));
    expect((await asUser(db, owner.id, (tx) => getOrder(tx, o2, a.id))).order).toMatchObject({ financial: 'received', paymentMethod: 'card', paidBy: [{ method: 'pix', cents: 48800 }] });
    await expect(cancel(seller.id, a.id)).rejects.toThrow(/pagamento recebido/);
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

  it('mais vendidos: frascos avulsos na quantidade de um kit (como a 123log manda) contam como esse kit', async () => {
    const o3 = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Kits 123', slug: uniqueSlug('kits123') }));
    await asUser(db, owner.id, (tx) => addMember(tx, o3, { email: seller.email, role: 'seller' }));
    const p = await asUser(db, owner.id, (tx) => saveProduct(tx, o3, null, { sku: 'URO', name: 'Urovix', priceCents: '122,00', costCents: '7,00', active: 'on' }));
    const k4 = await asUser(db, owner.id, (tx) => saveKit(tx, o3, null, { sku: 'KIT-4', name: 'Kit 4 frascos', priceCents: '488,00', active: 'on', items: [{ productId: p, quantity: 4 }] }));
    await asUser(db, owner.id, (tx) => saveKit(tx, o3, null, { sku: 'KIT-6', name: 'Kit 6 frascos', priceCents: '688,00', active: 'on', items: [{ productId: p, quantity: 6 }] }));
    let i = 0;
    const sell = (items: unknown[]) => asUser(db, seller.id, (tx) => quickOrder(tx, o3, { name: 'Cliente', phone: `9199000888${i++}`, ...address, discountCents: '0', shippingCents: '0', paymentMethod: 'pix', items }));
    await sell([{ productId: p, quantity: 6 }]);
    await sell([{ productId: p, quantity: 6 }]);
    await sell([{ productId: p, quantity: 4 }]);
    await sell([{ kitId: k4, quantity: 1 }]);
    await sell([{ productId: p, quantity: 3 }]);
    const t = today();
    const d = await asUser(db, seller.id, (tx) => sellerDashboard(tx, o3, { from: t, to: t }));
    expect(d.topProducts.map((x) => [x.name, x.qty])).toEqual([['Urovix', 3], ['Kit 6 frascos', 2], ['Kit 4 frascos', 2]]);
    const items = (await db.pool.query('select i.kit_label from public.order_items i join public.orders o on o.id = i.order_id where i.organization_id = $1 order by o.number', [o3])).rows;
    expect(items.map((x) => x.kit_label)).toEqual(['Kit 6 frascos', 'Kit 6 frascos', 'Kit 4 frascos', 'Kit 4 frascos', 'Oferta personalizada · 3 un.']);
    const s = await asUser(db, owner.id, (tx) => dashboardSummary(tx, o3, { from: t, to: t }));
    expect(s.topProducts.map((x) => x.name).sort()).toEqual(['Kit 4 frascos', 'Kit 6 frascos', 'Urovix']);
  });
});
