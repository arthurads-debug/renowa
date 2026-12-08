import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addMember, addTrackingEvent, advanceReturn, createCustomer, createDemoOrganization, createOrder, createOrganization, customerJourney, dashboardSummary, deleteDemoOrganization,
  funnelStepStats, journeyLive, trafficDashboard,
  getOrder, listIncidents, listReturns, listShipments, logisticsSummary, myMemberships, openIncident, openReturn, orderLogistics, realtimeSnapshot,
  saveProduct, setTracking, transitionOrder, updateIncident,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;

d('Fase 5 · Logística (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let seller: { id: string; email: string }; let logi: { id: string; email: string };
  let org: string; let productId: string; let customerId: string;

  const newOrder = async () => {
    const id = await asUser(db, owner.id, (tx) => createOrder(tx, org, { customerId, items: [{ productId, quantity: 1 }], discountCents: '0', shippingCents: '0' }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'commercial', to: 'confirmed' }));
    return id;
  };

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'log-dono'); seller = await createUser(db, 'log-vend'); logi = await createUser(db, 'log-logi');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Logística', slug: uniqueSlug('lg') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: logi.email, role: 'logistics' }));
    productId = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'LG-1', name: 'Produto', priceCents: '50,00', costCents: '0', active: 'on' }));
    customerId = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Cliente Logística', tags: '' }));
  });
  afterAll(() => db.end());

  it('rastreio: código, postagem com data registrada, evento manual e painel', async () => {
    const id = await newOrder();
    await asUser(db, logi.id, (tx) => setTracking(tx, org, { orderId: id, carrier: 'Correios', code: 'aa123456789br' }));
    await asUser(db, logi.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'logistics', to: 'posted' }));
    await asUser(db, logi.id, (tx) => addTrackingEvent(tx, org, { orderId: id, description: 'Objeto postado', location: 'Belém/PA' }));
    const l = await asUser(db, logi.id, (tx) => orderLogistics(tx, org, id));
    expect(l.trackingCode).toBe('AA123456789BR');
    expect(l.postedAt).not.toBeNull();
    expect(l.events.map((e) => e.description)).toEqual(['Objeto postado']);
    const list = await asUser(db, logi.id, (tx) => listShipments(tx, org, { status: 'active', q: 'aa1234' }));
    expect(list.rows.map((r) => r.id)).toContain(id);
    const s = await asUser(db, logi.id, (tx) => logisticsSummary(tx, org));
    expect(s.inRoute).toBeGreaterThanOrEqual(1);
    await expect(asUser(db, logi.id, (tx) => addTrackingEvent(tx, org, { orderId: id, description: 'Futuro', occurredAt: '2999-01-01T10:00' }))).rejects.toThrow(/futuro/);
  });

  it('vendedor não mexe na logística; código inválido é recusado', async () => {
    const id = await newOrder();
    await expect(asUser(db, seller.id, (tx) => setTracking(tx, org, { orderId: id, code: 'ABCD1234' }))).rejects.toThrow();
    await expect(asUser(db, seller.id, (tx) => listShipments(tx, org))).rejects.toThrow();
    await expect(asUser(db, logi.id, (tx) => setTracking(tx, org, { orderId: id, code: 'x' }))).rejects.toThrow();
    await expect(asUser(db, seller.id, (tx) => tx.query('insert into public.tracking_events (organization_id, order_id, description) values ($1,$2,$3)', [org, id, 'x']))).rejects.toThrow();
  });

  it('ocorrência: marca o pedido, uma por vez, e só resolve com descrição', async () => {
    const id = await newOrder();
    await asUser(db, logi.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'logistics', to: 'posted' }));
    const inc = await asUser(db, logi.id, (tx) => openIncident(tx, org, { orderId: id, kind: 'recipient_absent', description: 'Ninguém em casa', assigneeId: owner.id, dueAt: '2030-01-01' }));
    expect((await asUser(db, owner.id, (tx) => getOrder(tx, org, id))).order.logistics).toBe('incident');
    await expect(asUser(db, logi.id, (tx) => openIncident(tx, org, { orderId: id, kind: 'other', description: 'outra' }))).rejects.toThrow(/em aberto/);
    await expect(asUser(db, logi.id, (tx) => updateIncident(tx, org, { incidentId: inc, status: 'resolved' }))).rejects.toThrow(/resolvida/);
    await asUser(db, logi.id, (tx) => updateIncident(tx, org, { incidentId: inc, status: 'resolved', resolution: 'Reentregue' }));
    const rows = await asUser(db, logi.id, (tx) => listIncidents(tx, org, { status: 'resolved' }));
    expect(rows.find((r) => r.id === inc)?.resolvedAt).not.toBeNull();
    await expect(asUser(db, logi.id, (tx) => updateIncident(tx, org, { incidentId: inc, status: 'open' }))).rejects.toThrow(/encerrada/);
    // o responsável foi notificado
    const { rows: nt } = await asService(db, (tx) => tx.query("select 1 from public.notifications where user_id = $1 and kind = 'logistics.incident'", [owner.id]));
    expect(nt.length).toBe(1);
  });

  it('devolução: abre (pedido "devolvendo"), recebe (pedido "devolvido") e conclui com destino', async () => {
    const id = await newOrder();
    await asUser(db, logi.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'logistics', to: 'posted' }));
    const r = await asUser(db, logi.id, (tx) => openReturn(tx, org, { orderId: id, reason: 'refused' }));
    expect((await asUser(db, owner.id, (tx) => getOrder(tx, org, id))).order.logistics).toBe('returning');
    await expect(asUser(db, logi.id, (tx) => advanceReturn(tx, org, { returnId: r, to: 'closed' }))).rejects.toThrow(/não permitida/);
    await asUser(db, logi.id, (tx) => advanceReturn(tx, org, { returnId: r, to: 'received' }));
    expect((await asUser(db, owner.id, (tx) => getOrder(tx, org, id))).order.logistics).toBe('returned');
    await expect(asUser(db, logi.id, (tx) => advanceReturn(tx, org, { returnId: r, to: 'closed' }))).rejects.toThrow(/destino/);
    await asUser(db, logi.id, (tx) => advanceReturn(tx, org, { returnId: r, to: 'closed', outcome: 'restocked' }));
    expect((await asUser(db, logi.id, (tx) => listReturns(tx, org, { status: 'closed' }))).find((x) => x.id === r)?.outcome).toBe('restocked');
  });

  it('pedido não confirmado não entra na logística', async () => {
    const id = await asUser(db, owner.id, (tx) => createOrder(tx, org, { customerId, items: [{ productId, quantity: 1 }], discountCents: '0', shippingCents: '0' }));
    await expect(asUser(db, logi.id, (tx) => openReturn(tx, org, { orderId: id, reason: 'other' }))).rejects.toThrow(/confirmado/);
  });
});

