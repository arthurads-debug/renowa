import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Db } from '@nutra/database';
import { acceptMyInvitations, addMember, createOrganization, inviteMember, listInvitations, listMembers, revokeInvitation } from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug } from '../support/db';

const d = hasDb() ? describe : describe.skip;

/** Cria a conta (auth.users → profile) com um e-mail escolhido, como faria o cadastro do Supabase. */
async function signUp(db: Db, email: string) {
  const { rows } = await asService(db, (tx) => tx.query<{ id: string }>('insert into auth.users (email) values ($1) returning id', [email]));
  return rows[0]!.id;
}

d('Convites para quem ainda não tem conta (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let manager: { id: string; email: string }; let org: string;
  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'conv-dono'); manager = await createUser(db, 'conv-adm');
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Convites', slug: uniqueSlug('cv') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: manager.email, role: 'admin' }));
  });
  afterAll(() => db.end());

  it('pessoa sem conta: convite pendente vira vínculo no primeiro acesso, com o cargo do convite', async () => {
    const email = `Nova-${randomUUID().slice(0, 6)}@Teste.local`;
    const r = await asUser(db, owner.id, (tx) => inviteMember(tx, org, { email, role: 'seller' }));
    expect(r.kind).toBe('invited');
    expect((await asUser(db, owner.id, (tx) => listInvitations(tx, org))).map((i) => i.email)).toContain(email.toLowerCase());
    await expect(asUser(db, owner.id, (tx) => inviteMember(tx, org, { email, role: 'seller' }))).rejects.toThrow(/convite pendente/);

    const uid = await signUp(db, email.toLowerCase());
    expect(await asUser(db, uid, (tx) => acceptMyInvitations(tx))).toBe(1);
    const m = (await asUser(db, owner.id, (tx) => listMembers(tx, org))).find((x) => x.userId === uid);
    expect(m?.role).toBe('seller');
    expect(await asUser(db, uid, (tx) => acceptMyInvitations(tx))).toBe(0); // idempotente
    expect(await asUser(db, owner.id, (tx) => listInvitations(tx, org))).toHaveLength(0);
  });

  it('pessoa com conta entra na hora; repetir dá conflito', async () => {
    const u = await createUser(db, 'conv-existe');
    expect((await asUser(db, owner.id, (tx) => inviteMember(tx, org, { email: u.email, role: 'analyst' }))).kind).toBe('member');
    await expect(asUser(db, owner.id, (tx) => inviteMember(tx, org, { email: u.email, role: 'analyst' }))).rejects.toThrow(/já é membro/);
  });

  it('anti-escalonamento: administrador não convida proprietário; sem permissão não convida', async () => {
    await expect(asUser(db, manager.id, (tx) => inviteMember(tx, org, { email: 'x-owner@teste.local', role: 'owner' }))).rejects.toThrow(/acima do seu/);
    const seller = await createUser(db, 'conv-vend');
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    await expect(asUser(db, seller.id, (tx) => inviteMember(tx, org, { email: 'x@teste.local', role: 'seller' }))).rejects.toThrow();
  });

  it('convite cancelado não dá acesso; ninguém cria vínculo para si sem convite', async () => {
    const email = `cancel-${randomUUID().slice(0, 6)}@teste.local`;
    const r = await asUser(db, owner.id, (tx) => inviteMember(tx, org, { email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => revokeInvitation(tx, org, r.id));
    const uid = await signUp(db, email);
    expect(await asUser(db, uid, (tx) => acceptMyInvitations(tx))).toBe(0);
    await expect(asUser(db, uid, (tx) => tx.query('insert into public.memberships (organization_id, user_id, role_key) values ($1, $2, $3)', [org, uid, 'seller']))).rejects.toThrow();
    await expect(asUser(db, uid, (tx) => tx.query('update public.invitations set revoked_at = null where id = $1', [r.id]))).rejects.toThrow();
  });
});
