import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { addMember, createOrganization, log123Save, quickOrder, saveProduct, trackingWatch } from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;

d('Aviso de pedido sem código de rastreio (Postgres real)', () => {
  let db: Db; let org: string; let p: string; let i = 0;
  let owner: { id: string; email: string }; let seller: { id: string; email: string };
  const address = { zip: '66035-000', street: 'Av. Teste', number: '100', district: 'Centro', city: 'Belém', state: 'pa' };
  const sell = async (at: string) => {
    const id = await asUser(db, seller.id, (tx) => quickOrder(tx, org, { name: 'Cliente', phone: `919900330${i++}`, ...address, discountCents: '0', shippingCents: '0', paymentMethod: 'pix', items: [{ productId: p, quantity: 1 }] }));
    await db.pool.query('update public.orders set confirmed_at = $2 where id = $1', [id, at]);
    return id;
  };
  const watch = (at: string) => asService(db, (tx) => trackingWatch(tx, new Date(at)));
  const notes = async (uid: string, id: string) => (await db.pool.query("select title, body from public.notifications where user_id = $1 and kind = 'logistics.tracking' and link = $2", [uid, `/pedidos/${id}`])).rows;

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'tw-dono'); seller = await createUser(db, 'tw-vend');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Rastreio', slug: uniqueSlug('tw') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    p = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'TW', name: 'Frasco', priceCents: '100,00', active: 'on' }));
  });
  afterAll(() => db.end());

  it('avisa no segundo dia útil, uma vez só, em horário comercial; com código ou sem 123log não avisa', async () => {
    const id = await sell('2030-03-08T23:00:00Z'); // sexta, 20h em Belém
    await watch('2030-03-12T15:00:00Z');
    expect(await notes(owner.id, id)).toEqual([]); // 123log desligada
    await asUser(db, owner.id, (tx) => log123Save(tx, org, 'chave-123log-rastreio'));
    const ok = await sell('2030-03-08T15:00:00Z');
    await db.pool.query("update public.orders set tracking_code = 'BR123456' where id = $1", [ok]);
    await watch('2030-03-11T15:00:00Z'); // segunda: um dia útil
    await watch('2030-03-12T08:00:00Z'); // terça, 5h
    expect(await notes(owner.id, id)).toEqual([]);
    await watch('2030-03-12T15:00:00Z'); await watch('2030-03-12T15:01:00Z');
    expect(await notes(owner.id, id)).toEqual([{ title: expect.stringMatching(/sem código de rastreio/), body: expect.stringContaining('ainda não foi enviado para a 123log') }]);
    expect(await notes(seller.id, id)).toHaveLength(1);
    expect(await notes(owner.id, ok)).toEqual([]);
    await expect(asUser(db, owner.id, (tx) => trackingWatch(tx))).rejects.toThrow();
  });
});
