import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addMember, aiMarkTested, cancelInvoice, claimConversation, connectWhatsapp, createCustomer, createDemoOrganization, createOrder, createOrganization,
  ingestInbound, listAutomationRuns, listInvoices, listTasks, ordersWithoutInvoice, registerInvoice, saveAutomation, saveProduct, sendBegin, sendFinish,
  setAutomationEnabled, transitionOrder, whatsappConnection,
} from '@nutra/domain';
import { drainOnce } from '@nutra/events/outbox';
import { automationConsumer, render, variables } from '@nutra/automation-engine';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
let seq = 0;
const num = () => String(100000000000 + Math.floor(Math.random() * 1e9) + ++seq);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());
const CFG = { token: 'test-token-xyz', version: 'v27.0', appId: null, appSecret: null };

d('WhatsApp, automações, notas fiscais, Paylog e IA (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let seller: { id: string; email: string }; let fin: { id: string; email: string };
  let org: string; let productId: string; let phoneId: string;

  const newOrder = async (phone: string | null, sellerId?: string) => {
    const customerId = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Ana Cliente Teste', ...(phone ? { phone } : {}), tags: '' }));
    const id = await asUser(db, owner.id, (tx) => createOrder(tx, org, { customerId, items: [{ productId, quantity: 1 }], discountCents: '0', shippingCents: '0', ...(sellerId ? { sellerId } : {}) }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'commercial', to: 'confirmed' }));
    return id;
  };
  const drain = async () => { for (let i = 0; i < 5; i++) { const r = await drainOnce(db, [automationConsumer({ whatsapp: CFG })], 200); if (!r.published && !r.failed) break; } };
  const okFetch = () => vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: `wamid.OUT${++seq}` }] }), { status: 200 }));

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'wa-dono'); seller = await createUser(db, 'wa-vend'); fin = await createUser(db, 'wa-fin');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'WhatsApp', slug: uniqueSlug('wa') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: fin.email, role: 'finance' }));
    productId = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: `WA-${seq}`, name: 'Produto', priceCents: '99,90', costCents: '1', active: 'on' }));
    phoneId = num();
  });
  afterAll(() => db.end());
  afterEach(() => { vi.unstubAllGlobals(); });

  it('ligar o número: só quem administra integrações; número único entre organizações; demo bloqueada', async () => {
    await expect(asUser(db, seller.id, (tx) => connectWhatsapp(tx, org, { phoneNumberId: phoneId, wabaId: '123456789', display: '+55 91 0000-0000' }))).rejects.toThrow();
    await asUser(db, owner.id, (tx) => connectWhatsapp(tx, org, { phoneNumberId: phoneId, wabaId: '123456789', display: '+55 91 0000-0000' }));
    const c = await asUser(db, owner.id, (tx) => whatsappConnection(tx, org));
    expect(c).toMatchObject({ status: 'connected', phoneNumberId: phoneId, wabaId: '123456789' });
    const other = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Outra', slug: uniqueSlug('wa2') }));
    await expect(asUser(db, owner.id, (tx) => connectWhatsapp(tx, other, { phoneNumberId: phoneId, wabaId: '123456789' }))).rejects.toThrow(/outra organização/);
    const demo = await asUser(db, owner.id, (tx) => createDemoOrganization(tx));
    await expect(asUser(db, owner.id, (tx) => connectWhatsapp(tx, demo, { phoneNumberId: num(), wabaId: '123456789' }))).rejects.toThrow(/demonstração/);
  });

  it('responder: precisa assumir; janela de 24 h vem do banco; resultado do envio só pelo autor', async () => {
    const wa = '5591977770001';
    await asService(db, (tx) => ingestInbound(tx, org, { waId: wa, name: 'Cliente', externalId: `wamid.IN${num()}`, kind: 'text', body: 'Oi', at: null }));
    const conv = (await asService(db, (tx) => tx.query('select id from public.conversations where organization_id = $1 and contact_wa_id = $2', [org, wa]))).rows[0]!.id as string;
    await expect(asUser(db, seller.id, (tx) => sendBegin(tx, org, { conversationId: conv, body: 'Olá' }))).rejects.toThrow(/assuma/);
    await asUser(db, seller.id, (tx) => claimConversation(tx, org, conv));
    const t = await asUser(db, seller.id, (tx) => sendBegin(tx, org, { conversationId: conv, body: 'Olá!' }));
    expect(t).toMatchObject({ waId: wa, phoneNumberId: phoneId, windowOpen: true });
    await expect(asUser(db, owner.id, (tx) => sendFinish(tx, org, t.messageId, 'wamid.X', null))).rejects.toThrow();
    await asUser(db, seller.id, (tx) => sendFinish(tx, org, t.messageId, 'wamid.OK1', null));
    const m = (await asService(db, (tx) => tx.query('select status, external_id, direction from public.conversation_messages where id = $1', [t.messageId]))).rows[0]!;
    expect(m).toMatchObject({ status: 'sent', external_id: 'wamid.OK1', direction: 'out' });
    await expect(asUser(db, fin.id, (tx) => sendBegin(tx, org, { conversationId: conv, body: 'x' }))).rejects.toThrow();
  });

  it('variáveis da mensagem', () => {
    const v = variables({ customer_name: 'Ana Maria', number: 42, total_cents: 9990, tracking_code: 'AB123BR', carrier: 'Correios', seller_name: 'Vendedor' });
    expect(render('Oi {primeiro_nome}, pedido {pedido} ({valor}) — {rastreio}/{transportadora} {desconhecida}', v))
      .toBe('Oi Ana, pedido #42 (R$ 99,90) — AB123BR/Correios {desconhecida}');
  });

  it('automação de mensagem: fora da janela sem modelo não envia; com modelo envia uma vez só', async () => {
    const f = okFetch(); vi.stubGlobal('fetch', f);
    const auto = await asUser(db, owner.id, (tx) => saveAutomation(tx, org, { name: 'Postado', trigger: 'order.logistics', triggerStatus: 'posted', action: 'whatsapp', message: 'Oi {primeiro_nome}, pedido {pedido} postado', params: [] }));
    await expect(asUser(db, seller.id, (tx) => saveAutomation(tx, org, { name: 'Sem permissão', trigger: 'order.confirmed', action: 'notify', message: 'oi' }))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => saveAutomation(tx, org, { name: 'Status errado', trigger: 'order.logistics', triggerStatus: 'received', action: 'notify', message: 'oi' }))).rejects.toThrow(/entrega/);

    const o1 = await newOrder('91977770002');
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: o1, axis: 'logistics', to: 'posted' }));
    await drain();
    let runs = await asUser(db, owner.id, (tx) => listAutomationRuns(tx, org));
    expect(runs.find((r) => r.orderId === o1)).toMatchObject({ status: 'skipped' });
    expect(f).not.toHaveBeenCalled();

    // Com modelo aprovado: envia o modelo com as variáveis
    await asUser(db, owner.id, (tx) => saveAutomation(tx, org, { automationId: auto, name: 'Postado', trigger: 'order.logistics', triggerStatus: 'posted', action: 'whatsapp',
      message: 'Oi {primeiro_nome}', template: 'pedido_postado|pt_BR', params: ['primeiro_nome', 'pedido'] }));
    const o2 = await newOrder('91977770003');
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: o2, axis: 'logistics', to: 'posted' }));
    await drain(); await drain();
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0]!;
    expect(String(url)).toBe(`https://graph.facebook.com/v27.0/${phoneId}/messages`);
    const body = JSON.parse(String(init!.body));
    expect(body).toMatchObject({ to: '5591977770003', type: 'template', template: { name: 'pedido_postado', language: { code: 'pt_BR' } } });
    expect(body.template.components[0].parameters.map((p: { text: string }) => p.text)).toEqual(['Ana', expect.stringMatching(/^#\d+$/)]);
    runs = await asUser(db, owner.id, (tx) => listAutomationRuns(tx, org));
    expect(runs.filter((r) => r.orderId === o2).map((r) => r.status)).toEqual(['done']);
    const sent = (await asService(db, (tx) => tx.query(`select m.kind, m.status from public.conversation_messages m join public.conversations c on c.id = m.conversation_id
      where c.organization_id = $1 and c.contact_wa_id = '5591977770003' and m.direction = 'out'`, [org]))).rows;
    expect(sent).toEqual([{ kind: 'template', status: 'sent' }]);
    await asUser(db, owner.id, (tx) => setAutomationEnabled(tx, org, { automationId: auto, enabled: 'false' }));
  });

  it('automação de tarefa cria tarefa para o vendedor; automação nova não age sobre evento antigo', async () => {
    const o = await newOrder(null, seller.id);
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: o, axis: 'logistics', to: 'posted' }));
    await new Promise((r) => setTimeout(r, 20));
    await asUser(db, owner.id, (tx) => saveAutomation(tx, org, { name: 'Ligar na entrega', trigger: 'order.logistics', triggerStatus: 'delivered', action: 'task', message: 'Ligar para {nome} (pedido {pedido})', dueHours: '24' }));
    await asUser(db, owner.id, (tx) => saveAutomation(tx, org, { name: 'Postado antigo', trigger: 'order.logistics', triggerStatus: 'posted', action: 'notify', message: 'não deve rodar' }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: o, axis: 'logistics', to: 'in_transit' }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: o, axis: 'logistics', to: 'delivered' }));
    await drain();
    const tasks = await asUser(db, seller.id, (tx) => listTasks(tx, org, { scope: 'mine' }));
    expect(tasks.some((t) => t.orderId === o && /^Ligar para Ana Cliente Teste \(pedido #\d+\)$/.test(t.title) && t.dueAt)).toBe(true);
    const runs = await asUser(db, owner.id, (tx) => listAutomationRuns(tx, org));
    expect(runs.some((r) => r.orderId === o && r.automationName === 'Postado antigo')).toBe(false);
  });

  it('notas fiscais: financeiro registra, impede duplicada, cancela com motivo; vendedor não vê', async () => {
    const o = await newOrder(null); const o2 = await newOrder(null);
    expect((await asUser(db, fin.id, (tx) => ordersWithoutInvoice(tx, org))).some((x) => x.id === o)).toBe(true);
    const id = await asUser(db, owner.id, (tx) => registerInvoice(tx, org, { orderId: o, number: '10', series: '1', accessKey: '1234 5678 9012 3456 7890 1234 5678 9012 3456 7890 1234', issuedOn: today(), pdfUrl: 'https://exemplo.test/nf.pdf' }));
    await expect(asUser(db, owner.id, (tx) => registerInvoice(tx, org, { orderId: o, number: '11', issuedOn: today() }))).rejects.toThrow(/já tem nota/);
    await expect(asUser(db, owner.id, (tx) => registerInvoice(tx, org, { orderId: o2, number: '12', issuedOn: '2999-01-01' }))).rejects.toThrow(/futura/);
    const list = await asUser(db, fin.id, (tx) => listInvoices(tx, org, ''));
    expect(list.find((i) => i.id === id)).toMatchObject({ number: 10, accessKey: '12345678901234567890123456789012345678901234', amountCents: 9990, status: 'issued' });
    await expect(asUser(db, owner.id, (tx) => cancelInvoice(tx, org, { invoiceId: id, reason: 'curto' }))).rejects.toThrow();
    await asUser(db, owner.id, (tx) => cancelInvoice(tx, org, { invoiceId: id, reason: 'Erro no endereço do destinatário' }));
    await asUser(db, owner.id, (tx) => registerInvoice(tx, org, { orderId: o, number: '13', issuedOn: today() }));
    await expect(asUser(db, seller.id, (tx) => listInvoices(tx, org, ''))).rejects.toThrow();
  });

  it('Paylog: teste conecta; evento de envio atualiza rastreio e situação; repetição é ignorada', async () => {
    const o = await newOrder(null);
    const n = (await asService(db, (tx) => tx.query('select number from public.orders where id = $1', [o]))).rows[0]!.number;
    const apply = (key: string, event: string, ref: string, code: string | null) => asService(db, async (tx) =>
      (await tx.query<{ r: string }>('select public.paylog_apply($1,$2,$3,$4,$5,$6,$7,$8) as r', [org, key, event, ref, code, 'Correios', 'Em trânsito', new Date()])).rows[0]!.r);
    expect(await apply(`k-test-${o}`, 'test', '', null)).toBe('teste');
    expect((await asService(db, (tx) => tx.query(`select status from public.integration_connections where organization_id = $1 and provider = 'paylog'`, [org]))).rows[0]!.status).toBe('connected');
    expect(await apply(`k-1-${o}`, 'shipment.in_transit', String(n), 'pl123br')).toBe('situação: in_transit');
    expect(await apply(`k-1-${o}`, 'shipment.in_transit', String(n), 'pl123br')).toBe('repetido');
    const row = (await asService(db, (tx) => tx.query('select logistics_status, tracking_code, carrier from public.orders where id = $1', [o]))).rows[0]!;
    expect(row).toMatchObject({ logistics_status: 'in_transit', tracking_code: 'PL123BR', carrier: 'Correios' });
    expect(await apply(`k-2-${o}`, 'shipment.delivered', 'sem-ref', 'PL123BR')).toBe('situação: delivered');
    expect(await apply(`k-3-${o}`, 'shipment.delivered', '999999999', null)).toBe('pedido não encontrado');
    await expect(asUser(db, owner.id, (tx) => tx.query('select public.paylog_apply($1,$2,$3,$4,$5,$6,$7,$8)', [org, 'k-x-abcdef', 'test', '', null, null, null, null]))).rejects.toThrow();
  });

  it('IA: só quem administra a IA registra o teste', async () => {
    await expect(asUser(db, seller.id, (tx) => aiMarkTested(tx, org, 'claude-opus-5-5'))).rejects.toThrow();
    await asUser(db, owner.id, (tx) => aiMarkTested(tx, org, 'claude-opus-5-5'));
    const r = (await asService(db, (tx) => tx.query(`select status, config->>'model' as m from public.integration_connections where organization_id = $1 and provider = 'ai'`, [org]))).rows[0]!;
    expect(r).toMatchObject({ status: 'connected', m: 'claude-opus-5-5' });
  });
});
