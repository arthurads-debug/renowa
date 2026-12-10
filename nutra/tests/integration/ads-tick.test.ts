import { afterAll, beforeAll, expect, it, describe } from 'vitest';
import type { Db } from '@nutra/database';
import { adAccountsDiscovered, adSyncClaim, adSyncRelease, chooseAdAccounts, createOrganization, listAdAccounts, storeAdLogin, storeAdSync } from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());
const ago = (n: number) => { const x = new Date(`${today()}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - n); return x.toISOString().slice(0, 10); };

d('Importação a cada minuto: o banco reserva cada conta no máximo 1x por minuto (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let org: string; let acc: string;
  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'tick-dono');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Tick', slug: uniqueSlug('tick') }));
    const loginId = await asUser(db, owner.id, (tx) => storeAdLogin(tx, org, { provider: 'meta', externalUserId: '88', label: 'Dono', token: 'token-tick-teste', expiresAt: null }));
    await asUser(db, owner.id, (tx) => adAccountsDiscovered(tx, org, loginId, [{ id: 'act_88', name: 'Conta', currency: 'BRL', status: 'Ativa' }]));
    acc = (await asUser(db, owner.id, (tx) => listAdAccounts(tx, org)))[0]!.id;
    await asUser(db, owner.id, (tx) => chooseAdAccounts(tx, org, { loginId, accountIds: [acc] }));
  });
  afterAll(() => db.end());
  const mine = async () => (await asService(db, (tx) => adSyncClaim(tx, 100))).filter((c) => c.accountId === acc);

  it('reserva uma vez, não repete no mesmo minuto; falha solta; 30 dias a cada hora, hoje/ontem no resto', async () => {
    expect(await mine()).toEqual([{ organizationId: org, accountId: acc, full: true }]); // nunca importada: completa
    expect(await mine()).toEqual([]); // já reservada: outra chamada não pega
    await asService(db, (tx) => adSyncRelease(tx, acc));
    expect(await mine()).toHaveLength(1); // solta depois da falha: volta no próximo minuto

    // importação completa (30 dias) grava a hora e solta a reserva
    await asService(db, (tx) => storeAdSync(tx, org, acc, ago(29), today(), [
      { day: today(), campaignId: '1', campaignName: 'C', spendCents: 100, impressions: 10, clicks: 1, conversations: 2 }], 'BRL'));
    const row = async () => (await asService(db, (tx) => tx.query('select sync_started_at, last_full_sync_at, last_synced_at from public.ad_accounts where id = $1', [acc]))).rows[0];
    expect((await row()).sync_started_at).toBeNull();
    expect((await row()).last_full_sync_at).not.toBeNull();
    expect(await mine()).toEqual([]); // importada agora: espera o próximo minuto

    // um minuto depois: só hoje/ontem (a completa foi há menos de 1 hora)
    await asService(db, (tx) => tx.query("update public.ad_accounts set last_synced_at = now() - interval '61 seconds' where id = $1", [acc]));
    expect(await mine()).toEqual([{ organizationId: org, accountId: acc, full: false }]);
    // importação rápida não mexe na hora da completa
    const full = (await row()).last_full_sync_at;
    await asService(db, (tx) => storeAdSync(tx, org, acc, ago(1), today(), [], 'BRL'));
    expect((await row()).last_full_sync_at).toEqual(full);

    // passou 1 hora da completa: a próxima é completa de novo
    await asService(db, (tx) => tx.query("update public.ad_accounts set last_synced_at = now() - interval '61 seconds', last_full_sync_at = now() - interval '61 minutes' where id = $1", [acc]));
    expect(await mine()).toEqual([{ organizationId: org, accountId: acc, full: true }]);

    // ninguém de fora chama a reserva
    await expect(asUser(db, owner.id, (tx) => adSyncClaim(tx, 5))).rejects.toThrow();
  });
});
