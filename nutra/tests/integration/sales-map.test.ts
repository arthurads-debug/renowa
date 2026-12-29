import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addAddress, addMember, createCustomer, createOrder, createOrganization, executiveSummary, geoAddressPending, geoPending, salesMap, salesMapOrders, salesStates, saveProduct, transitionOrder,
} from '@nutra/domain';
import { businessDate, ROLES } from '@nutra/shared';
import { geocodeAddresses, geocodePending, type ServiceRun } from '../../apps/web/lib/geo-core';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;

/** Respostas de mentira das APIs públicas (formatos lidos na documentação, ver INTEGRATIONS.md). */
function fakeFetch(calls: string[]): typeof fetch {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return (async (input: RequestInfo | URL) => {
    const url = String(input); calls.push(url);
    if (url.endsWith('/api/cep/v2/01001000')) return json(200, { cep: '01001000', state: 'SP', city: 'São Paulo', ibge: { city: '3550308', state: '35' }, location: { type: 'Point', coordinates: { longitude: '-46.63611', latitude: '-23.5475' } } });
    // CEP existe, sem ponto: cai no centro oficial da cidade
    if (url.endsWith('/api/cep/v2/66010000')) return json(200, { cep: '66010000', state: 'PA', city: 'Belém', ibge: { city: '1501402', state: '15' }, location: { type: 'Point', coordinates: { longitude: null, latitude: null } } });
    if (url.includes('/malhas/municipios/1501402/metadados')) return json(200, [{ id: '1501402', centroide: { longitude: -48.4878, latitude: -1.4558 } }]);
    // CEP que não existe em lugar nenhum: o nome da cidade do pedido resolve pelo IBGE
    if (url.endsWith('/api/cep/v2/68005999')) return json(404, { message: 'CEP não encontrado' });
    if (url.endsWith('/ws/68005999/json/')) return json(200, { erro: 'true' });
    if (url.endsWith('/localidades/estados/PA/municipios')) return json(200, [{ id: 1506807, nome: 'Santarém' }, { id: 1501402, nome: 'Belém' }]);
    if (url.includes('/malhas/municipios/1506807/metadados')) return json(200, [{ id: '1506807', centroide: { longitude: -54.7086, latitude: -2.4385 } }]);
    // nem o CEP nem a cidade existem
    if (url.endsWith('/api/cep/v2/11111111')) return json(404, {});
    if (url.endsWith('/ws/11111111/json/')) return json(200, { erro: true });
    // Nominatim (busca estruturada): imóvel em São Paulo, só a rua em Belém, homônimo longe em Santarém, nada no resto
    if (url.includes('nominatim')) {
      const q = new URL(url).searchParams;
      if (q.get('format') !== 'jsonv2' || q.get('countrycodes') !== 'br' || q.get('street') !== '1 Rua Teste') return json(400, []);
      if (q.get('city') === 'São Paulo' && q.get('state') === 'São Paulo') return json(200, [{ lat: '-23.5501', lon: '-46.6339', category: 'building', type: 'yes', addresstype: 'building' }]);
      if (q.get('city') === 'Belém') return json(200, [{ lat: '-1.4502', lon: '-48.4801', category: 'highway', type: 'residential', addresstype: 'residential' }]);
      if (q.get('city') === 'Santarém') return json(200, [{ lat: '-23.0', lon: '-45.0', category: 'highway', type: 'residential', addresstype: 'residential' }]);
      return json(200, []);
    }
    return json(500, {});
  }) as typeof fetch;
}

