import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { createGoal, createOrganization, goalProgress } from '@nutra/domain';
import { asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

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
});
