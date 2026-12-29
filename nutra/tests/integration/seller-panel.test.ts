import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addMember, createCustomer, createOrder, createOrganization, createRevenueTier, createSuggestedTiers, listNotifications, listRevenueTiers, listTierAchievements,
  revenueTiersCheck, saveProduct, saveSellerTargets, sellerPanel, sellerTargetsOverview, setRevenueTierActive, toCollect, transitionOrder,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;

d('Painel do vendedor: metas, faixas de faturamento e leads urgentes (Postgres real)', () => {
  let db: Db; let org: string; let product: string;
  let owner: { id: string; email: string }; let seller: { id: string; email: string }; let other: { id: string; email: string };

  const sale = async (sellerId: string) => {
    const c = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Cliente painel', tags: '' }));
    const o = await asUser(db, owner.id, (tx) => createOrder(tx, org, { customerId: c, items: [{ productId: product, quantity: 1 }], discountCents: '0', shippingCents: '0', sellerId }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: o, axis: 'commercial', to: 'confirmed' }));
    return o;
  };

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'pv-dono'); seller = await createUser(db, 'pv-vend'); other = await createUser(db, 'pv-vend2');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Painel vendedor', slug: uniqueSlug('pv') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: other.email, role: 'seller' }));
    product = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'PV-1', name: 'Produto painel', priceCents: '100,00', costCents: '10', active: 'on' }));
    await sale(seller.id); await sale(seller.id); await sale(other.id); await sale(other.id); await sale(other.id);
  });
  afterAll(() => db.end());

  it('para cobrar: só o que chegou e não foi pago, na ordem de chegada; a conversa mostra quem ainda não foi chamado', async () => {
    const mine = (await db.pool.query('select id from public.orders where organization_id = $1 and seller_user_id = $2 order by number', [org, seller.id])).rows.map((r) => r.id as string);
    const get = (u: string, of?: string) => asUser(db, u, (tx) => toCollect(tx, org, of));
    expect(await get(seller.id)).toMatchObject({ rows: [], totalCents: 0 });
    const set = (id: string, logistics: string, financial: string, days: number | null, received = 0) => db.pool.query("update public.orders set logistics_status = $2, financial_status = $3, delivered_at = now() - make_interval(days => $4), received_cents = $5 where id = $1", [id, logistics, financial, days, received]);
    try {
      await db.pool.query("update public.orders set logistics_status = 'posted' where id = $1", [mine[0]]);
      expect(await get(seller.id)).toMatchObject({ rows: [], nextTotal: 1, next: [{ logistics: 'posted' }] }); // a caminho ainda não se cobra
      await set(mine[0]!, 'delivered', 'to_receive', 1); await set(mine[1]!, 'delivered', 'partially_received', 4, 3000);
      const cust = (await db.pool.query('select customer_id from public.orders where id = $1', [mine[1]])).rows[0].customer_id;
      const v = (await db.pool.query("insert into public.conversations (organization_id, contact_wa_id, customer_id, status, source, assignee_user_id, last_message_at) values ($1, '559190000001', $2, 'closed', 'zivechatz', $3, now()) returning id", [org, cust, seller.id])).rows[0].id;
      const say = (dir: string, days: number) => db.pool.query("insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, status, occurred_at) values ($1, $2, $3, 'text', 'oi', $4, now() - make_interval(days => $5))", [org, v, dir, dir === 'in' ? 'received' : 'sent', days]);
      await say('out', 6); // antes da chegada não conta como cobrança
      let c = await get(seller.id); expect(c.rows.map((r) => r.id)).toEqual([mine[1], mine[0]]); expect(c.totalCents).toBe(17000);
      expect(c.rows[0]).toMatchObject({ balanceCents: 7000, receivedCents: 3000, conversationId: v, lastOutAt: null }); expect(c.rows[1]!.conversationId).toBeNull();
      await say('out', 2); c = await get(seller.id); expect(c.rows[0]!.lastOutAt).toBeInstanceOf(Date); expect(c.rows[0]!.lastInAt).toBeNull();
      expect((await get(other.id)).rows).toEqual([]); await expect(get(other.id, seller.id)).rejects.toThrow(); expect((await get(owner.id, seller.id)).rows).toHaveLength(2);
      await set(mine[0]!, 'delivered', 'received', 1, 10000); expect((await get(seller.id)).rows).toHaveLength(1); // pagou, sai da lista
    } finally {
      await db.pool.query("delete from public.conversations where organization_id = $1", [org]);
      for (const id of mine) await set(id, 'awaiting_shipment', 'to_receive', null);
    }
  });

  it('proprietário define meta diária, semanal e mensal; vendedor vê o realizado e não altera', async () => {
    await asUser(db, owner.id, (tx) => saveSellerTargets(tx, org, { userId: seller.id, metric: 'orders_confirmed_cents', day: 'R$ 150,00', week: '', month: '1.000,00' }));
    await expect(asUser(db, seller.id, (tx) => saveSellerTargets(tx, org, { userId: seller.id, day: '1,00' }))).rejects.toThrow();
    await expect(asUser(db, seller.id, (tx) => tx.query('insert into public.seller_targets (organization_id, user_id, period, metric, target) values ($1,$2,$3,$4,$5)',
      [org, seller.id, 'week', 'orders_confirmed_count', 1]))).rejects.toThrow();

    const p = await asUser(db, seller.id, (tx) => sellerPanel(tx, org));
    expect(p.sales).toMatchObject({ todayOrders: 2, todayCents: 20000, monthCents: 20000 });
    expect(p.targets.map((t) => t.period)).toEqual(['day', 'month']);
    expect(p.targets[0]).toMatchObject({ target: 15000, actual: 20000 });
    expect(p.targets[1]).toMatchObject({ target: 100000, actual: 20000 });
    expect(p.rank).toEqual({ position: 2, sellers: 2 });

    // campo vazio remove; o outro vendedor não vê as metas do colega
    await asUser(db, owner.id, (tx) => saveSellerTargets(tx, org, { userId: seller.id, metric: 'orders_confirmed_cents', day: '', week: '500', month: '1.000,00' }));
    expect((await asUser(db, seller.id, (tx) => sellerPanel(tx, org))).targets.map((t) => t.period)).toEqual(['week', 'month']);
    expect((await asUser(db, other.id, (tx) => sellerPanel(tx, org))).targets).toEqual([]);
    expect(await asUser(db, other.id, (tx) => tx.query('select * from public.seller_targets where organization_id = $1', [org])).then((r) => r.rowCount)).toBe(0);
    const ov = await asUser(db, owner.id, (tx) => sellerTargetsOverview(tx, org));
    expect(ov.filter((t) => t.userId === seller.id)).toHaveLength(2);
    await expect(asUser(db, seller.id, (tx) => sellerTargetsOverview(tx, org))).rejects.toThrow();
  });

  it('faixas de faturamento: conquista uma vez só, vendedor e gestor são avisados', async () => {
    await asUser(db, owner.id, (tx) => createRevenueTier(tx, org, { name: 'Placa 150', threshold: '150,00', reward: 'Bônus de R$ 50', scope: 'month', metric: 'orders_confirmed_cents' }));
    await asUser(db, owner.id, (tx) => createRevenueTier(tx, org, { name: 'Placa 1K', threshold: '1.000,00', scope: 'month', metric: 'orders_confirmed_cents' }));
    await expect(asUser(db, seller.id, (tx) => createRevenueTier(tx, org, { name: 'Minha', threshold: '1,00' }))).rejects.toThrow();
    await expect(asUser(db, seller.id, (tx) => revenueTiersCheck(tx))).rejects.toThrow();

    await asService(db, (tx) => revenueTiersCheck(tx));
    await asService(db, (tx) => revenueTiersCheck(tx)); // de novo: nada repetido
    const ach = await asUser(db, owner.id, (tx) => listTierAchievements(tx, org));
    expect(ach.map((a) => `${a.tierName}`).sort()).toEqual(['Placa 150', 'Placa 150']); // os dois vendedores passaram de R$ 150
    expect(await asUser(db, seller.id, (tx) => listTierAchievements(tx, org))).toHaveLength(1); // vê só a própria

    const p = await asUser(db, seller.id, (tx) => sellerPanel(tx, org));
    expect(p.tiers.map((t) => [t.name, t.actual, t.reachedAt !== null])).toEqual([['Placa 150', 20000, true], ['Placa 1K', 20000, false]]);
    const mine = await asUser(db, seller.id, (tx) => listNotifications(tx, org));
    expect(mine.filter((x) => x.kind === 'tier.reached')).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: 'Você conquistou a faixa Placa 150!', body: 'Prêmio: Bônus de R$ 50', link: '/vendedor' });
    expect((await asUser(db, owner.id, (tx) => listNotifications(tx, org))).filter((x) => x.kind === 'tier.reached.team')).toHaveLength(2);

    // faixas sugeridas não duplicam; desativada some do painel
    expect(await asUser(db, owner.id, (tx) => createSuggestedTiers(tx, org))).toBe(6);
    expect(await asUser(db, owner.id, (tx) => createSuggestedTiers(tx, org))).toBe(0);
    const k1 = (await asUser(db, owner.id, (tx) => listRevenueTiers(tx, org))).find((t) => t.name === 'Placa 1K')!;
    await asUser(db, owner.id, (tx) => setRevenueTierActive(tx, org, k1.id, false));
    expect((await asUser(db, seller.id, (tx) => sellerPanel(tx, org))).tiers.some((t) => t.name === 'Placa 1K')).toBe(false);
  });

  it('lead urgente: passou por todo o funil e ninguém respondeu; some quando outro atendente assume', async () => {
    const conv = await asService(db, async (tx) => {
      const f = (await tx.query<{ id: string }>(`insert into public.funnels (organization_id, name) values ($1, 'Funil teste') returning id`, [org])).rows[0]!.id;
      const c = (await tx.query<{ id: string }>(`insert into public.conversations (organization_id, contact_wa_id, contact_name, last_preview, unread_count)
        values ($1, '5591900000001', 'Maria Lead', 'Quero comprar', 1) returning id`, [org])).rows[0]!.id;
      await tx.query(`insert into public.funnel_runs (organization_id, funnel_id, conversation_id, status, source, finished_at)
        values ($1, $2, $3, 'handed_off', 'new_conversation', now() - interval '15 minutes')`, [org, f, c]);
      // funil ainda rodando não conta
      const c2 = (await tx.query<{ id: string }>(`insert into public.conversations (organization_id, contact_wa_id) values ($1, '5591900000002') returning id`, [org])).rows[0]!.id;
      await tx.query(`insert into public.funnel_runs (organization_id, funnel_id, conversation_id, status, source) values ($1, $2, $3, 'waiting_reply', 'new_conversation')`, [org, f, c2]);
      return c;
    });
    const p = await asUser(db, seller.id, (tx) => sellerPanel(tx, org));
    expect(p.urgent?.count).toBe(1);
    expect(p.urgent?.items[0]).toMatchObject({ id: conv, name: 'Maria Lead', mine: false, preview: 'Quero comprar', unread: 1 });
    expect(p.service).toMatchObject({ queue: 2, mineOpen: 0 });

    await asService(db, (tx) => tx.query('update public.conversations set assignee_user_id = $2 where id = $1', [conv, other.id]));
    expect((await asUser(db, seller.id, (tx) => sellerPanel(tx, org))).urgent?.count).toBe(0);
    expect((await asUser(db, other.id, (tx) => sellerPanel(tx, org))).urgent?.items[0]).toMatchObject({ id: conv, mine: true });
  });
});
