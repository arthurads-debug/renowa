import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { ORDER_TRANSITIONS, applyBasisPoints, cents } from '@nutra/shared';
import {
  addAddress, addCommissionVersion, addMember, commissionReport, createCommissionPlan, createCustomer, createDeal, createGoal, createOrder,
  createOrganization, createTask, dashboardSummary, flowSnapshot, getBoard, getCustomer, getOrder, goalProgress, grantAward, listActiveMembers, listCustomers,
  listNotifications, listOrders, listTasks, markNotificationsRead, moveDeal, realtimeSnapshot, receiveOrder, salesReport, saveCustomerPrivate,
  saveKit, saveProduct, setTaskStatus, teamPerformance, transitionOrder, unreadCount,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());

d('Fases 2, 8 e 9 · comercial, equipe e painéis (Postgres real)', () => {
  let db: Db;
  let owner: { id: string; email: string };
  let seller: { id: string; email: string };
  let analyst: { id: string; email: string };
  let tv: { id: string; email: string };
  let mkt: { id: string; email: string };
  let stranger: { id: string; email: string };
  let org: string;
  let customerId: string; let productA: string; let productB: string; let kitId: string;

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'dono2'); seller = await createUser(db, 'vend2'); analyst = await createUser(db, 'anal');
    await allowOrgCreation(db, owner.id);
    tv = await createUser(db, 'tv'); mkt = await createUser(db, 'mkt'); stranger = await createUser(db, 'fora');
    await allowOrgCreation(db, stranger.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Nutra Comercial', slug: uniqueSlug('c') }));
    await asUser(db, stranger.id, (tx) => createOrganization(tx, { name: 'Outra', slug: uniqueSlug('o') }));
    for (const [u, role] of [[seller, 'seller'], [analyst, 'analyst'], [tv, 'tv'], [mkt, 'marketing']] as const)
      await asUser(db, owner.id, (tx) => addMember(tx, org, { email: u.email, role }));
    productA = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'CAPS-60', name: 'Cápsulas 60', priceCents: '197,00', costCents: '40,00', active: 'on' }));
    productB = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'CHA-01', name: 'Chá detox', priceCents: '49,90', costCents: '10', active: 'on' }));
    kitId = await asUser(db, owner.id, (tx) => saveKit(tx, org, null, { sku: 'KIT-3', name: 'Kit 3 meses', priceCents: '497,00', active: 'on', items: [{ productId: productA, quantity: 3 }] }));
    customerId = await asUser(db, seller.id, (tx) => createCustomer(tx, org, { name: 'Maria Teste', phone: '(91) 98888-7777', email: 'maria@teste.local', tags: 'vip, recompra' }));
  });
  afterAll(() => db.end());

  it('transições do código são idênticas às do banco', async () => {
    const { rows } = await asService(db, (tx) => tx.query('select axis, from_status, to_status, permission from public.order_transitions'));
    const fromDb = rows.map((r) => `${r.axis}|${r.from_status}|${r.to_status}|${r.permission}`).sort();
    expect(fromDb).toEqual(ORDER_TRANSITIONS.map((t) => t.join('|')).sort());
  });

  it('cliente: telefone normalizado, busca e CPF protegido por customers.pii', async () => {
    const list = await asUser(db, seller.id, (tx) => listCustomers(tx, org, { q: '98888' }));
    expect(list.rows[0]?.phone).toBe('+5591988887777');
    expect(list.rows[0]?.tags).toEqual(['vip', 'recompra']);
    await asUser(db, seller.id, (tx) => saveCustomerPrivate(tx, org, customerId, { cpf: '529.982.247-25' }));
    await expect(asUser(db, seller.id, (tx) => saveCustomerPrivate(tx, org, customerId, { cpf: '111.111.111-11' }))).rejects.toThrow();
    await asUser(db, seller.id, (tx) => addAddress(tx, org, customerId, { zip: '66000-000', street: 'Av. Nazaré', number: '100', district: 'Nazaré', city: 'Belém', state: 'pa' }));
    const bySeller = await asUser(db, seller.id, (tx) => getCustomer(tx, org, customerId));
    expect(bySeller.private?.cpf).toBe('52998224725');
    const byAnalyst = await asUser(db, analyst.id, (tx) => tx.query('select * from public.customer_private'));
    expect(byAnalyst.rowCount).toBe(0);
    // auditoria mascara CPF
    const audit = await asService(db, (tx) => tx.query(`select after from public.audit_logs where entity_type = 'customer_private' and organization_id = $1`, [org]));
    expect(JSON.stringify(audit.rows)).not.toContain('52998224725');
  });

  it('outra organização não vê nada', async () => {
    const r = await asUser(db, stranger.id, (tx) => tx.query('select 1 from public.customers where organization_id = $1 union all select 1 from public.orders where organization_id = $1', [org]));
    expect(r.rowCount).toBe(0);
    await expect(asUser(db, stranger.id, (tx) => listCustomers(tx, org))).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('pedido: preço vem do cadastro, totais no banco, desconto validado', async () => {
    const id = await asUser(db, seller.id, (tx) => createOrder(tx, org, {
      customerId, items: [{ productId: productA, quantity: 2 }, { kitId, quantity: 1 }, { productId: productB, quantity: 1 }],
      discountCents: '10,00', shippingCents: '25,50',
    }));
    const o = await asUser(db, seller.id, (tx) => getOrder(tx, org, id));
    expect(o.order.subtotalCents).toBe(2 * 19700 + 49700 + 4990);
    expect(o.order.totalCents).toBe(2 * 19700 + 49700 + 4990 - 1000 + 2550);
    expect(o.order.commercial).toBe('draft');
    expect(o.order.number).toBeGreaterThan(0);
    await expect(asUser(db, seller.id, (tx) => createOrder(tx, org, { customerId, items: [{ productId: productB, quantity: 1 }], discountCents: '100,00' })))
      .rejects.toMatchObject({ code: 'invalid' });
    // escrita direta é negada
    await expect(asUser(db, seller.id, (tx) => tx.query(`update public.orders set total_cents = 1 where id = $1`, [id]))).rejects.toThrow(/permission denied/);
  });

  it('máquinas de estado: permissões, histórico, eventos e notificações', async () => {
    const id = await asUser(db, seller.id, (tx) => createOrder(tx, org, { customerId, items: [{ productId: productA, quantity: 1 }] }));
    await expect(asUser(db, seller.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'logistics', to: 'posted' }))).rejects.toMatchObject({ code: 'invalid' });
    await asUser(db, seller.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'commercial', to: 'confirmed' }));
    await expect(asUser(db, seller.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'logistics', to: 'posted' }))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'logistics', to: 'delivered' }))).rejects.toMatchObject({ code: 'invalid' });
    for (const to of ['posted', 'in_transit', 'delivered']) await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'logistics', to }));
    await expect(asUser(db, seller.id, (tx) => receiveOrder(tx, org, { orderId: id, amountCents: '50,00' }))).rejects.toMatchObject({ code: 'forbidden' });
    await asUser(db, owner.id, (tx) => receiveOrder(tx, org, { orderId: id, amountCents: '50,00' }));
    await expect(asUser(db, owner.id, (tx) => receiveOrder(tx, org, { orderId: id, amountCents: '500,00' }))).rejects.toMatchObject({ code: 'invalid' });
    await asUser(db, owner.id, (tx) => receiveOrder(tx, org, { orderId: id, amountCents: '147,00' }));
    const o = await asUser(db, seller.id, (tx) => getOrder(tx, org, id));
    expect(o.order.logistics).toBe('delivered');
    expect(o.order.financial).toBe('received');
    expect(o.order.receivedCents).toBe(19700);
    expect(o.history.map((h) => `${h.axis}:${h.to}`)).toEqual(expect.arrayContaining(['commercial:confirmed', 'logistics:delivered', 'financial:partially_received', 'financial:received']));
    const ev = await asService(db, (tx) => tx.query(`select event_type from public.outbox_events where aggregate_id = $1 and event_type like 'order.%status_changed'`, [id]));
    expect(ev.rowCount).toBe(6);
    const notes = await asUser(db, seller.id, (tx) => listNotifications(tx, org));
    expect(notes.map((x) => x.kind)).toEqual(expect.arrayContaining(['order.delivered', 'order.received']));
    expect(await asUser(db, seller.id, (tx) => unreadCount(tx, org))).toBeGreaterThanOrEqual(2);
    await asUser(db, seller.id, (tx) => markNotificationsRead(tx, org));
    expect(await asUser(db, seller.id, (tx) => unreadCount(tx, org))).toBe(0);
    // ninguém lê notificação alheia
    const other = await asUser(db, owner.id, (tx) => tx.query('select 1 from public.notifications where user_id = $1', [seller.id]));
    expect(other.rowCount).toBe(0);
    const mine = await asUser(db, seller.id, (tx) => listOrders(tx, org, { mine: '1' }));
    expect(mine.rows.every((r) => r.sellerUserId === seller.id)).toBe(true);
  });

  it('CRM: funil padrão, negócio e status pela etapa', async () => {
    const board = await asUser(db, seller.id, (tx) => getBoard(tx, org));
    expect(board.stages.map((s) => s.name)).toEqual(['Novo contato', 'Em negociação', 'Proposta enviada', 'Ganho', 'Perdido']);
    const dealId = await asUser(db, seller.id, (tx) => createDeal(tx, org, { pipelineId: board.current!.id, stageId: board.stages[0]!.id, title: 'Kit para Maria', valueCents: '497', customerId }));
    const won = board.stages.find((s) => s.kind === 'won')!;
    await asUser(db, seller.id, (tx) => moveDeal(tx, org, { dealId, stageId: won.id }));
    const r = await asService(db, (tx) => tx.query('select status, closed_at from public.deals where id = $1', [dealId]));
    expect(r.rows[0].status).toBe('won');
    expect(r.rows[0].closed_at).not.toBeNull();
    await expect(asUser(db, analyst.id, (tx) => createDeal(tx, org, { pipelineId: board.current!.id, stageId: board.stages[0]!.id, title: 'X', valueCents: '1' }))).rejects.toThrow();
  });

  it('tarefas: notifica o responsável, que conclui mas não edita', async () => {
    // marketing só tem tasks.read: conclui a própria tarefa, mas não edita
    const taskId = await asUser(db, owner.id, (tx) => createTask(tx, org, { title: 'Revisar campanha', assigneeId: mkt.id, dueAt: today() }));
    const notes = await asUser(db, mkt.id, (tx) => listNotifications(tx, org));
    expect(notes.some((x) => x.kind === 'task.assigned')).toBe(true);
    await asUser(db, mkt.id, (tx) => setTaskStatus(tx, org, { taskId, status: 'done' }));
    await expect(asUser(db, mkt.id, (tx) => tx.query(`update public.tasks set title = 'outro' where id = $1`, [taskId]))).rejects.toThrow(/sem permissão/);
    const tasks = await asUser(db, mkt.id, (tx) => listTasks(tx, org, { scope: 'mine' }));
    expect(tasks.find((t) => t.id === taskId)?.completedAt).not.toBeNull();
    await expect(asUser(db, mkt.id, (tx) => createTask(tx, org, { title: 'Nova' }))).rejects.toMatchObject({ code: 'forbidden' });
    const sellerTask = await asUser(db, seller.id, (tx) => createTask(tx, org, { title: 'Ligar para Maria', customerId }));
    expect((await asUser(db, seller.id, (tx) => listTasks(tx, org))).some((t) => t.id === sellerTask && t.assigneeUserId === seller.id)).toBe(true);
    const members = await asUser(db, seller.id, (tx) => listActiveMembers(tx, org));
    expect(members.length).toBe(5);
  });

  it('metas, premiações, comissões versionadas e desempenho', async () => {
    const t = today();
    await asUser(db, owner.id, (tx) => createGoal(tx, org, { name: 'Vendas do mês', metric: 'orders_received_cents', userId: seller.id, periodStart: t, periodEnd: t, target: '1.000,00' }));
    const goals = await asUser(db, seller.id, (tx) => goalProgress(tx, org));
    expect(goals[0]?.actual).toBe(19700);
    await asUser(db, owner.id, (tx) => grantAward(tx, org, { userId: seller.id, title: 'Destaque do dia' }));
    expect((await asUser(db, seller.id, (tx) => listNotifications(tx, org))).some((x) => x.kind === 'award.granted')).toBe(true);
    await expect(asUser(db, seller.id, (tx) => createGoal(tx, org, { name: 'Meta indevida', metric: 'orders_confirmed_count', periodStart: t, periodEnd: t, target: '1' }))).rejects.toMatchObject({ code: 'forbidden' });

    const plan = await asUser(db, owner.id, (tx) => createCommissionPlan(tx, org, { name: 'Padrão' }));
    await asUser(db, owner.id, (tx) => addCommissionVersion(tx, org, { planId: plan, effectiveFrom: '2020-01-01', ratePercent: '5' }));
    await asUser(db, owner.id, (tx) => addCommissionVersion(tx, org, { planId: plan, effectiveFrom: '2999-01-01', ratePercent: '50' }));
    expect((await asUser(db, owner.id, (tx) => tx.query('update public.commission_plan_versions set rate_bp = 1 where plan_id = $1', [plan]))).rowCount).toBe(0);
    await expect(asService(db, (tx) => tx.query('update public.commission_plan_versions set rate_bp = 1 where plan_id = $1', [plan]))).rejects.toThrow(/imutável/);
    const rep = await asUser(db, seller.id, (tx) => commissionReport(tx, org, { from: t, to: t }));
    expect(rep).toHaveLength(1);
    expect(rep[0]!.commissionCents).toBe(applyBasisPoints(cents(19700), 500));
    const perf = await asUser(db, owner.id, (tx) => teamPerformance(tx, org, { from: t, to: t }));
    expect(perf.find((p) => p.userId === seller.id)?.receivedCents).toBe(19700);
    await expect(asUser(db, seller.id, (tx) => teamPerformance(tx, org, { from: t, to: t }))).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('arredondamento bancário do banco = do código', async () => {
    for (const [amount, bp] of [[12345, 333], [25, 5000], [35, 5000], [19700, 500], [1, 4999], [99999, 1234]] as const) {
      const r = await asService(db, (tx) => tx.query('select private.apply_bp($1, $2) as v', [amount, bp]));
      expect(Number(r.rows[0].v)).toBe(applyBasisPoints(cents(amount), bp));
    }
  });

  it('painéis: visão geral, tempo real (TV sem nomes) e relatórios', async () => {
    const s = await asUser(db, analyst.id, (tx) => dashboardSummary(tx, org));
    expect(s.today.orders).toBeGreaterThanOrEqual(1);
    expect(s.series).toHaveLength(30);
    const full = await asUser(db, owner.id, (tx) => realtimeSnapshot(tx, org));
    expect(full.ranking.length).toBeGreaterThan(0);
    const tvView = await asUser(db, tv.id, (tx) => realtimeSnapshot(tx, org));
    expect(tvView.ranking).toEqual([]);
    expect(JSON.stringify(tvView)).not.toContain('Maria');
    // fluxo do funil: números de hoje e tela só para quem tem realtime.read (a conta de TV não vê)
    const flow = await asUser(db, owner.id, (tx) => flowSnapshot(tx, org));
    expect(flow.stages.confirmed.value).toBeGreaterThanOrEqual(1);
    expect(flow.stages.confirmed.cents).toBeGreaterThan(0);
    expect(Object.keys(flow.stages)).toHaveLength(9);
    expect(flow).toMatchObject({ oldest: null, speed: { finished: 0, attended: 0, onTime: 0, median: null } });
    await expect(asUser(db, tv.id, (tx) => flowSnapshot(tx, org))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(asUser(db, tv.id, (tx) => dashboardSummary(tx, org))).rejects.toMatchObject({ code: 'forbidden' });
    const t = today();
    const byProduct = await asUser(db, analyst.id, (tx) => salesReport(tx, org, { from: t, to: t, group: 'product' }));
    expect(byProduct.rows.find((r) => r.label === 'Cápsulas 60')?.quantity).toBeGreaterThanOrEqual(1);
    const byDay = await asUser(db, analyst.id, (tx) => salesReport(tx, org, { from: t, to: t, group: 'day' }));
    expect(byDay.rows).toHaveLength(1);
    await expect(asUser(db, seller.id, (tx) => salesReport(tx, org, { from: t, to: t }))).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('funções internas não podem ser chamadas por usuários', async () => {
    await expect(asUser(db, owner.id, (tx) => tx.query(`select private.emit_event($1, 'x', 'x', 'x', '{}', 'x')`, [org]))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, owner.id, (tx) => tx.query(`select private.notify($1, $2, 'x', 'x', null, null)`, [org, seller.id]))).rejects.toThrow(/permission denied/);
  });
});
