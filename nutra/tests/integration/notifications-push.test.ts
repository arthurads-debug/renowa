import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addMember, connectWhatsapp, createCustomer, createOrder, createOrganization, listAutomationRuns, myPushDevices, myWhatsapp, pushResult, pushTargets,
  receiveOrder, saveAutomation, saveProduct, savePushSubscription, sendTestNotification, setMemberWhatsapp, teamWhatsapp, transitionOrder,
  webPushKeys, webPushKeysInit, addWebhook, myWebhooks, simulateNotification, SIMULATION_STEPS, ownWebhookUrl, removeWebhook, webhookResult, webhookTargets, deliverySince,
} from '@nutra/domain';
import { drainOnce } from '@nutra/events/outbox';
import { automationConsumer } from '@nutra/automation-engine';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
let seq = 0;
const CFG = { token: 'test-token-xyz', version: 'v27.0', appId: null, appSecret: null };
const sub = (n: number) => ({ endpoint: `https://push.example.test/send/${Date.now()}-${n}-${++seq}`, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) }, device: 'iPhone · Safari' });

d('Notificações no celular e WhatsApp da atendente (Postgres real)', () => {
  let db: Db;
  let owner: { id: string }; let manager: { id: string; email: string }; let seller: { id: string; email: string }; let fin: { id: string; email: string };
  let org: string; let productId: string; let customerId: string;

  const notifs = async (orderId: string, kind: string) => (await asService(db, (tx) => tx.query(
    `select user_id, title, body from public.notifications where organization_id = $1 and kind = $2 and link = '/pedidos/' || $3`, [org, kind, orderId]))).rows;
  const sale = async (who = seller.id) => {
    const id = await asUser(db, who, (tx) => createOrder(tx, org, { customerId, items: [{ productId, quantity: 2 }], discountCents: '0', shippingCents: '0', sellerId: seller.id }));
    await asUser(db, who, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'commercial', to: 'confirmed' }));
    return id;
  };

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'np-dono'); manager = await createUser(db, 'np-ger'); seller = await createUser(db, 'np-vend'); fin = await createUser(db, 'np-fin');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Push', slug: uniqueSlug('np') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: manager.email, role: 'manager' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: fin.email, role: 'finance' }));
    productId = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: `NP-${Date.now()}`, name: 'Colágeno', priceCents: '100,00', costCents: '10,00', active: 'on' }));
    customerId = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Maria Cliente', phone: '91988887777', tags: '' }));
  });
  afterAll(() => db.end());
  afterEach(() => { vi.unstubAllGlobals(); });

  it('venda fechada avisa gestores e a vendedora (menos quem fechou); financeiro não recebe', async () => {
    const id = await sale();
    const rows = await notifs(id, 'order.confirmed');
    const who = rows.map((r) => r.user_id);
    expect(who).toEqual(expect.arrayContaining([owner.id, manager.id]));
    expect(who).not.toContain(seller.id);   // ela mesma fechou
    expect(who).not.toContain(fin.id);
    expect(rows[0]!.title).toMatch(/^Venda fechada · #\d+ · R\$ 200,00$/);
    expect(rows[0]!.body).toContain('Maria Cliente');

    // fechada pelo gestor: a vendedora do pedido também é avisada
    const id2 = await sale(owner.id);
    expect((await notifs(id2, 'order.confirmed')).map((r) => r.user_id)).toEqual(expect.arrayContaining([manager.id, seller.id]));
  });

  it('dinheiro recebido (parcial e quitação) avisa gestores e vendedora; o evento leva o id da notificação', async () => {
    const id = await sale();
    await asUser(db, fin.id, (tx) => receiveOrder(tx, org, { orderId: id, amountCents: '50,00', method: 'pix' }));
    let rows = await notifs(id, 'order.received');
    expect(rows.map((r) => r.user_id).sort()).toEqual([owner.id, manager.id, seller.id].sort());
    expect(rows[0]!.title).toMatch(/Dinheiro recebido · R\$ 50,00 · pedido #\d+/);
    expect(rows[0]!.body).toContain('falta receber R$ 150,00');
    await asUser(db, fin.id, (tx) => receiveOrder(tx, org, { orderId: id, amountCents: '150,00', method: 'pix' }));
    rows = await notifs(id, 'order.received');
    expect(rows.filter((r) => /quitado/.test(r.body)).length).toBe(3);

    const ev = await asService(db, (tx) => tx.query(`select payload from public.outbox_events where organization_id = $1 and event_type = 'notification.created' order by occurred_at desc limit 1`, [org]));
    expect(ev.rows[0]!.payload.notification_id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('aparelho inscrito: cada um vê só os seus; serviço lista destinos; aparelho que saiu é apagado', async () => {
    const s1 = sub(1);
    await asUser(db, seller.id, (tx) => savePushSubscription(tx, s1));
    await asUser(db, seller.id, (tx) => savePushSubscription(tx, s1));            // repetir não duplica
    await expect(asUser(db, seller.id, (tx) => savePushSubscription(tx, { ...sub(2), endpoint: 'http://inseguro.test/x' }))).rejects.toThrow();
    expect(await asUser(db, seller.id, (tx) => myPushDevices(tx))).toHaveLength(1);
    expect(await asUser(db, owner.id, (tx) => myPushDevices(tx))).toHaveLength(0);
    await expect(asUser(db, owner.id, (tx) => tx.query('insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ($1,$2,$3,$4)', [owner.id, 'https://x.test/1', 'B'.repeat(87), 'a'.repeat(22)]))).rejects.toThrow();
    await expect(asUser(db, seller.id, (tx) => tx.query('select * from public.push_targets($1)', ['00000000-0000-0000-0000-000000000000']))).rejects.toThrow();

    await asUser(db, seller.id, (tx) => sendTestNotification(tx, org));
    const n = (await asService(db, (tx) => tx.query(`select id from public.notifications where user_id = $1 and kind = 'push.test'`, [seller.id]))).rows[0]!.id as string;
    const targets = await asService(db, (tx) => pushTargets(tx, n));
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({ endpoint: s1.endpoint, title: 'Notificações ativadas ✓', link: '/notificacoes' });

    await asService(db, (tx) => pushResult(tx, s1.endpoint, false, true));
    expect(await asUser(db, seller.id, (tx) => myPushDevices(tx))).toHaveLength(0);
  });

  it('chaves VAPID: gravadas uma vez só, invisíveis para usuários', async () => {
    const a = await asService(db, (tx) => webPushKeysInit(tx, { publicKey: 'PUB-A', privateKey: 'PRIV-A' }));
    const b = await asService(db, (tx) => webPushKeysInit(tx, { publicKey: 'PUB-B', privateKey: 'PRIV-B' }));
    expect(b).toEqual(a);
    expect(await asService(db, (tx) => webPushKeys(tx))).toEqual(a);
    await expect(asUser(db, owner.id, (tx) => webPushKeys(tx))).rejects.toThrow();
  });

  it('WhatsApp da equipe: a própria pessoa ou quem gerencia; DDD vira +55', async () => {
    await asUser(db, seller.id, (tx) => setMemberWhatsapp(tx, org, { whatsapp: '(91) 99999-1111' }));
    expect(await asUser(db, seller.id, (tx) => myWhatsapp(tx, org))).toBe('5591999991111');
    await expect(asUser(db, seller.id, (tx) => setMemberWhatsapp(tx, org, { userId: fin.id, whatsapp: '91999992222' }))).rejects.toThrow();
    await expect(asUser(db, seller.id, (tx) => teamWhatsapp(tx, org))).rejects.toThrow();
    await asUser(db, manager.id, (tx) => setMemberWhatsapp(tx, org, { userId: fin.id, whatsapp: '91999992222' }));
    expect((await asUser(db, owner.id, (tx) => teamWhatsapp(tx, org))).get(fin.id)).toBe('5591999992222');
    await expect(asUser(db, seller.id, (tx) => setMemberWhatsapp(tx, org, { whatsapp: '123' }))).rejects.toThrow();
  });

  it('pedido entregue → WhatsApp da atendente com cliente, pedido, quanto falta e link para a conversa', async () => {
    const phoneId = String(200000000000 + Math.floor(Math.random() * 1e9));
    await asUser(db, owner.id, (tx) => connectWhatsapp(tx, org, { phoneNumberId: phoneId, wabaId: '123456789', display: '+55 91 0000-0000' }));
    await asUser(db, owner.id, (tx) => saveAutomation(tx, org, {
      name: 'Entregue: cobrar', trigger: 'order.logistics', triggerStatus: 'delivered', action: 'whatsapp_seller',
      message: 'Pedido {pedido} entregue', template: 'pedido_entregue_cobrar|pt_BR',
      params: ['pedido', 'nome', 'telefone', 'endereco', 'itens', 'valor', 'a_receber', 'link_whatsapp'],
    }));
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) });
      return new Response(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: `wamid.S${++seq}` }] }), { status: 200 });
    }));
    const deliver = async (id: string) => {
      for (const to of ['posted', 'in_transit', 'delivered']) await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'logistics', to }));
      for (let i = 0; i < 6; i++) { const r = await drainOnce(db, [automationConsumer({ whatsapp: CFG })], 200); if (!r.published && !r.failed) break; }
    };

    const id = await sale();
    await asUser(db, fin.id, (tx) => receiveOrder(tx, org, { orderId: id, amountCents: '20,00', method: 'pix' }));
    await deliver(id);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain(`${phoneId}/messages`);
    const body = calls[0]!.body as { to: string; template: { name: string; components: { parameters: { text: string }[] }[] } };
    expect(body.to).toBe('5591999991111');
    expect(body.template.name).toBe('pedido_entregue_cobrar');
    const p = body.template.components[0]!.parameters.map((x) => x.text);
    expect(p[1]).toBe('Maria Cliente');
    expect(p[2]).toBe('+55 (91) 98888-7777');
    expect(p[3]).toBe('-');                         // pedido sem endereço
    expect(p[4]).toBe('2× Colágeno');
    expect(p[5]).toBe('R$ 200,00');
    expect(p[6]).toBe('R$ 180,00');
    expect(p[7]).toBe('https://wa.me/5591988887777');
    expect(p.every((x) => !/\n/.test(x))).toBe(true);

    // atendente sem WhatsApp cadastrado: não envia e explica
    await asUser(db, seller.id, (tx) => setMemberWhatsapp(tx, org, {}));
    const id2 = await sale();
    await deliver(id2);
    expect(calls).toHaveLength(1);
    const run = (await asUser(db, owner.id, (tx) => listAutomationRuns(tx, org))).find((r) => r.orderId === id2)!;
    expect(run.status).toBe('skipped');
    expect(run.detail).toMatch(/não cadastrou o WhatsApp/);
  });

  it('webhook (Pushcut): só https público; endereço guardado mascarado; destinos e resultado do teste', async () => {
    const url = 'https://api.pushcut.io/AbCdEfGhIjKlMnOpQrSt/notifications/Nutra';
    await expect(asUser(db, manager.id, (tx) => addWebhook(tx, { url: 'http://api.pushcut.io/x/notifications/y' }))).rejects.toThrow(/https/);
    await expect(asUser(db, manager.id, (tx) => addWebhook(tx, { url: 'https://127.0.0.1/hook' }))).rejects.toThrow(/público/);
    await expect(asUser(db, manager.id, (tx) => addWebhook(tx, { url: 'https://api.pushcut.io/segredo' }))).rejects.toThrow(/Webhook URL/);
    const id = await asUser(db, manager.id, (tx) => addWebhook(tx, { url, label: 'iPhone' }));
    const list = await asUser(db, manager.id, (tx) => myWebhooks(tx));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: 'pushcut', label: 'iPhone' });
    expect(list[0]!.urlMasked).not.toContain('AbCdEfGhIjKlMnOpQrSt');
    expect(await asUser(db, owner.id, (tx) => myWebhooks(tx))).toHaveLength(0);
    expect(await asUser(db, owner.id, (tx) => ownWebhookUrl(tx, id))).toBeNull();
    expect(await asUser(db, manager.id, (tx) => ownWebhookUrl(tx, id))).toEqual({ kind: 'pushcut', url });
    await expect(asUser(db, manager.id, (tx) => tx.query('select url from public.notification_webhooks'))).rejects.toThrow();

    const since = new Date(Date.now() - 1000);
    await asUser(db, manager.id, (tx) => sendTestNotification(tx, org));
    const n = (await asService(db, (tx) => tx.query(`select id from public.notifications where user_id = $1 and kind = 'push.test' order by created_at desc limit 1`, [manager.id]))).rows[0]!.id as string;
    const t = await asService(db, (tx) => webhookTargets(tx, n));
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ webhookId: id, webhookKind: 'pushcut', url, title: 'Notificações ativadas ✓' });

    await asService(db, (tx) => webhookResult(tx, id, false, 'O Pushcut não reconheceu o segredo'));
    let d = await asUser(db, manager.id, (tx) => deliverySince(tx, since));
    expect(d).toEqual([{ channel: 'webhook', name: 'iPhone', ok: false, error: 'O Pushcut não reconheceu o segredo' }]);
    await asUser(db, manager.id, (tx) => webhookResult(tx, id, true, null));
    d = await asUser(db, manager.id, (tx) => deliverySince(tx, since));
    expect(d[0]).toMatchObject({ ok: true, error: null });
    await expect(asUser(db, owner.id, (tx) => webhookResult(tx, id, true, null))).rejects.toThrow();
    await asUser(db, manager.id, (tx) => removeWebhook(tx, id));
    expect(await asUser(db, manager.id, (tx) => myWebhooks(tx))).toHaveLength(0);
  });

  it('jornada do pedido: enviado, saiu para entrega e entregue avisam gestores e vendedora com o valor', async () => {
    const id = await sale();
    await asUser(db, fin.id, (tx) => receiveOrder(tx, org, { orderId: id, amountCents: '50,00', method: 'pix' }));
    for (const to of ['posted', 'in_transit', 'out_for_delivery', 'delivered']) await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'logistics', to }));
    const num = (await asService(db, (tx) => tx.query('select number from public.orders where id = $1', [id]))).rows[0]!.number;
    const all = (await asService(db, (tx) => tx.query(`select user_id, kind, title, body from public.notifications where organization_id = $1 and title like '%#' || $2 || '%'`, [org, num]))).rows;
    const of = (k: string) => all.filter((r) => r.kind === k);
    expect(of('order.posted').map((r) => r.user_id).sort()).toEqual([manager.id, seller.id].sort());   // o dono fez a mudança
    expect(of('order.posted')[0]!.title).toBe(`Pedido #${num} enviado · R$ 200,00`);
    expect(of('order.out_for_delivery')[0]!.title).toBe(`Pedido #${num} saiu para entrega · R$ 200,00`);
    expect(of('order.out_for_delivery')[0]!.body).toBe('Maria Cliente · falta receber R$ 150,00');
    expect(of('order.delivered')[0]!.body).toBe('Maria Cliente recebeu o pedido · falta receber R$ 150,00: hora de cobrar');
    expect(of('order.delivered').map((r) => r.user_id)).toContain(manager.id);
    expect(all.some((r) => r.kind === 'order.in_transit')).toBe(false);
  });

  it('problema na entrega e cancelamento avisam a gestão mesmo sem vendedora (pedido vindo da 123log)', async () => {
    const run = async (steps: string[]) => {
      const id = await sale();
      await db.pool.query('update public.orders set seller_user_id = null where id = $1', [id]);
      for (const to of steps) await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: to === 'canceled' ? 'commercial' : 'logistics', to }));
      return id;
    };
    const back = await run(['posted', 'in_transit', 'awaiting_pickup', 'returning', 'returned']);
    expect((await notifs(back, 'order.awaiting_pickup'))).toEqual([expect.objectContaining({ user_id: manager.id, body: 'Maria Cliente precisa buscar o pedido · avise antes que volte' })]);
    expect((await notifs(back, 'order.returning'))[0]!.title).toMatch(/está voltando · R\$ 200,00$/);
    expect(await notifs(back, 'order.returned')).toHaveLength(1);
    const bad = await run(['posted', 'in_transit', 'incident']);
    expect((await notifs(bad, 'order.incident')).map((r) => r.user_id)).toEqual([manager.id]);
    const off = await run(['canceled']);
    expect((await notifs(off, 'order.canceled')).map((r) => r.user_id)).toEqual([manager.id]);
  });

  it('simulação: só a pessoa recebe, texto igual ao real marcado como simulação, sem criar pedido', async () => {
    const before = (await asService(db, (tx) => tx.query('select count(*)::int as c from public.orders where organization_id = $1', [org]))).rows[0]!.c;
    for (const s of SIMULATION_STEPS) await asUser(db, seller.id, (tx) => simulateNotification(tx, org, s.key, 9123, 29700, 'Ana'));
    const rows = (await asService(db, (tx) => tx.query(`select user_id, kind, title, body, link from public.notifications where organization_id = $1 and kind like 'simulation.%' order by created_at`, [org]))).rows;
    expect(rows.map((r) => r.kind)).toEqual(['simulation.confirmed', 'simulation.posted', 'simulation.out_for_delivery', 'simulation.delivered', 'simulation.received']);
    expect(new Set(rows.map((r) => r.user_id))).toEqual(new Set([seller.id]));
    expect(rows[0]!.title).toBe('Simulação · Venda fechada · #9123 · R$ 297,00');
    expect(rows[0]!.body).toBe('Maria Souza (simulação) · vendedora Ana');
    expect(rows[1]!.body).toContain('rastreio SIM9123BR (Correios)');
    expect(rows[3]!.body).toContain('falta receber R$ 297,00: hora de cobrar');
    expect(rows[4]!.title).toBe('Simulação · Dinheiro recebido · R$ 297,00 · pedido #9123');
    expect(rows[4]!.body).toContain('pedido quitado');
    expect(rows.every((r) => r.link === '/notificacoes')).toBe(true);
    expect((await asService(db, (tx) => tx.query('select count(*)::int as c from public.orders where organization_id = $1', [org]))).rows[0]!.c).toBe(before);
    await expect(asUser(db, seller.id, (tx) => tx.query(`select public.notification_simulate($1,'order.canceled',1,100,0,0,'x','y')`, [org]))).rejects.toThrow();
  });
});
