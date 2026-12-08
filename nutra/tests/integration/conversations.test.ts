import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addConversationNote, addMember, assignConversation, claimConversation, configureConversations, conversationSettings, conversationSummary,
  createCustomer, createCustomerFromConversation, createDemoOrganization, createOrder, createOrganization, getConversation, ingestInbound,
  ingestStatus, listConversations, listNotifications, saveProduct, setConversationAgent, setConversationStatus, transitionOrder,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
let seq = 0;
const wamid = () => `wamid.TEST${Date.now()}${++seq}`;

d('Fase 3 · Atendimentos (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let sup: { id: string; email: string }; let s1: { id: string; email: string }; let s2: { id: string; email: string };
  let fin: { id: string; email: string }; let org: string;

  const inbound = (waId: string, body = 'Oi', externalId = wamid(), name: string | null = 'Contato Teste') =>
    asService(db, (tx) => ingestInbound(tx, org, { waId, name, externalId, kind: 'text', body, at: null }));
  const convOf = async (waId: string) =>
    (await asService(db, (tx) => tx.query('select * from public.conversations where organization_id = $1 and contact_wa_id = $2', [org, waId]))).rows[0]!;

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'at-dono'); sup = await createUser(db, 'at-sup'); s1 = await createUser(db, 'at-v1'); s2 = await createUser(db, 'at-v2');
    await allowOrgCreation(db, owner.id);
    fin = await createUser(db, 'at-fin');
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Atendimento', slug: uniqueSlug('at') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: sup.email, role: 'supervisor' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: s1.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: s2.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: fin.email, role: 'finance' }));
  });
  afterAll(() => db.end());

  it('entrada é idempotente pelo id da mensagem e vincula cliente pelo telefone', async () => {
    const cust = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Maria Teste', phone: '5591988887777', tags: '' }));
    const id = wamid();
    const first = await inbound('5591988887777', 'Quero comprar', id);
    const again = await inbound('5591988887777', 'Quero comprar', id);
    expect(first).toBeGreaterThan(0);
    expect(again).toBeNull();
    const c = await convOf('5591988887777');
    expect(c.customer_id).toBe(cust);
    expect(c.unread_count).toBe(1);
    expect(c.assignee_user_id).toBeNull();   // modo manual: vai para a fila
    expect(c.last_preview).toBe('Quero comprar');
  });

  it('serviço é o único que registra mensagens recebidas', async () => {
    await expect(asUser(db, owner.id, (tx) => tx.query(`select public.conversation_ingest($1,'5591900000000','x','wamid.x','text','oi')`, [org]))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => tx.query(`insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body) select $1, id, 'in', 'text', 'x' from public.conversations limit 1`, [org]))).rejects.toThrow();
  });

  it('fila: vendedor vê a fila e as suas; não vê as dos colegas', async () => {
    await inbound('5591911110001');
    const c = await convOf('5591911110001');
    await asUser(db, s1.id, (tx) => claimConversation(tx, org, c.id));
    await expect(asUser(db, s2.id, (tx) => claimConversation(tx, org, c.id))).rejects.toThrow(/não encontrado|outra pessoa/);
    const s2list = await asUser(db, s2.id, (tx) => listConversations(tx, org, { box: 'all' }));
    expect(s2list.rows.some((r) => r.id === c.id)).toBe(false);
    const s1list = await asUser(db, s1.id, (tx) => listConversations(tx, org, { box: 'mine' }));
    expect(s1list.rows.some((r) => r.id === c.id)).toBe(true);
    const supAll = await asUser(db, sup.id, (tx) => listConversations(tx, org, { box: 'all' }));
    expect(supAll.rows.some((r) => r.id === c.id)).toBe(true);
    // financeiro não tem acesso a atendimentos
    await expect(asUser(db, fin.id, (tx) => listConversations(tx, org, {}))).rejects.toThrow();
  });

  it('transferência pela supervisão notifica, registra no histórico e vendedor não transfere', async () => {
    await inbound('5591911110002');
    const c = await convOf('5591911110002');
    await expect(asUser(db, s1.id, (tx) => assignConversation(tx, org, { conversationId: c.id, userId: s1.id }))).rejects.toThrow();
    await asUser(db, sup.id, (tx) => assignConversation(tx, org, { conversationId: c.id, userId: s2.id, note: 'Cliente da região dela' }));
    await expect(asUser(db, sup.id, (tx) => assignConversation(tx, org, { conversationId: c.id, userId: fin.id }))).rejects.toThrow(/não atende/);
    const det = await asUser(db, sup.id, (tx) => getConversation(tx, org, c.id));
    expect(det.messages.at(-1)!.body).toMatch(/Atribuído a .* por .*: Cliente da região dela/);
    const notes = await asUser(db, s2.id, (tx) => listNotifications(tx, org));
    expect(notes.some((n) => n.link === `/atendimentos/${c.id}`)).toBe(true);
  });

  it('rodízio e menor carga distribuem entre atendentes ativos; concorrência não duplica o mesmo próximo', async () => {
    await asUser(db, sup.id, (tx) => configureConversations(tx, org, { mode: 'round_robin', keepPrevious: 'on' }));
    await asUser(db, sup.id, (tx) => setConversationAgent(tx, org, { userId: s1.id, active: 'on', maxOpen: 100 }));
    await asUser(db, sup.id, (tx) => setConversationAgent(tx, org, { userId: s2.id, active: 'on', maxOpen: 100 }));
    await expect(asUser(db, sup.id, (tx) => setConversationAgent(tx, org, { userId: fin.id, active: 'on' }))).rejects.toThrow(/não atende/);
    const phones = Array.from({ length: 6 }, (_, i) => `55919222200${i}`);
    await Promise.all(phones.map((p) => inbound(p)));
    const assigned = await Promise.all(phones.map(async (p) => (await convOf(p)).assignee_user_id as string));
    const count = (u: string) => assigned.filter((a) => a === u).length;
    expect(count(s1.id)).toBe(3);
    expect(count(s2.id)).toBe(3);

    await asUser(db, sup.id, (tx) => configureConversations(tx, org, { mode: 'least_load', keepPrevious: 'on' }));
    await asUser(db, sup.id, (tx) => setConversationAgent(tx, org, { userId: s1.id, active: 'on', maxOpen: 1 }));   // s1 lotado
    await inbound('5591933330001');
    expect((await convOf('5591933330001')).assignee_user_id).toBe(s2.id);
    const settings = await asUser(db, sup.id, (tx) => conversationSettings(tx, org));
    expect(settings.mode).toBe('least_load');
  });

  it('encerrar, reabrir com nova mensagem e manter o atendente anterior', async () => {
    const c = await convOf('5591933330001');
    await expect(asUser(db, s1.id, (tx) => setConversationStatus(tx, org, { conversationId: c.id, status: 'closed' }))).rejects.toThrow();
    await asUser(db, s2.id, (tx) => setConversationStatus(tx, org, { conversationId: c.id, status: 'closed' }));
    expect((await convOf('5591933330001')).status).toBe('closed');
    await inbound('5591933330001', 'Voltei!');
    const again = await convOf('5591933330001');
    expect(again.status).toBe('open');
    expect(again.assignee_user_id).toBe(s2.id);
    await asUser(db, s2.id, (tx) => addConversationNote(tx, org, { conversationId: c.id, body: 'Retornar à tarde' }));
    const sum = await asUser(db, s2.id, (tx) => conversationSummary(tx, org));
    expect(sum.mine).toBeGreaterThan(0);
  });

  it('cadastra o contato como cliente e cria pedido dentro do atendimento; entrega avisa com o link da conversa', async () => {
    await asUser(db, sup.id, (tx) => configureConversations(tx, org, { mode: 'manual', keepPrevious: 'on' }));
    await inbound('5591944440001', 'Quero o kit', wamid(), 'Joana Teste');
    const c = await convOf('5591944440001');
    await asUser(db, s1.id, (tx) => claimConversation(tx, org, c.id));
    const cust = await asUser(db, s1.id, (tx) => createCustomerFromConversation(tx, org, c.id, { name: 'Joana Teste', phone: '5591944440001', tags: '' }));
    const product = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'AT-1', name: 'Produto', priceCents: '30,00', costCents: '10,00', active: 'on' }));
    const other = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Outro Cliente', tags: '' }));
    await expect(asUser(db, s1.id, (tx) => createOrder(tx, org, { customerId: other, items: [{ productId: product, quantity: 1 }], conversationId: c.id })))
      .rejects.toThrow(/diferente/);
    const orderId = await asUser(db, s1.id, (tx) => createOrder(tx, org, { customerId: cust, items: [{ productId: product, quantity: 1 }], conversationId: c.id }));
    const { rows } = await asService(db, (tx) => tx.query('select conversation_id from public.orders where id = $1', [orderId]));
    expect(rows[0]!.conversation_id).toBe(c.id);
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId, axis: 'commercial', to: 'confirmed' }));
    for (const to of ['posted', 'in_transit', 'delivered']) await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId, axis: 'logistics', to }));
    const notes = await asUser(db, s1.id, (tx) => listNotifications(tx, org));
    expect(notes.some((n) => n.link === `/atendimentos/${c.id}?order=${orderId}`)).toBe(true);
  });

  it('status das mensagens enviadas só avança (sent → delivered → read)', async () => {
    const c = await convOf('5591944440001');
    const ext = wamid();
    await asService(db, (tx) => tx.query(`insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status)
      values ($1,$2,'out','text','Olá',$3,'sent')`, [org, c.id, ext]));
    await asService(db, (tx) => ingestStatus(tx, org, { externalId: ext, status: 'read', error: null }));
    await asService(db, (tx) => ingestStatus(tx, org, { externalId: ext, status: 'delivered', error: null }));
    const { rows } = await asService(db, (tx) => tx.query('select status from public.conversation_messages where external_id = $1', [ext]));
    expect(rows[0]!.status).toBe('read');
  });

  it('demonstração ganha atendimentos fictícios com pedidos ligados', async () => {
    const u = await createUser(db, 'at-demo');
    const demo = await asUser(db, u.id, (tx) => createDemoOrganization(tx));
    const all = await asUser(db, u.id, (tx) => listConversations(tx, demo, { box: 'all', limit: 200 }));
    expect(all.total).toBeGreaterThan(20);
    const queue = await asUser(db, u.id, (tx) => listConversations(tx, demo, { box: 'queue' }));
    expect(queue.total).toBeGreaterThan(0);
    const { rows } = await asService(db, (tx) => tx.query('select count(*)::int as n from public.orders where organization_id = $1 and conversation_id is not null', [demo]));
    expect(rows[0]!.n).toBeGreaterThan(0);
  });
});
