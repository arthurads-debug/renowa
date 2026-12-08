import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addAddress, addMember, createCustomer, createOrder, createOrganization, executiveSummary, geoPending, salesMap, saveProduct, transitionOrder,
} from '@nutra/domain';
import { businessDate, ROLES } from '@nutra/shared';
import { geocodePending, type ServiceRun } from '../../apps/web/lib/geo-core';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug } from '../support/db';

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
    return json(500, {});
  }) as typeof fetch;
}

d('Mapa de vendas e resumo executivo (Postgres real)', () => {
  let db: Db; let org: string; let owner: { id: string; email: string }; let seller: { id: string; email: string };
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
    owner = await createUser(db, 'map-owner'); seller = await createUser(db, 'map-seller');
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Mapa', slug: uniqueSlug('m') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    product = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'MAP-1', name: 'Produto mapa', priceCents: '100,00', costCents: '10', active: 'on' }));
    await order('01001000', 'São Paulo', 'SP', [['logistics', 'posted'], ['logistics', 'in_transit'], ['logistics', 'delivered']]);
    await order('01001000', 'São Paulo', 'SP', [['logistics', 'posted']]);
    await order('66010000', 'Belém', 'PA', [['logistics', 'posted'], ['logistics', 'in_transit'], ['logistics', 'delivered'], ['financial', 'frustrated']]);
    await order('68005999', 'Santarém', 'PA', [['logistics', 'posted']]);
    await order('11111111', 'Lugar Nenhum', 'PA', [['logistics', 'posted']]);
    await order('01001000', 'São Paulo', 'SP', []); // ainda não enviado: fora do mapa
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
    expect(m.totals).toMatchObject({ orders: 5, delivered: 1, transit: 3, frustrated: 1, located: 4, pending: 1 });
    const sp = m.points.find((p) => p.city === 'São Paulo')!;
    expect(sp).toMatchObject({ precision: 'cep', orders: 2, delivered: 1, transit: 1, frustrated: 0, state: 'SP' });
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

  it('o mapa exige permissão de relatórios e período válido', async () => {
    const day = businessDate();
    await expect(asUser(db, seller.id, (tx) => salesMap(tx, org, { from: day, to: day }))).rejects.toMatchObject({ code: 'forbidden' });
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