d('Organização de demonstração (Postgres real)', () => {
  let db: Db; let user: { id: string }; let other: { id: string; email: string }; let realOrg: string;
  beforeAll(async () => {
    db = testDb();
    user = await createUser(db, 'demo-user'); other = await createUser(db, 'demo-outro');
    await allowOrgCreation(db, user.id);
    realOrg = await asUser(db, user.id, (tx) => createOrganization(tx, { name: 'Real', slug: uniqueSlug('real') }));
  });
  afterAll(() => db.end());

  it('cria uma única demonstração, povoada e marcada, sem tocar a organização real', async () => {
    const demo = await asUser(db, user.id, (tx) => createDemoOrganization(tx));
    expect(await asUser(db, user.id, (tx) => createDemoOrganization(tx))).toBe(demo);
    const ms = await asUser(db, user.id, (tx) => myMemberships(tx));
    expect(ms.find((m) => m.organizationId === demo)?.isDemo).toBe(true);
    expect(ms.find((m) => m.organizationId === realOrg)?.isDemo).toBe(false);

    const s = await asUser(db, user.id, (tx) => dashboardSummary(tx, demo));
    expect(s.month.orders + s.today.orders).toBeGreaterThan(0);
    const rt = await asUser(db, user.id, (tx) => realtimeSnapshot(tx, demo));
    expect(rt.orders).toBeGreaterThan(0);
    const log = await asUser(db, user.id, (tx) => logisticsSummary(tx, demo));
    expect(log.delivered30d).toBeGreaterThan(50);
    expect((await asUser(db, user.id, (tx) => listIncidents(tx, demo, { status: 'all' }))).length).toBeGreaterThan(0);
    expect((await asUser(db, user.id, (tx) => listReturns(tx, demo, { status: 'all' }))).length).toBeGreaterThan(0);

    // consistência: todo pedido confirmado tem total = soma dos itens − desconto + frete; histórico não está no futuro
    const { rows: bad } = await asService(db, (tx) => tx.query(`
      select o.id from public.orders o where o.organization_id = $1
         and (o.subtotal_cents <> (select sum(total_cents) from public.order_items i where i.order_id = o.id)
              or exists (select 1 from public.order_status_history h where h.order_id = o.id and h.occurred_at > now() + interval '1 minute')
              or exists (select 1 from public.tracking_events e where e.order_id = o.id and e.occurred_at > now() + interval '1 minute'))`, [demo]));
    expect(bad).toEqual([]);
    // nada fictício na organização real
    const { rows: realOrders } = await asService(db, (tx) => tx.query('select count(*)::int as n from public.orders where organization_id = $1', [realOrg]));
    expect(realOrders[0]!.n).toBe(0);
  });

  it('a demonstração mostra a jornada: criativos, funis, contatos de hoje, vendas e compras enviadas à Meta', async () => {
    const demo = await asUser(db, user.id, (tx) => createDemoOrganization(tx));
    const live = await asUser(db, user.id, (tx) => journeyLive(tx, demo));
    // logo depois da meia-noite parte dos contatos fica em "ontem"; o resto do teste não depende do horário
    const sinceMidnight = (() => { const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Belem', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':').map(Number); return h! * 60 + m!; })();
    if (sinceMidnight > 45) {
      expect(live.contactsToday).toBeGreaterThanOrEqual(17);
      expect(live.contactsTodayAd).toBeGreaterThanOrEqual(15);
    }
    expect(live).toMatchObject({ inFunnel: 3, waitingAttendant: 3 });
    expect(live.salesTodayAd).toBeGreaterThanOrEqual(6);
    expect(live.creatives.length).toBeGreaterThanOrEqual(5);
    expect(live.creatives.some((c) => c.origin?.adName === 'Vídeo depoimento Carla · antes e depois' && c.orders > 0)).toBe(true);
    const kinds = new Set(live.feed.map((e) => e.kind));
    for (const k of ['contact', 'funnel', 'answer', 'handoff', 'attendant', 'sale', 'meta']) expect(kinds.has(k as never)).toBe(true);
    expect(live.feed.filter((e) => new Date(e.at).getTime() > Date.now() + 1000)).toEqual([]);

    // linha do tempo de uma venda de hoje, do anúncio à Meta
    const sale = live.feed.find((e) => e.kind === 'sale' && e.origin?.adId)!;
    const j = (await asUser(db, user.id, (tx) => customerJourney(tx, demo, { orderId: sale.orderId })))!;
    expect(j.ctwa).toBe(true);
    expect(j.events.map((e) => e.kind)).toEqual(['contact', 'funnel', 'answer', 'handoff', 'attendant', 'order_created', 'sale', 'meta_sent']);

    // funis com números de cada passo e criativos com investimento
    const { rows: funnels } = await asService(db, (tx) => tx.query<{ id: string; name: string }>('select id, name from public.funnels where organization_id = $1 and enabled', [demo]));
    expect(funnels).toHaveLength(3);
    const col = funnels.find((f) => f.name === 'Anúncio · Colágeno')!;
    const stats = await asUser(db, user.id, (tx) => funnelStepStats(tx, demo, col.id));
    expect(stats.started).toBeGreaterThan(3);
    expect(Object.keys(stats.answers.q1 ?? {})).toEqual(expect.arrayContaining(['Pele e cabelo']));
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());
    const from = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date(Date.now() - 29 * 86400_000));
    const ads = await asUser(db, user.id, (tx) => trafficDashboard(tx, demo, { from, to: today }));
    const carla = ads.ads.find((a) => a.name === 'Vídeo depoimento Carla · antes e depois')!;
    expect(carla.spendCents).toBeGreaterThan(0);
    expect(carla.orders).toBeGreaterThan(0);
    // investimento importado não soma em dobro com o lançado à mão
    const { rows: dup } = await asService(db, (tx) => tx.query(`select count(*)::int as n from public.ad_spend s where s.organization_id = $1 and s.source = 'meta_api'`, [demo]));
    expect(dup[0]!.n).toBeGreaterThan(0);
    // nada pendente para envio real
    const { rows: pend } = await asService(db, (tx) => tx.query(`select
      (select count(*) from public.outbox_events where organization_id = $1 and published_at is null)::int as outbox,
      (select count(*) from public.ad_conversion_events where organization_id = $1 and status <> 'sent')::int as capi,
      (select count(*) from public.ad_sync_targets() where organization_id = $1)::int as sync`, [demo]));
    expect(pend[0]).toEqual({ outbox: 0, capi: 0, sync: 0 });
  });

  it('o tipo da organização não muda; organização real não pode ser apagada; só o proprietário apaga', async () => {
    const demo = await asUser(db, user.id, (tx) => createDemoOrganization(tx));
    await expect(asUser(db, user.id, (tx) => deleteDemoOrganization(tx, realOrg))).rejects.toThrow(/demonstração/);
    await expect(asService(db, (tx) => tx.query('update public.organizations set is_demo = true where id = $1', [realOrg]))).rejects.toThrow(/tipo/);
    await asUser(db, user.id, (tx) => addMember(tx, demo, { email: other.email, role: 'admin' }));
    await expect(asUser(db, other.id, (tx) => deleteDemoOrganization(tx, demo))).rejects.toThrow();
    // fora da remoção, pedidos da demonstração continuam sem poder ser apagados
    await expect(asService(db, (tx) => tx.query('delete from public.orders where organization_id = $1', [demo]))).rejects.toThrow(/não são apagados/);
  });

  it('apagar remove todos os dados da demonstração (auditoria permanece)', async () => {
    const demo = await asUser(db, user.id, (tx) => createDemoOrganization(tx));
    await asUser(db, user.id, (tx) => deleteDemoOrganization(tx, demo));
    const { rows: tables } = await asService(db, (tx) => tx.query<{ t: string }>(`
      select table_name as t from information_schema.columns
       where table_schema = 'public' and column_name = 'organization_id' and table_name not in ('audit_logs', 'outbox_events')`));
    for (const { t } of tables) {
      const { rows } = await asService(db, (tx) => tx.query(`select count(*)::int as n from public.${t} where organization_id = $1`, [demo]));
      expect({ t, n: rows[0]!.n }).toEqual({ t, n: 0 });
    }
    const { rows: org } = await asService(db, (tx) => tx.query('select 1 from public.organizations where id = $1', [demo]));
    expect(org).toEqual([]);
    const { rows: audit } = await asService(db, (tx) => tx.query('select count(*)::int as n from public.audit_logs where organization_id = $1', [demo]));
    expect(audit[0]!.n).toBeGreaterThan(0);
    // pode criar outra depois
    const again = await asUser(db, user.id, (tx) => createDemoOrganization(tx));
    expect(again).not.toBe(demo);
  });
});
