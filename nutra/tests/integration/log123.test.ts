import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { addMember, createDemoOrganization, createOrganization, listTrackingEvents, log123Catalog, log123Map, log123Options, log123Save, log123Send, log123Shipment, log123Status, log123Suspend, quickOrder, saveProduct, transitionOrder } from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';
import { buildOrder, errorText, parseDetail, shipmentTarget, syncLog123, type ServiceRun } from '../../apps/web/lib/log123-core';

const d = hasDb() ? describe : describe.skip;
const KEY = 'chave-123log-teste-abcdef';
type Obj = Record<string, unknown>;

describe('123log: leitura da situação', () => {
  it('"done" sozinho não é entregue; só o evento claro da transportadora entrega', () => {
    expect(shipmentTarget('preparation', null)).toBeNull();
    expect(shipmentTarget('done', null)).toBe('posted');
    expect(shipmentTarget('done', 'Objeto em trânsito - por favor aguarde')).toBe('in_transit');
    expect(shipmentTarget('done', 'Objeto saiu para entrega ao destinatário')).toBe('out_for_delivery');
    expect(shipmentTarget('done', 'Objeto entregue ao destinatário')).toBe('delivered');
    expect(shipmentTarget('done', 'Objeto não entregue - destinatário ausente')).toBe('in_transit');
    expect(shipmentTarget('done', 'Objeto entregue na unidade de tratamento')).toBe('posted');
    expect(shipmentTarget('done', 'Objeto entregue ao remetente')).toBe('returning');
    expect(shipmentTarget('returned', null)).toBe('returned');
    expect(parseDetail({ status: 'validation_error', validation_errors: [{ code: 'invalid-cep', description: 'CEP inválido' }] }).problem).toContain('CEP inválido');
    expect(errorText({ status: 400, body: { customer_zipcode: ['CEP inválido.'] } })).toBe('customer_zipcode: CEP inválido.');
  });
});