d('Mapa de vendas e resumo executivo (Postgres real)', () => {
  let db: Db; let org: string; let owner: { id: string; email: string }; let seller: { id: string; email: string }; let mkt: { id: string; email: string };
  let product: string;

  const order = async (zip: string, city: string, state: string, steps: [string, string][]) => {
    const c = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: `Cliente ${zip}`, tags: '' }));
    const a = await asUser(db, owner.id, (tx) => addAddress(tx, org, c, { zip, street: 'Rua Teste', number: '1', district: 'Centro', city, state }));
    const o = await asUser(db, owner.id, (tx) => createOrder(tx, org, { customerId: c, addressId: a, items: [{ productId: product, quantity: 1 }], discountCents: '0', shippingCents: '0' }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: o, axis: 'commercial', to: 'confirmed' }));
    for (const [axis, to] of steps) await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: o, axis, to }));
    return o;
  };

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'map-owner'); seller = await createUser(db, 'map-seller'); mkt = await createUser(db, 'map-mkt');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Mapa', slug: uniqueSlug('m') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: mkt.email, role: 'marketing' }));
    product = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'MAP-1', name: 'Produto mapa', priceCents: '100,00', costCents: '10', active: 'on' }));
    await order('01001000', 'São Paulo', 'SP', [['logistics', 'posted'], ['logistics', 'in_transit'], ['logistics', 'delivered']]);
    await order('01001000', 'São Paulo', 'SP', [['logistics', 'posted']]);
    await order('66010000', 'Belém', 'PA', [['logistics', 'posted'], ['logistics', 'in_transit'], ['logistics', 'delivered'], ['financial', 'frustrated']]);
    await order('68005999', 'Santarém', 'PA', [['logistics', 'posted']]);
    await order('11111111', 'Lugar Nenhum', 'PA', [['logistics', 'posted']]);
    await order('01001000', 'São Paulo', 'SP', []); // ainda não enviado: entra no mapa como "a enviar / a caminho"
  });
  afterAll(() => db.end());

  it('só o serviço lista e grava a localização dos CEPs', async () => {
    await expect(asUser(db, owner.id, (tx) => geoPending(tx, 10))).rejects.toBeTruthy();
    const pending = (await asService(db, (tx) => geoPending(tx, 100))).map((p) => p.zip);
    expect(pending).toEqual(expect.arrayContaining(['01001000', '66010000', '68005999', '11111111']));
  });

  it('localiza pelo CEP, pelo centro da cidade e pelo nome da cidade; o que não existe fica marcado', async () => {
    const calls: string[] = [];
    const run: ServiceRun = (fn) => asService(db, fn);
    // vários rodadas, como a rotina de minuto em minuto (outros testes podem ter CEPs na fila)
    for (let i = 0; i < 6; i++) await geocodePending(run, 100, fakeFetch(calls), 60_000);
    expect(calls.some((u) => u.includes('nominatim'))).toBe(false);

    const from = businessDate(); const m = await asUser(db, owner.id, (tx) => salesMap(tx, org, { from, to: from }));
    expect(m.totals).toMatchObject({ orders: 6, delivered: 1, transit: 4, frustrated: 1, located: 5, pending: 1 });
    const sp = m.points.find((p) => p.city === 'São Paulo')!;
    expect(sp).toMatchObject({ precision: 'cep', orders: 3, delivered: 1, transit: 2, frustrated: 0, state: 'SP' });
    expect(sp.lat).toBeCloseTo(-23.5475, 3); expect(sp.lng).toBeCloseTo(-46.6361, 3);
    const belem = m.points.find((p) => p.city === 'Belém')!;
    expect(belem).toMatchObject({ precision: 'city', frustrated: 1, frustratedCents: 10000 });
    expect(m.points.find((p) => p.city === 'Santarém')).toMatchObject({ precision: 'city', transit: 1 });
    // cidade sem ponto aparece na lista, mas não no globo
    expect(m.cities.find((c) => c.city === 'Lugar Nenhum')).toMatchObject({ orders: 1 });
    expect(m.points.some((p) => p.city === 'Lugar Nenhum')).toBe(false);
    expect(m.states.find((s) => s.state === 'PA')).toMatchObject({ orders: 3, frustrated: 1 });
    // a falha não volta para a fila na mesma hora
    const again = (await asService(db, (tx) => geoPending(tx, 100))).map((p) => p.zip);
    expect(again).not.toContain('11111111');
    expect(again).not.toContain('01001000');
  });

  it('cada venda vira um ponto; o endereço vai para a rua pelo OpenStreetMap, no máximo 3 por minuto', async () => {
    const calls: string[] = [];
    const run: ServiceRun = (fn) => asService(db, fn);
    // teto global: uma rodada nunca passa de 3 consultas e, logo em seguida, não há mais cota no mesmo minuto
    const first = await asService(db, (tx) => geoAddressPending(tx, 100));
    expect(first.length).toBeLessThanOrEqual(3);
    for (let i = 0; i < 200; i++) {
      const r = await geocodeAddresses(run, fakeFetch(calls), 0);
      if (r.located + r.missed === 3) expect(await asService(db, (tx) => geoAddressPending(tx, 100))).toHaveLength(0); // cota do minuto usada
      // simula o minuto seguinte (outros testes podem ter endereços na fila)
      await asService(db, (tx) => tx.query("update private.geo_address set looked_up_at = looked_up_at - interval '2 minutes'"));
      if ((await asService(db, (tx) => geoAddressPending(tx, 100))).length === 0) break;
    }
    const nominatim = calls.filter((u) => u.includes('nominatim'));
    expect(nominatim.length).toBeGreaterThan(0);
    // o mesmo endereço (dois pedidos em São Paulo) é consultado uma vez só
    expect(nominatim.filter((u) => new URL(u).searchParams.get('city') === 'São Paulo')).toHaveLength(1);

    const day = businessDate();
    const sales = await asUser(db, owner.id, (tx) => salesMapOrders(tx, org, { from: day, to: day }));
    const uf = await asUser(db, mkt.id, (tx) => salesStates(tx, org)); expect(uf.PA).toBeGreaterThan(0); expect(uf.SP).toBeGreaterThan(0); expect(uf.AC).toBeUndefined();
    await expect(asUser(db, seller.id, (tx) => salesStates(tx, org))).rejects.toMatchObject({ code: 'forbidden' });
    expect(sales).toHaveLength(5); // 6 confirmados (um ainda não enviado); "Lugar Nenhum" não tem ponto nem pelo CEP
    const sp = sales.filter((x) => x.city === 'São Paulo');
    expect(sp).toHaveLength(3);
    for (const x of sp) { expect(x.precision).toBe('address'); expect(x.lat).toBeCloseTo(-23.5501, 4); }
    expect(sp.map((x) => x.cat).sort()).toEqual(['delivered', 'transit', 'transit']);
    expect(sales.find((x) => x.city === 'Belém')).toMatchObject({ precision: 'street', cat: 'frustrated' });
    // homônimo a centenas de km do CEP é descartado: continua no centro da cidade
    expect(sales.find((x) => x.city === 'Santarém')).toMatchObject({ precision: 'city' });
    expect(sp[0]!.customer).toBe('Cliente 01001000');
    expect(sp[0]!.address).toBe('Rua Teste 1, Centro, São Paulo/SP, CEP 01001-000');

    // marketing vê os pontos e valores, mas não o nome nem o endereço do cliente
    const m = await asUser(db, mkt.id, (tx) => salesMapOrders(tx, org, { from: day, to: day }));
    expect(m).toHaveLength(5);
    expect(m.every((x) => x.customer === null && x.address === null)).toBe(true);
    // e o cache de endereços não guarda texto, só o código e o ponto
    const cols = await asService(db, (tx) => tx.query("select column_name from information_schema.columns where table_schema = 'private' and table_name = 'geo_address'"));
    expect(cols.rows.map((r) => r.column_name).sort()).toEqual(['attempts', 'key', 'last_error', 'lat', 'lng', 'looked_up_at', 'precision']);
  });

  it('o mapa exige permissão de relatórios e período válido', async () => {
    const day = businessDate();
    await expect(asUser(db, seller.id, (tx) => salesMap(tx, org, { from: day, to: day }))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(asUser(db, seller.id, (tx) => salesMapOrders(tx, org, { from: day, to: day }))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(asUser(db, owner.id, (tx) => geoAddressPending(tx, 3))).rejects.toBeTruthy();
    await expect(asUser(db, owner.id, (tx) => salesMap(tx, org, { from: day, to: '2020-01-01' }))).rejects.toMatchObject({ code: 'invalid' });
  });

  it('o resumo executivo soma os pedidos agendados de hoje e respeita o cargo', async () => {
    const owner$ = await asUser(db, owner.id, (tx) => executiveSummary(tx, org, new Set(ROLES.owner.permissions)));
    expect(owner$.sales?.today).toMatchObject({ orders: 6, cents: 60000 });
    expect(owner$.finance).not.toBeNull();
    expect(owner$.traffic).toMatchObject({ todayCents: 0, monthCents: 0, roasMonth: null });
    expect(owner$.logistics?.awaitingShipment).toBe(1);
    const seller$ = await asUser(db, seller.id, (tx) => executiveSummary(tx, org, new Set(ROLES.seller.permissions)));
    expect(seller$.finance).toBeNull(); expect(seller$.traffic).toBeNull();
  });
});
