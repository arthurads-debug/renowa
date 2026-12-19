import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { addMember, createCustomer, createGoal, createOrganization, goalProgress, saveTeamTargets } from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;

d('Meta da equipe que se repete todo dia (modo TV)', () => {
  let db: Db; let org: string; let owner: { id: string; email: string };
  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'meta-dia');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Meta diária', slug: uniqueSlug('metadia') }));
  });
  afterAll(() => db.end());

  it('grava a repetição diária e devolve o progresso; sem repetição continua "none"; valor inválido recusado', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const first = `${today.slice(0, 8)}01`;
    const last = `${today.slice(0, 8)}28` < today ? today : `${today.slice(0, 8)}28`;
    await asUser(db, owner.id, (tx) => createGoal(tx, org, { name: 'Meta do dia', metric: 'orders_confirmed_count', target: '10', periodStart: first, periodEnd: last, recurrence: 'daily' }));
    await asUser(db, owner.id, (tx) => createGoal(tx, org, { name: 'Campanha', metric: 'orders_confirmed_count', target: '200', periodStart: first, periodEnd: last }));
    const goals = await asUser(db, owner.id, (tx) => goalProgress(tx, org));
    expect(goals.find((g) => g.name === 'Meta do dia')).toMatchObject({ recurrence: 'daily', target: 10, actual: 0, userId: null });
    expect(goals.find((g) => g.name === 'Campanha')).toMatchObject({ recurrence: 'none', target: 200 });
    await expect(asUser(db, owner.id, (tx) => createGoal(tx, org, { name: 'X1', metric: 'orders_confirmed_count', target: '5', periodStart: first, periodEnd: last, recurrence: 'weekly' }))).rejects.toThrow();
  });

  it('meta criada hoje conta a semana e o mês inteiros, não só a partir da criação', async () => {
    const o2 = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Meta no meio do mês', slug: uniqueSlug('metameio') }));
    const now = (await asService(db, (tx) => tx.query(`select d::text as today, date_trunc('week', d)::date::text as mon, date_trunc('month', d)::date::text as first
      from (select (now() at time zone 'America/Belem')::date as d) x`))).rows[0] as { today: string; mon: string; first: string };
    const cust = await asUser(db, owner.id, (tx) => createCustomer(tx, o2, { name: 'Cliente', phone: '91990001234' }));
    const before = (s: string) => new Date(Date.parse(`${s}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const days = [now.today, now.mon, now.first, before(now.mon), before(now.first)];
    await asService(db, async (tx) => { for (const [i, x] of days.entries()) await tx.query(`insert into public.orders (organization_id, number, customer_id, subtotal_cents, total_cents, commercial_status, confirmed_at)
      values ($1, $2, $3, 1000, 1000, 'confirmed', ($4::date + time '00:00:01') at time zone 'America/Belem')`, [o2, 9000 + i, cust, x]); });
    await asUser(db, owner.id, (tx) => saveTeamTargets(tx, o2, { daily: '10', weekly: '60', monthlyMetric: 'orders_confirmed_count', monthly: '220' }));
    const g = await asUser(db, owner.id, (tx) => goalProgress(tx, o2));
    const n = (from: string) => days.filter((x) => x >= from && x <= now.today).length;
    expect(Object.fromEntries(g.map((x) => [x.recurrence, x.actual]))).toEqual({ daily: n(now.today), weekly: n(now.mon), monthly: n(now.first) });
  });

  it('metas da equipe do dia, da semana e do mês: cria, atualiza sem repetir, encerra; vendedor não mexe', async () => {
    const seller = await createUser(db, 'meta-vend');
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    const team = async () => (await asUser(db, owner.id, (tx) => goalProgress(tx, org))).filter((g) => !g.userId && g.recurrence !== 'none');
    const count = async (r: string) => (await asService(db, (tx) => tx.query(
      "select count(*)::int n from public.goals where organization_id = $1 and user_id is null and recurrence = $2 and (now() at time zone 'America/Belem')::date between period_start and period_end", [org, r]))).rows[0].n;

    // a "Meta do dia" criada no teste anterior é a que vale hoje: salvar atualiza ela
    await asUser(db, owner.id, (tx) => saveTeamTargets(tx, org, {
      dailyMetric: 'orders_confirmed_count', daily: '12', weeklyMetric: 'orders_confirmed_count', weekly: '70', monthlyMetric: 'orders_confirmed_cents', monthly: '250.000,00' }));
    let t = await team();
    expect(t.find((g) => g.recurrence === 'daily')).toMatchObject({ name: 'Meta do dia', target: 12, metric: 'orders_confirmed_count' });
    expect(t.find((g) => g.recurrence === 'weekly')).toMatchObject({ name: 'Meta da semana', target: 70, actual: 0 });
    expect(t.find((g) => g.recurrence === 'monthly')).toMatchObject({ name: 'Meta do mês', target: 25000000, metric: 'orders_confirmed_cents' });
    expect([await count('daily'), await count('weekly'), await count('monthly')]).toEqual([1, 1, 1]);

    // salvar de novo atualiza, não duplica; vazio tira a meta da semana
    await asUser(db, owner.id, (tx) => saveTeamTargets(tx, org, {
      dailyMetric: 'orders_confirmed_count', daily: '15', weeklyMetric: 'orders_confirmed_count', weekly: '', monthlyMetric: 'orders_confirmed_cents', monthly: '300.000,00' }));
    t = await team();
    expect(t.find((g) => g.recurrence === 'daily')?.target).toBe(15);
    expect(t.find((g) => g.recurrence === 'monthly')?.target).toBe(30000000);
    expect([await count('daily'), await count('weekly'), await count('monthly')]).toEqual([1, 0, 1]);

    await expect(asUser(db, seller.id, (tx) => saveTeamTargets(tx, org, { dailyMetric: 'orders_confirmed_count', daily: '1' }))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(asUser(db, owner.id, (tx) => saveTeamTargets(tx, org, { dailyMetric: 'orders_confirmed_count', daily: 'abc' }))).rejects.toThrow();
  });
});