d('123log: pedido enviado, acompanhado e cancelado (Postgres real, 123log falsa)', () => {
  let db: Db; let org: string; let prod: string;
  let owner: { id: string; email: string }; let seller: { id: string; email: string };
  const remote = new Map<string, Obj>(); const calls: { method: string; path: string; auth: string | null; body: Obj | null }[] = [];
  let fail: ((method: string, path: string) => Response | 'drop' | null) = () => null;
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  const fake = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url); const method = init.method ?? 'GET'; const path = u.pathname.replace('/api/v1', '');
    const body = init.body ? JSON.parse(String(init.body)) as Obj : null;
    expect(u.origin).toBe('https://app.123log.com.br');
    calls.push({ method, path, auth: new Headers(init.headers).get('authorization'), body });
    const f = fail(method, path);
    if (f instanceof Response) return f;
    if (path === '/ofertas/external') return u.searchParams.get('cursor') ? json({ results: [{ code: 'OF-2', name: 'Oferta 2', price: 50, products: [] }], next: null })
      : json({ results: [{ code: 'OF-1', name: 'Kit 3', price: 100, products: [{ code: 'P', name: 'Frasco', quantity: 3 }] }], next: 'http://interno.exemplo/api/v1/ofertas/external?cursor=abc' });
    if (path === '/produtos/external') return json([{ code: 'P', name: 'Frasco', stock_quantity: 42 }]);
    if (path === '/pedidos/external' && method === 'POST') {
      const n = String(body!.order_number);
      if (remote.has(n)) return json({ detail: 'duplicado' }, 409);
      remote.set(n, { order_number: n, origin: body!.origin, customer_name: body!.customer_name, total_amount: Number(body!.total_value), status: 'pending', validation_errors: [] });
      if (f === 'drop') throw new Error('sem resposta');
      return json({ order_number: n, status: 'pending' }, 201);
    }
    const n = decodeURIComponent(path.split('/')[3] ?? ''); const r = remote.get(n);
    if (!r) return json({ detail: 'Pedido não encontrado.' }, 404);
    if (path.endsWith('/suspender')) { if (r.status === 'done') return json({ detail: 'Pedido já coletado.' }, 409); r.status = 'suspended'; return json({ order_number: n, status: 'suspended' }); }
    return json(r);
  }) as unknown as typeof fetch;

  const run: ServiceRun = (fn) => asService(db, fn);
  const tick = async () => { await db.pool.query('update public.log123_shipments set next_at = now() where organization_id = $1', [org]); return syncLog123(run, fake, { org }); };
  const ship = (id: string) => asUser(db, owner.id, (tx) => log123Shipment(tx, org, id));
  const logi = async (id: string) => (await db.pool.query('select logistics_status, tracking_code, carrier from public.orders where id = $1', [id])).rows[0];
  let phone = 0;
  const newOrder = (over: Obj = {}) => asUser(db, seller.id, (tx) => quickOrder(tx, org, { name: 'Cliente 123', phone: `9199111${String(++phone).padStart(4, '0')}`, zip: '13010000', street: 'Rua Treze de Maio', number: '1',
    district: 'Centro', city: 'Campinas', state: 'SP', items: [{ productId: prod, quantity: 2 }], discountCents: '10,00', shippingCents: '0', ...over }));

  beforeAll(async () => {
    db = testDb(); owner = await createUser(db, 'l1-dono'); seller = await createUser(db, 'l1-vend');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: '123log teste', slug: uniqueSlug('l1') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    prod = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'L1', name: 'Produto L1', priceCents: '100,00', costCents: '30,00', active: 'on' }));
  });
  afterAll(() => db.end());

  it('chave no Vault; só quem administra conecta; "conectado" só depois de resposta real', async () => {
    await expect(asUser(db, seller.id, (tx) => log123Save(tx, org, KEY))).rejects.toThrow();
    const demo = await asUser(db, owner.id, (tx) => createDemoOrganization(tx));
    await expect(asUser(db, owner.id, (tx) => log123Save(tx, demo, KEY))).rejects.toThrow(/demonstração/);
    await asUser(db, owner.id, (tx) => log123Save(tx, org, `Api-Key ${KEY}`));
    await expect(asUser(db, owner.id, (tx) => tx.query('select * from public.log123_targets()'))).rejects.toThrow();
    const conn = async () => (await db.pool.query("select status from public.integration_connections where organization_id = $1 and provider = '123log'", [org])).rows[0].status;
    expect(await conn()).toBe('awaiting_credentials');
    fail = () => json({ detail: 'sem permissão' }, 403);
    await syncLog123(run, fake, { org });
    expect(await conn()).toBe('error');
    expect((await asUser(db, owner.id, (tx) => log123Status(tx, org))).lastError).toContain('recusou a chave');
    fail = () => null;
    await syncLog123(run, fake, { org });
    expect(await conn()).toBe('connected');
    expect(calls.at(-1)!.auth).toBe(`Api-Key ${KEY}`);
    const cat = await asUser(db, owner.id, (tx) => log123Catalog(tx, org));
    expect(cat.offers.map((x) => x.code)).toEqual(['OF-1', 'OF-2']);
    expect(cat.stock).toEqual([{ code: 'P', name: 'Frasco', quantity: 42 }]);
    expect(cat.items).toEqual([expect.objectContaining({ id: prod, offerCode: null })]);
  });

  it('produto sem oferta não vai; ligado, vai uma vez só com os dados certos; vendedora não envia pelo botão', async () => {
    const id = await newOrder();
    expect(await ship(id)).toBeNull();
    await expect(asUser(db, owner.id, (tx) => log123Send(tx, org, id))).rejects.toThrow(/ligue o produto/);
    await expect(asUser(db, owner.id, (tx) => log123Map(tx, org, 'product', prod, 'NAO-EXISTE'))).rejects.toThrow(/não existe/);
    await asUser(db, owner.id, (tx) => log123Map(tx, org, 'product', prod, 'OF-1'));
    await expect(asUser(db, seller.id, (tx) => log123Send(tx, org, id))).rejects.toThrow();
    await asUser(db, owner.id, (tx) => log123Send(tx, org, id));
    await expect(asUser(db, owner.id, (tx) => log123Send(tx, org, id))).rejects.toThrow(/já foi enviado/);
    // a resposta do primeiro envio se perde: a segunda tentativa recebe 409, confere e não duplica
    let drop = true; fail = (m, p) => (drop && m === 'POST' && p === '/pedidos/external' ? (drop = false, 'drop') : null);
    await tick();
    expect(await ship(id)).toMatchObject({ status: 'sending' });
    await tick(); fail = () => null;
    expect(await ship(id)).toMatchObject({ status: 'sent', message: null });
    const post = calls.filter((c) => c.method === 'POST' && c.path === '/pedidos/external');
    expect(post).toHaveLength(2); expect(remote.size).toBe(1);
    expect(post[0]!.body).toMatchObject({ origin: 'Nutra', is_after_pay: false, customer_name: 'Cliente 123', customer_type: 'F', customer_phone: '91991110001', customer_zipcode: '13010000',
      customer_state: 'SP', total_value: '190.00', products: [{ code: 'OF-1', price: '100.00', quantity: '2', total_amount: '200.00' }] });

    // rastreio e entrega voltam sozinhos, sem repetir evento
    const r = remote.get((await ship(id))!.number)!;
    Object.assign(r, { status: 'done', delivery: { carrier: 'Correios', service: 'PAC', tracking_code: 'aa123456789br', last_event: { code: 'X', description: 'Objeto em trânsito', date: '2026-12-01 10:00:00', city: 'São Paulo', state: 'SP' } } });
    await tick(); await tick();
    expect(await logi(id)).toEqual({ logistics_status: 'in_transit', tracking_code: 'AA123456789BR', carrier: 'Correios' });
    const ev = await asUser(db, owner.id, (tx) => listTrackingEvents(tx, org, id));
    expect(ev).toEqual([expect.objectContaining({ source: '123log', description: 'Objeto em trânsito', location: 'São Paulo/SP' })]);
    (r.delivery as Obj).last_event = { code: 'Y', description: 'Objeto entregue ao destinatário', date: '2026-12-03 10:00:00' };
    await tick();
    expect((await logi(id)).logistics_status).toBe('delivered');
    const n = calls.length; await tick();
    expect(calls.length).toBe(n); // entregue: não consulta mais
  });

  it('automático: confirmou, foi; faltou ligação, avisa sem travar o pedido; cancelou no Nutra, suspende lá', async () => {
    await asUser(db, owner.id, (tx) => log123Options(tx, org, { afterPay: true, autoSend: true }));
    const id = await newOrder();
    expect(await ship(id)).toMatchObject({ status: 'queued' });
    await tick();
    expect(calls.filter((c) => c.method === 'POST').at(-1)!.body).toMatchObject({ is_after_pay: true });
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'commercial', to: 'canceled' }));
    expect(await ship(id)).toMatchObject({ status: 'suspending' });
    await tick();
    expect(await ship(id)).toMatchObject({ status: 'suspended' });
    expect(calls.at(-1)!.body).toEqual({ suspended_reason: 'Pedido cancelado no Nutra' });

    const solto = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'L2', name: 'Sem oferta', priceCents: '10,00', costCents: '1,00', active: 'on' }));
    const b = await newOrder({ items: [{ productId: solto, quantity: 1 }], discountCents: '0' });
    expect(await ship(b)).toMatchObject({ status: 'error', message: expect.stringContaining('Sem oferta') });
    const warn = await db.pool.query("select count(*)::int n from public.notifications where organization_id = $1 and user_id = $2 and kind = 'logistics.log123'", [org, seller.id]);
    expect(warn.rows[0].n).toBe(1);
  });

  it('cancelado antes de sair não chega à 123log; recusa 400 vira erro; já coletado não cancela', async () => {
    const a = await newOrder();
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: a, axis: 'commercial', to: 'canceled' }));
    expect(await ship(a)).toMatchObject({ status: 'canceled' });
    const size = remote.size; await tick(); expect(remote.size).toBe(size);

    const b = await newOrder();
    fail = (m, p) => (m === 'POST' && p === '/pedidos/external' ? json({ customer_zipcode: ['CEP inválido.'] }, 400) : null);
    await tick(); fail = () => null;
    expect(await ship(b)).toMatchObject({ status: 'error', message: 'customer_zipcode: CEP inválido.' });
    await asUser(db, owner.id, (tx) => log123Send(tx, org, b)); await tick();
    expect(await ship(b)).toMatchObject({ status: 'sent' });
    remote.get((await ship(b))!.number)!.status = 'done';
    await asUser(db, owner.id, (tx) => log123Suspend(tx, org, b, 'Cliente desistiu'));
    await syncLog123(run, fake, { org, max: 1 });
    expect(await ship(b)).toMatchObject({ status: 'sent', message: expect.stringContaining('já coletado') });
  });

  it('pedido da AfterPay nunca é enviado; nota emitida depois é informada', async () => {
    const id = await newOrder();
    await tick();
    await db.pool.query("insert into public.invoices (organization_id, order_id, number, access_key, issued_on, amount_cents, created_by) values ($1,$2,77,$3,current_date,19000,$4)", [org, id, '1'.repeat(44), owner.id]);
    await tick();
    expect(calls.find((c) => c.path.endsWith('/nota-fiscal'))!.body).toEqual({ fiscal_document_key: '1'.repeat(44), fiscal_document_type: 'nfe' });
    expect(await ship(id)).toMatchObject({ nfe: true });
    await asUser(db, owner.id, (tx) => log123Options(tx, org, { afterPay: false, autoSend: false }));
    const ap = await newOrder();
    await db.pool.query("update public.orders set external_source = 'afterpay', external_code = 'ORD-L1TESTE' where id = $1", [ap]);
    await expect(asUser(db, owner.id, (tx) => log123Send(tx, org, ap))).rejects.toThrow(/AfterPay/);
  });

  it('corpo do pedido: telefone sem 55, nota junto quando já existe', () => {
    const b = buildOrder({ id: 'x', kind: 'send', number: 'NUTRA-1', attempts: 1, nfe: '2'.repeat(44), total_cents: 1905, address: { street: 'R', number: '1', district: 'B', city: 'C', state: 'pa', zip: '66010-000' },
      customer: { name: 'N', phone: '+5591988887766', email: null, cpf: null }, items: [] });
    expect(b).toMatchObject({ customer_phone: '91988887766', total_value: '19.05', fiscal_document_key: '2'.repeat(44), customer_state: 'PA' });
    expect(b).not.toHaveProperty('customer_doc');
  });
});
