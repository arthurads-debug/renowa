import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { addMember, createDemoOrganization, createOrganization, listNotifications, receiveOrder } from '@nutra/domain';
import { createHmac } from 'node:crypto';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';
import { parseOrderPage, syncAfterpay, validAfterpaySignature, webhookInput, type ServiceRun } from '../../apps/web/lib/afterpay-core';

const d = hasDb() ? describe : describe.skip;

/** Pedido no formato canônico do webhook da AfterPay (docs /docs/webhooks, lidas em 08/12/2026). Dados de teste. */
const order = (code: string, over: Record<string, unknown> = {}) => ({
  code,
  author: { code: 'USR-PROD01', role: 'producer' },
  sub_author: { code: 'USR-ATD001', role: 'attendant' },
  customer: {
    code: 'CLI-T1', name: 'Cliente Teste AfterPay', document: '123.456.789-09', email: 'cliente.afterpay@teste.local', phone: '(91) 98888-7766',
    address: { line: 'Rua das Flores, 120', complement: 'Casa', neighborhood: 'Centro', city: 'Belém', state: 'PA', zip: '66010-000', country: 'BR' },
  },
  items: [{ product: { code: 'PRD-TESTE1', name: 'Produto Teste' }, offer: { code: 'OFR-1', title: 'Kit 3', price_cents: 29700, number_of_items: 3 } }],
  amount_total_cents: 31700,
  ...over,
});

