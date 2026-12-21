import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { addMember, createOrganization, dailyPulseCheck, quickOrder, saveProduct } from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;

d('Placar do meio-dia e das 18h (Postgres real)', () => {
  let db: Db; let org: string;
  let owner: { id: string; email: string }; let seller: { id: string; email: string };
  const address = { zip: '66035-000', street: 'Av. Teste', number: '100', district: 'Centro', city: 'Belém', state: 'pa' };
  const pulses = async (uid: string) => (await db.pool.query(
    "select title, body, link from public.notifications where organization_id = $1 and user_id = $2 and kind = 'pulse.daily' order by created_at, title", [org, uid])).rows;

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'pulse-dono'); seller = await createUser(db, 'pulse-vend');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Placar', slug: uniqueSlug('placar') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    await db.pool.query("update public.profiles set full_name = 'Ana Teste' where id = $1", [seller.id]);
    const p = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'PL', name: 'Frasco', priceCents: '150,00', active: 'on' }));
    for (const [i, cents] of [['1', '300,00'], ['2', '200,00']] as const) {
      const id = await asUser(db, seller.id, (tx) => quickOrder(tx, org, { name: 'Cliente', phone: `919900120${i}`, ...address, discountCents: '0', shippingCents: '0',
        paymentMethod: 'pix', items: [{ productId: p, quantity: 2 }], agreedCents: cents }));
      // vendido às 10h de Belém (13h UTC) do dia do teste
      await db.pool.query("update public.orders set confirmed_at = '2030-03-10 13:00Z' where id = $1", [id]);
    }
  });
  afterAll(() => db.end());

  it('meio-dia: gestão recebe o placar da empresa e a vendedora o próprio, uma vez só e só na janela do horário', async () => {
    await asService(db, (tx) => dailyPulseCheck(tx, new Date('2030-03-10T14:59:00Z'))); // 11h59: nada
    expect(await pulses(owner.id)).toEqual([]);
    await asService(db, (tx) => dailyPulseCheck(tx, new Date('2030-03-10T15:00:00Z'))); // 12h em ponto
    const [o] = await pulses(owner.id);
    expect(o).toMatchObject({ title: '☀️ Meio-dia · R$ 500,00', link: '/' });
    expect(o.body).toMatch(/R\$ 500,00|2 pedidos/);
    const [s] = await pulses(seller.id);
    expect(s).toMatchObject({ title: '☀️ Meio-dia · R$ 500,00', link: '/vendedor' });
    expect(s.body).toContain('Ana');
    // de novo no mesmo horário: não repete
    await asService(db, (tx) => dailyPulseCheck(tx, new Date('2030-03-10T15:10:00Z')));
    expect(await pulses(owner.id)).toHaveLength(1);
    // 12h40: fora da janela (rotina parada não manda aviso velho)
    await db.pool.query('delete from public.daily_pulses where organization_id = $1', [org]);
    await asService(db, (tx) => dailyPulseCheck(tx, new Date('2030-03-10T15:40:00Z')));
    expect(await pulses(owner.id)).toHaveLength(1);
  });

  it('18h com meta do dia: mostra quanto falta; outra pessoa não chama a rotina', async () => {
    await db.pool.query("insert into public.goals (organization_id, name, metric, target, period_start, period_end, recurrence) values ($1, 'Meta do dia', 'orders_confirmed_count', 10, '2030-01-01', '2030-12-31', 'daily')", [org]);
    await asService(db, (tx) => dailyPulseCheck(tx, new Date('2030-03-10T21:01:00Z')));
    const all = await pulses(owner.id);
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ title: '🌇 18h · R$ 500,00' });
    expect(all[1].body).toContain('Meta do dia: 2 de 10 pedidos.');
    await expect(asUser(db, owner.id, (tx) => dailyPulseCheck(tx))).rejects.toThrow();
  });
});
