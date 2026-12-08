import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { createCustomer, createOrganization, livePulse } from '@nutra/domain';
import { asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;

d('Pulso dos painéis ao vivo (Tempo real e modo TV)', () => {
  let db: Db; let org: string; let owner: { id: string; email: string }; let outsider: { id: string; email: string };
  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'pulso');
    outsider = await createUser(db, 'pulso-fora');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Pulso', slug: uniqueSlug('pulso') }));
  });
  afterAll(() => db.end());

  it('muda quando um número do painel muda e é negado para quem não é da empresa', async () => {
    const before = await asUser(db, owner.id, (tx) => livePulse(tx, org));
    expect(await asUser(db, owner.id, (tx) => livePulse(tx, org))).toBe(before);
    await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Cliente Pulso', tags: '' }));
    const after = await asUser(db, owner.id, (tx) => livePulse(tx, org));
    expect(after).not.toBe(before);
    await expect(asUser(db, outsider.id, (tx) => livePulse(tx, org))).rejects.toThrow();
  });
});