d('AfterPay: pedidos importados e situação acompanhada (Postgres real)', () => {
  let db: Db; let org: string; let demo: string;
  let owner: { id: string; email: string }; let seller: { id: string; email: string };

  const apply = (key: string | null, status: string, o: unknown, extra: Record<string, unknown> = {}, quiet = false, target = () => org) =>
    asService(db, async (tx) => (await tx.query<{ r: string }>('select public.afterpay_apply($1,$2,$3,$4,$5,$6,$7) as r',
      [target(), key, status, JSON.stringify(o), JSON.stringify(extra), new Date(), quiet])).rows[0]!.r);
  const row = async (code: string) => (await db.pool.query(
    'select o.*, (select count(*)::int from public.order_items i where i.order_id = o.id) items from public.orders o where organization_id = $1 and external_code = $2', [org, code])).rows[0];

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'ap-dono'); seller = await createUser(db, 'ap-vend');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'AfterPay teste', slug: uniqueSlug('ap') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    demo = await asUser(db, owner.id, (tx) => createDemoOrganization(tx));
  });
  afterAll(() => db.end());

  it('segredo e token vão para o Vault; a tela vê só se existem; vendedor e demonstração não conectam', async () => {
    await asUser(db, owner.id, (tx) => tx.query('select public.afterpay_save($1,$2,$3)', [org, 'webhook_secret', 'segredo-afterpay-teste-123456']));
    await asUser(db, owner.id, (tx) => tx.query('select public.afterpay_save($1,$2,$3)', [org, 'api_token', 'token-afterpay-teste-abcdef']));
    const st = await asUser(db, owner.id, async (tx) => (await tx.query<{ s: Record<string, unknown> }>('select public.afterpay_status($1) s', [org])).rows[0]!.s);
    expect(st).toMatchObject({ has_secret: true, has_token: true, orders: 0 });
    expect(JSON.stringify(st)).not.toContain('segredo-afterpay');
    await expect(asUser(db, seller.id, (tx) => tx.query('select public.afterpay_save($1,$2,$3)', [org, 'api_token', 'token-do-vendedor-xyz123']))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => tx.query('select public.afterpay_save($1,$2,$3)', [demo, 'api_token', 'token-afterpay-demo-abcdef']))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => tx.query('select public.afterpay_credentials($1)', [org]))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => tx.query('select public.afterpay_apply($1,$2,$3,$4,$5,$6,$7)', [org, 'k-12345678', 'aprovado', '{}', '{}', null, false]))).rejects.toThrow();
    const cred = await asService(db, async (tx) => (await tx.query('select * from public.afterpay_credentials($1)', [org])).rows[0]);
    expect(cred).toEqual({ webhook_secret: 'segredo-afterpay-teste-123456', api_token: 'token-afterpay-teste-abcdef' });
    const targets = await asService(db, async (tx) => (await tx.query('select * from public.afterpay_sync_targets()')).rows);
    expect(targets.find((t) => t.organization_id === org)).toMatchObject({ history: true, page: 1 });
  });

  it('pedido ao vivo não gera eventos de automação (a AfterPay já fala com o cliente)', async () => {
    await apply('idem-live-0001', 'em_transito', order('ORD-LIVE01'));
    const n = await db.pool.query("select count(*)::int n from public.outbox_events where organization_id = $1 and event_type like 'order.%status_changed'", [org]);
    expect(n.rows[0].n).toBe(0);
  });

  it('códigos reais sem hífen (ORDKS75YC, USRAB12) são aceitos', async () => {
    const real = order('ORDKS75YC', { author: { code: 'USRPROD9', role: 'producer' }, sub_author: null });
    expect(await apply('idem-real-0001', 'rota_entrega', real)).toContain('pedido importado');
    expect(await row('ORDKS75YC')).toMatchObject({ logistics_status: 'out_for_delivery', external_seller_code: 'USRPROD9' });
    expect(await apply('idem-real-0002', 'aprovado', order('???'))).toBe('código de pedido inválido');
  });

  it('pedido novo vira pedido do Nutra com cliente, endereço, itens e total; repetido não duplica', async () => {
    expect(await apply('idem-0001-aaaa', 'aprovado', order('ORD-AP0001'), { label: 'Aprovado' })).toBe('pedido importado');
    expect(await apply('idem-0001-aaaa', 'aprovado', order('ORD-AP0001'))).toBe('repetido');
    expect(await apply('idem-0001-bbbb', 'aprovado', order('ORD-AP0001'))).toBe('pedido atualizado');
    const o = await row('ORD-AP0001');
    expect(o).toMatchObject({ commercial_status: 'confirmed', logistics_status: 'awaiting_shipment', financial_status: 'to_receive',
      subtotal_cents: '29700', shipping_cents: '2000', total_cents: '31700', items: 1, external_seller_code: 'USR-ATD001', seller_user_id: null });
    expect(o.shipping_address).toMatchObject({ street: 'Rua das Flores', number: '120', zip: '66010000', city: 'Belém', state: 'PA' });
    const c = (await db.pool.query('select c.*, p.cpf from public.customers c left join public.customer_private p on p.customer_id = c.id where c.id = $1', [o.customer_id])).rows[0];
    expect(c).toMatchObject({ phone: '+5591988887766', email: 'cliente.afterpay@teste.local', cpf: '12345678909' });
    const item = (await db.pool.query('select i.quantity, i.unit_price_cents, p.sku from public.order_items i join public.products p on p.id = i.product_id where i.order_id = $1', [o.id])).rows[0];
    expect(item).toMatchObject({ quantity: 3, unit_price_cents: '9900', sku: 'PRD-TESTE1' });
    // mesmo cliente em outro pedido: reaproveita
    await apply('idem-0002-aaaa', 'cadastrado', order('ORD-AP0002'));
    expect((await row('ORD-AP0002')).customer_id).toBe(o.customer_id);
    expect((await row('ORD-AP0002')).commercial_status).toBe('draft');
  });

  it('situação só avança; pago quita; cancelado e frustrado; rastreio entra', async () => {
    await apply('idem-0003-aaaa', 'em_transito', order('ORD-AP0001'), { tracking_code: 'AA123456789BR', carrier: 'correios', label: 'Em trânsito' });
    await apply('idem-0003-bbbb', 'preparando', order('ORD-AP0001'));
    let o = await row('ORD-AP0001');
    expect(o).toMatchObject({ logistics_status: 'in_transit', tracking_code: 'AA123456789BR', carrier: 'correios', external_status: 'preparando' });
    await apply('idem-0003-cccc', 'concluido', order('ORD-AP0001'), { label: 'Concluído' });
    o = await row('ORD-AP0001');
    expect(o).toMatchObject({ logistics_status: 'delivered', financial_status: 'received', received_cents: '31700' });
    // pago na AfterPay vira recebimento no Financeiro, uma vez só, já conferido
    const pays = async (id: string) => (await db.pool.query('select amount_cents::int a, reconciled_at, note from public.order_payments where order_id = $1', [id])).rows;
    expect(await pays(o.id)).toEqual([expect.objectContaining({ a: 31700, note: 'Pago na AfterPay', reconciled_at: expect.any(Date) })]);
    await apply('idem-0003-dddd', 'concluido', order('ORD-AP0001'), { payment_status: 'paid' });
    expect(await pays(o.id)).toHaveLength(1);
    // recebimento lançado pela equipe num pedido da AfterPay não é contado duas vezes
    await apply('idem-0003-eeee', 'em_transito', order('ORD-AP0003'));
    const o3 = await row('ORD-AP0003');
    await asUser(db, owner.id, (tx) => receiveOrder(tx, org, { orderId: o3.id, amountCents: '317,00', method: 'pix' }));
    expect((await pays(o3.id)).map((p) => p.a)).toEqual([31700]);
    const ev = await db.pool.query("select count(*)::int n from public.tracking_events where order_id = $1 and source = 'paylog'", [o.id]);
    expect(ev.rows[0].n).toBeGreaterThan(0);

    await apply('idem-0004-aaaa', 'cancelado_sem_custo', order('ORD-AP0002'));
    expect((await row('ORD-AP0002')).commercial_status).toBe('canceled');
    await apply('idem-0005-aaaa', 'frustrado', order('ORD-AP0005'));
    expect(await row('ORD-AP0005')).toMatchObject({ logistics_status: 'returned', financial_status: 'frustrated' });
  });

  it('pedido antigo que chega pelo aviso já concluído volta para a data real da venda quando a listagem a traz', async () => {
    await apply('idem-0016-aaaa', 'furtado', order('ORDOLD0001'), { label: 'Pedido Furtado' });
    const before = await row('ORDOLD0001');
    expect(Date.now() - new Date(before.created_at).getTime()).toBeLessThan(60_000); // aviso não traz a data: hora do aviso
    const real = '2026-11-20T15:30:00Z';
    // listagem da API (sem chave), com created_at
    await asService(db, async (tx) => (await import('@nutra/domain')).afterpayApply(tx, org,
      { key: null, status: 'furtado', order: order('ORDOLD0001'), extra: { created_at: real }, at: new Date(), quiet: false }));
    const after = await row('ORDOLD0001');
    expect(new Date(after.created_at).toISOString()).toBe('2026-11-20T15:30:00.000Z');
    expect(new Date(after.confirmed_at).toISOString()).toBe('2026-11-20T15:30:00.000Z');
    // data mais nova que a gravada não muda nada
    await asService(db, async (tx) => (await import('@nutra/domain')).afterpayApply(tx, org,
      { key: null, status: 'furtado', order: order('ORDOLD0001'), extra: { created_at: '2026-12-01T00:00:00Z' }, at: new Date(), quiet: false }));
    expect(new Date((await row('ORDOLD0001')).created_at).toISOString()).toBe('2026-11-20T15:30:00.000Z');
    // só o serviço chama
    await expect(asUser(db, owner.id, (tx) => tx.query('select public.afterpay_set_created($1,$2,$3)', [org, 'ORDOLD0001', real]))).rejects.toThrow();
  });

  it('histórico entra em silêncio: sem notificação, sem baixa de estoque, sem eventos de automação', async () => {
    // automações, Meta e avisos só reagem a *_status_changed e notification.created (o registro de auditoria não dispara nada)
    const acting = "select count(*)::int n from public.outbox_events where organization_id = $1 and (event_type like 'order.%status_changed' or event_type = 'notification.created')";
    const before = await db.pool.query(acting, [org]);
    const notes = (await asUser(db, owner.id, (tx) => listNotifications(tx, org))).length;
    await apply(null, 'entregue', order('ORD-HIST01'), { created_at: '2026-11-02T12:00:00Z' }, true);
    const o = await row('ORD-HIST01');
    expect(o).toMatchObject({ commercial_status: 'confirmed', logistics_status: 'delivered' });
    expect(new Date(o.created_at).toISOString()).toBe('2026-11-02T12:00:00.000Z');
    expect((await asUser(db, owner.id, (tx) => listNotifications(tx, org))).length).toBe(notes);
    const after = await db.pool.query(acting, [org]);
    expect(after.rows[0].n).toBe(before.rows[0].n);
    // a configuração de silêncio não vaza para fora da função
    expect((await asService(db, (tx) => tx.query("select coalesce(current_setting('nutra.quiet', true), '') q"))).rows[0].q).not.toBe('on');
  });

  it('pessoa da AfterPay ligada a um vendedor: pedidos passam a contar para ele; só gestor liga', async () => {
    const people = (await asUser(db, owner.id, (tx) => tx.query('select * from public.afterpay_people where organization_id = $1', [org]))).rows;
    expect(people.map((p) => p.code)).toContain('USR-ATD001');
    await expect(asUser(db, seller.id, (tx) => tx.query('select public.afterpay_person_link($1,$2,$3)', [org, 'USR-ATD001', seller.id]))).rejects.toThrow();
    const n = await asUser(db, owner.id, async (tx) => (await tx.query<{ n: number }>('select public.afterpay_person_link($1,$2,$3) n', [org, 'USR-ATD001', seller.id])).rows[0]!.n);
    expect(n).toBeGreaterThanOrEqual(3);
    expect((await row('ORD-AP0001')).seller_user_id).toBe(seller.id);
    await apply('idem-0006-aaaa', 'aprovado', order('ORD-AP0006'));
    expect((await row('ORD-AP0006')).seller_user_id).toBe(seller.id);
  });

  it('importação pela API: histórico em silêncio, nome da conta, cursor e nada repetido', async () => {
    const run: ServiceRun = (fn) => asService(db, fn);
    const calls: string[] = [];
    const listed = [
      { ...order('ORD-API001'), platform_status: 'entregue', payment_status: 'paid', created_at: '2026-10-01T10:00:00Z', updated_at: '2026-10-05T10:00:00Z' },
      { ...order('ORD-API002'), platform_status: { value: 'em_transito', label: 'Em trânsito' }, created_at: '2026-10-02T10:00:00Z', updated_at: '2026-10-06T10:00:00Z' },
    ];
    const fake = (async (url: string | URL, init?: RequestInit) => {
      const u = new URL(String(url)); calls.push(u.pathname + u.search);
      expect(u.origin).toBe('https://afterpaylog.com');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer token-afterpay-teste-abcdef');
      const body = u.pathname === '/api/v1/me' ? { data: { name: 'Loja Teste' } } : { data: listed, meta: { current_page: 1 } };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const r = await syncAfterpay(run, fake);
    expect(r).toMatchObject({ applied: 2, failed: 0 });
    expect(calls[0]).toBe('/api/v1/me');
    expect(calls[1]).toContain('updated_since=2000-01-01');
    expect(await row('ORD-API001')).toMatchObject({ logistics_status: 'delivered', financial_status: 'received' });
    expect(await row('ORD-API002')).toMatchObject({ logistics_status: 'in_transit', external_status: 'em_transito' });
    expect(new Date((await row('ORD-API001')).created_at).toISOString()).toBe('2026-10-01T10:00:00.000Z');
    const ev = await db.pool.query('select count(*)::int n from public.tracking_events t join public.orders o on o.id = t.order_id where o.external_code = $1', ['ORD-API002']);
    expect(ev.rows[0].n).toBe(0); // histórico em silêncio
    const st = await asUser(db, owner.id, async (tx) => (await tx.query<{ s: Record<string, unknown> }>('select public.afterpay_status($1) s', [org])).rows[0]!.s);
    expect(st).toMatchObject({ account: 'Loja Teste', last_error: null });
    expect(st.history_done_at).toBeTruthy();
    // depois do histórico só volta em ~10 minutos
    calls.length = 0;
    expect((await syncAfterpay(run, fake)).applied).toBe(0);
    expect(calls).toEqual([]);
    // próxima conferência parte do último updated_at visto
    await db.pool.query("update private.afterpay_links set last_sync_at = now() - interval '1 hour' where organization_id = $1", [org]);
    await syncAfterpay(run, fake);
    expect(calls[0]).toContain('updated_since=2026-10-06T10');
    // repetir o mesmo pedido sem mudança não duplica o rastreio
    const n1 = await db.pool.query("select count(*)::int n from public.tracking_events where organization_id = $1", [org]);
    await db.pool.query("update private.afterpay_links set last_sync_at = now() - interval '1 hour' where organization_id = $1", [org]);
    await syncAfterpay(run, fake);
    expect((await db.pool.query("select count(*)::int n from public.tracking_events where organization_id = $1", [org])).rows[0].n).toBe(n1.rows[0].n);
  });

  it('formato real da listagem (client, amounts, product/offer, shipping) e pedido antigo sem itens é completado', async () => {
    const run: ServiceRun = (fn) => asService(db, fn);
    // pedido importado antes, sem itens nem valor (leitura antiga)
    await apply(null, 'entregue', { code: 'ORDOLD001', customer: { name: 'Cliente Antigo', email: 'antigo@teste.local' } }, {}, true);
    expect(await row('ORDOLD001')).toMatchObject({ total_cents: '0', items: 0 });
    const real = (code: string) => ({
      code, client: { code: 'CLIX1', name: 'Cliente Antigo', email: 'antigo@teste.local', document: '', phone_number: '91977776655' },
      product: { code: 'PRDUROVIX', name: 'Urovix' }, offer: { code: 'OFR9', title: 'Kit 5', name: 'Kit 5' },
      amounts: { original_price_cents: 39700, total_price_cents: 36700, amount_paid_cents: 36700, amount_discount_cents: 3000 },
      payment_method: { value: 'pix', label: 'Pix' }, payment_status: { value: 'paid', label: 'Pago', color: 'green' },
      platform_status: { value: 'entregue', label: 'Entregue', color: 'green' },
      shipping: { shipping_code: 'S1', tracking_code: 'BR1234567', carrier: 'loggi', status: { value: 'x', label: 'x', color: 'x' }, updated_at: '2026-12-01T10:00:00Z' },
      author: { code: 'USRPROD9', name: 'Produtor' }, sub_author: { code: 'USRATD7', name: 'Atendente' }, affiliate: { code: null },
      has_proof: false, scheduled_ship_date: null, ship_released_at: null, created_at: '2026-11-20T10:00:00Z', updated_at: '2026-12-01T10:00:00Z',
    });
    expect(parseOrderPage({ data: [real('ORDX')], meta: {} })?.[0]?.input).toMatchObject({ status: 'entregue',
      order: { amount_total_cents: 36700, customer: { phone: '91977776655' }, items: [{ product: { code: 'PRDUROVIX' }, offer: { price_cents: 39700, title: 'Kit 5' } }] },
      extra: { tracking_code: 'BR1234567', carrier: 'loggi', payment_status: 'paid' } });
    await db.pool.query("update private.afterpay_links set last_sync_at = now() - interval '1 hour', history_done_at = null, sync_cursor = null where organization_id = $1", [org]);
    const stock = (await db.pool.query('select count(*)::int n from public.stock_movements where organization_id = $1', [org]).catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n;
    const fake = (async (url: string | URL) => new Response(JSON.stringify(new URL(String(url)).pathname === '/api/v1/me' ? { data: { name: 'Loja' } }
      : { data: [real('ORDOLD001'), real('ORDNEW001')], meta: {} }), { status: 200 })) as typeof fetch;
    await syncAfterpay(run, fake);
    const old = await row('ORDOLD001');
    expect(old).toMatchObject({ subtotal_cents: '39700', discount_cents: '3000', total_cents: '36700', received_cents: '36700', items: 1, financial_status: 'received' });
    expect(await row('ORDNEW001')).toMatchObject({ total_cents: '36700', items: 1, tracking_code: 'BR1234567', carrier: 'loggi', external_seller_code: 'USRATD7' });
    const c = (await db.pool.query('select phone from public.customers where id = $1', [old.customer_id])).rows[0];
    expect(c.phone).toBe('+5591977776655');
    // completar de novo não duplica itens; nada mexe no estoque
    await db.pool.query("update private.afterpay_links set last_sync_at = now() - interval '1 hour', history_done_at = null, sync_cursor = null where organization_id = $1", [org]);
    await syncAfterpay(run, fake);
    expect((await row('ORDOLD001')).items).toBe(1);
    expect((await db.pool.query('select count(*)::int n from public.stock_movements where organization_id = $1', [org]).catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n).toBe(stock);
  });

  it('endereço do webhook completa pedido já importado sem endereço; endereço existente não muda', async () => {
    await apply(null, 'em_transito', { code: 'ORDNOADDR1', customer: { name: 'Sem Endereço', email: 'semend@teste.local' },
      items: [{ product: { code: 'PRDX', name: 'Produto X' }, offer: { price_cents: 1000 } }] }, {}, true);
    expect((await row('ORDNOADDR1')).shipping_address).toBeNull();
    await apply('idem-addr-0001', 'rota_entrega', order('ORDNOADDR1'));
    expect((await row('ORDNOADDR1')).shipping_address).toMatchObject({ street: 'Rua das Flores', number: '120', zip: '66010000', city: 'Belém' });
    const other = order('ORDNOADDR1'); (other.customer.address as Record<string, string>).line = 'Avenida Outra, 9';
    await apply('idem-addr-0002', 'entregue', other);
    expect((await row('ORDNOADDR1')).shipping_address).toMatchObject({ street: 'Rua das Flores', number: '120' });
    expect((await row('ORDNOADDR1')).items).toBe(1);
  });

  it('token recusado e formato desconhecido viram aviso claro, sem valores', async () => {
    const run: ServiceRun = (fn) => asService(db, fn);
    const due = () => db.pool.query("update private.afterpay_links set last_sync_at = now() - interval '1 hour' where organization_id = $1", [org]);
    const status = async () => asUser(db, owner.id, async (tx) => (await tx.query<{ s: Record<string, unknown> }>('select public.afterpay_status($1) s', [org])).rows[0]!.s);
    await due();
    await syncAfterpay(run, (async () => new Response('{"message":"Unauthenticated."}', { status: 401 })) as typeof fetch);
    expect(String((await status()).last_error)).toContain('recusou o token');
    await due();
    await syncAfterpay(run, (async () => new Response(JSON.stringify({ result: { segredo: 'x' } }), { status: 200 })) as typeof fetch);
    const err = String((await status()).last_error);
    expect(err).toContain('campos: result');
    expect(err).not.toContain('segredo');
  });

  it('teste sem pedido, demonstração e desconexão', async () => {
    expect(await apply('idem-test-0001', 'aprovado', {})).toBe('teste recebido');
    expect(await apply('idem-demo-0001', 'aprovado', order('ORD-DEMO01'), {}, false, () => demo)).toBe('organização de demonstração');
    await asUser(db, owner.id, (tx) => tx.query('select public.afterpay_disconnect($1)', [org]));
    const st = await asUser(db, owner.id, async (tx) => (await tx.query<{ s: Record<string, unknown> }>('select public.afterpay_status($1) s', [org])).rows[0]!.s);
    expect(st).toMatchObject({ has_secret: false, has_token: false });
    expect((await db.pool.query("select count(*)::int n from vault.secrets where secret like '%afterpay-teste%'")).rows[0].n).toBe(0);
  });
});

describe('AfterPay: assinatura e leitura do aviso', () => {
  it('assinatura HMAC-SHA256 do corpo bruto', () => {
    const raw = '{"event":"aprovado"}';
    const sig = 'sha256=' + createHmac('sha256', 'segredo-teste-123').update(raw).digest('hex');
    expect(validAfterpaySignature(raw, sig, 'segredo-teste-123')).toBe(true);
    expect(validAfterpaySignature(raw + ' ', sig, 'segredo-teste-123')).toBe(false);
    expect(validAfterpaySignature(raw, sig, 'outro-segredo-123')).toBe(false);
    expect(validAfterpaySignature(raw, null, 'segredo-teste-123')).toBe(false);
    expect(validAfterpaySignature(raw, 'sha256=zz', 'segredo-teste-123')).toBe(false);
  });
  it('aviso canônico vira entrada; sem chave é ignorado', () => {
    const i = webhookInput({ event: 'em_transito', event_status: 'Em trânsito', idempotency_key: '7f1c2a4e-0000-4000-8000-000000000001', event_timestamp: '2026-12-08T10:00:00Z',
      tracking_code: 'AA1BR', tracking: { type: 'correios', code: 'AA1BR' }, order: { code: 'ORD-X1' } }, null);
    expect(i).toMatchObject({ status: 'em_transito', extra: { tracking_code: 'AA1BR', carrier: 'correios', label: 'Em trânsito' }, quiet: false });
    expect(webhookInput({ event: 'aprovado' }, null)).toBeNull();
    expect(webhookInput({ idempotency_key: '7f1c2a4e-0000-4000-8000-000000000002' }, 'Cadastrado')?.status).toBe('cadastrado');
  });
  it('listagem: aceita data[], data.data[] e lista pura; formato estranho = null', () => {
    expect(parseOrderPage({ data: [{ code: 'ORD-1', status: 'aprovado' }] })?.[0]?.input.status).toBe('aprovado');
    expect(parseOrderPage({ data: { data: [{ code: 'ORD-2' }] } })).toHaveLength(1);
    expect(parseOrderPage([{ code: 'ORD-3' }, { semcodigo: 1 }])).toHaveLength(1);
    expect(parseOrderPage({ result: [] })).toBeNull();
  });
});
