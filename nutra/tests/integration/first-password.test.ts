import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { addMember, createDemoOrganization, createOrganization, firstPasswordPending, inviteMember, listAudit, setFirstPassword, setMemberStatus } from '@nutra/domain';
import { allowOrgCreation, asService, asUser, createUser, hasDb, testDb, uniqueSlug } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const PW = 'Senha çom ácento 1';

d('Primeira senha definida pelo proprietário (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let admin: { id: string; email: string }; let org: string;
  const sql = <T extends object>(q: string, p: unknown[]) => asService(db, (tx) => tx.query<T>(q, p)).then((r) => r.rows);
  /** Pessoa convidada que ainda não entrou: conta com e-mail confirmado, sem senha. */
  async function newcomer(role = 'seller', confirmed = true) {
    const u = await createUser(db, 'pri');
    if (confirmed) await sql('update auth.users set email_confirmed_at = now() where id = $1', [u.id]);
    const m = await asUser(db, owner.id, (tx) => addMember(tx, org, { email: u.email, role }));
    return { ...u, m };
  }
  const set = (by: string, membershipId: string, password = PW, o = org) => asUser(db, by, (tx) => setFirstPassword(tx, o, { membershipId, password }));
  const pending = (by: string, o = org) => asUser(db, by, (tx) => firstPasswordPending(tx, o));
  const hash = async (id: string) => (await sql<{ h: string | null }>('select encrypted_password as h from auth.users where id = $1', [id]))[0]!.h;

  beforeAll(async () => {
    db = testDb(); owner = await createUser(db, 'pri-dono'); admin = await createUser(db, 'pri-adm');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Senhas', slug: uniqueSlug('pw') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: admin.email, role: 'admin' }));
  });
  afterAll(() => db.end());

  it('define a senha de quem nunca entrou, em bcrypt, inclusive de outro proprietário; corrige até o primeiro acesso', async () => {
    const u = await newcomer('owner');
    expect((await pending(owner.id)).get(u.m)).toBe(false);
    await set(owner.id, u.m);
    const h = await hash(u.id);
    expect(h).toMatch(/^\$2a\$10\$.{53}$/);
    expect((await db.pool.query<{ ok: boolean }>('select extensions.crypt($1, $2) = $2 as ok', [PW, h])).rows[0]!.ok).toBe(true);
    expect((await pending(owner.id)).get(u.m)).toBe(true); // definida, aguardando o primeiro acesso
    await set(owner.id, u.m, 'corrigida-9');
    const h2 = await hash(u.id); expect(h2).not.toBe(h);
    await sql('update auth.users set last_sign_in_at = now() where id = $1', [u.id]); // entrou
    expect((await pending(owner.id)).has(u.m)).toBe(false);
    await expect(set(owner.id, u.m, 'outra-senha-9')).rejects.toThrow(/já tem acesso/);
    expect(await hash(u.id)).toBe(h2);
  });

  it('nunca troca a senha que a própria pessoa criou, mesmo sem ela ter entrado', async () => {
    const u = await newcomer();
    await sql(`update auth.users set encrypted_password = 'hash-da-pessoa' where id = $1`, [u.id]);
    await expect(set(owner.id, u.m)).rejects.toThrow(/já tem acesso/);
    const v = await newcomer(); await set(owner.id, v.m);
    await sql(`update auth.users set encrypted_password = 'hash-da-pessoa' where id = $1`, [v.id]);
    await expect(set(owner.id, v.m)).rejects.toThrow(/já tem acesso/);
    expect((await pending(owner.id)).has(v.m)).toBe(false);
  });

  it('fica na auditoria sem a senha nem o hash', async () => {
    const u = await newcomer(); await set(owner.id, u.m);
    const rows = await sql<{ actor_user_id: string; t: string }>(`select actor_user_id, to_jsonb(a)::text as t from public.audit_logs a where action = 'memberships.first_password' and entity_id = $1`, [u.m]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actor_user_id).toBe(owner.id);
    expect(rows[0]!.t).not.toContain(PW); expect(rows[0]!.t).not.toContain('$2a$');
    // aparece na tela de Auditoria, no filtro de vínculos, dizendo de quem é a senha
    const seen = await asUser(db, owner.id, (tx) => listAudit(tx, org, { entityType: 'memberships', action: 'memberships.first_password' }));
    expect(JSON.stringify(seen)).toContain(u.email);
  });

  it('administrador, vendedor e a própria pessoa não definem', async () => {
    const u = await newcomer(); const seller = await newcomer();
    for (const by of [admin.id, seller.id, u.id]) {
      await expect(set(by, u.m)).rejects.toThrow();
      await expect(asUser(db, by, (tx) => tx.query('select public.set_first_password($1, $2, $3)', [org, u.m, PW]))).rejects.toThrow(/só o proprietário/);
      expect((await pending(by)).size).toBe(0);
    }
    expect(await hash(u.id)).toBeNull();
  });

  it('nunca em conta já usada, com sessão, de outro serviço, sem e-mail confirmado ou suspensa', async () => {
    const cases: [string, RegExp][] = [
      ['update auth.users set last_sign_in_at = now() where id = $1', /já tem acesso/],
      ['insert into auth.sessions (user_id) values ($1)', /já tem acesso/],
      [`insert into auth.identities (user_id, provider) values ($1, 'google')`, /outro serviço/],
      ['update auth.users set is_sso_user = true where id = $1', /outro serviço/],
      ['update auth.users set email_confirmed_at = null where id = $1', /não foi confirmado/],
    ];
    for (const [q, msg] of cases) {
      const u = await newcomer(); await sql(q, [u.id]);
      expect((await pending(owner.id)).has(u.m)).toBe(false);
      await expect(set(owner.id, u.m)).rejects.toThrow(msg);
      expect(await hash(u.id)).toBeNull();
    }
    const s = await newcomer(); await asUser(db, owner.id, (tx) => setMemberStatus(tx, org, { membershipId: s.m, status: 'suspended' }));
    await expect(set(owner.id, s.m)).rejects.toThrow(/reative/);
  });

  it('ninguém toma a conta de uma organização por outra (real ou de demonstração)', async () => {
    const other = await createUser(db, 'pri-outro'); await allowOrgCreation(db, other.id);
    const org2 = await asUser(db, other.id, (tx) => createOrganization(tx, { name: 'Outra', slug: uniqueSlug('ot') }));
    const u = await newcomer('owner');
    await expect(set(other.id, u.m, PW, org2)).rejects.toThrow(/não encontrado/); // vínculo de outra organização
    await expect(set(other.id, u.m)).rejects.toThrow();
    // Demonstração: qualquer conta vira proprietária dela e pode adicionar o e-mail da pessoa
    const demo = await asUser(db, admin.id, (tx) => createDemoOrganization(tx));
    const dm = await asUser(db, admin.id, (tx) => addMember(tx, demo, { email: u.email, role: 'seller' }));
    await expect(set(admin.id, dm, PW, demo)).rejects.toThrow(/só o proprietário/);
    expect((await pending(admin.id, demo)).size).toBe(0);
    expect((await pending(owner.id)).has(u.m)).toBe(true); // e a demonstração não atrapalha o dono de verdade
    // Outra organização real: nenhum dos dois define
    const m2 = await asUser(db, other.id, (tx) => addMember(tx, org2, { email: u.email, role: 'seller' }));
    await expect(set(other.id, m2, PW, org2)).rejects.toThrow(/outra organização/);
    await expect(set(owner.id, u.m)).rejects.toThrow(/outra organização/);
    expect(await hash(u.id)).toBeNull();
    // Convite pendente em outra organização também bloqueia
    const w = await createUser(db, 'pri-conv'); await sql('update auth.users set email_confirmed_at = now() where id = $1', [w.id]);
    const mail = `X-${w.email}`;
    await asUser(db, other.id, (tx) => inviteMember(tx, org2, { email: mail, role: 'owner' }));
    await sql('update auth.users set email = $2 where id = $1', [w.id, mail]);
    const wm = await asUser(db, owner.id, (tx) => addMember(tx, org, { email: w.email, role: 'seller' }));
    await expect(set(owner.id, wm)).rejects.toThrow(/outra organização/);
  });

  it('entrou depois em outra organização real: a senha conhecida pelo proprietário deixa de valer', async () => {
    const other = await createUser(db, 'pri-dep'); await allowOrgCreation(db, other.id);
    const org2 = await asUser(db, other.id, (tx) => createOrganization(tx, { name: 'Depois', slug: uniqueSlug('dp') }));
    const enter = (id: string) => sql('with s as (insert into auth.sessions (user_id) values ($1)) update auth.users set last_sign_in_at = now() where id = $1', [id]);
    const sessions = async (id: string) => (await sql('select 1 from auth.sessions where user_id = $1', [id])).length;
    const u = await newcomer(); await set(owner.id, u.m); await enter(u.id);
    // demonstração não mexe
    const demo = await asUser(db, admin.id, (tx) => createDemoOrganization(tx));
    await asUser(db, admin.id, (tx) => addMember(tx, demo, { email: u.email, role: 'seller' }));
    expect(await hash(u.id)).toMatch(/^\$2a/); expect(await sessions(u.id)).toBe(1);
    await asUser(db, other.id, (tx) => inviteMember(tx, org2, { email: u.email, role: 'owner' }));
    expect(await hash(u.id)).toBe(''); expect(await sessions(u.id)).toBe(0);
    expect(JSON.stringify(await asUser(db, owner.id, (tx) => listAudit(tx, org, { action: 'memberships.first_password_cleared' })))).toContain(u.id);
    // trocar a senha por dentro da conta não escapa (pode ter sido quem a definiu)
    const v = await newcomer(); await set(owner.id, v.m); await enter(v.id);
    await sql(`update auth.users set encrypted_password = 'outro-hash' where id = $1`, [v.id]);
    await asUser(db, other.id, (tx) => inviteMember(tx, org2, { email: v.email, role: 'seller' }));
    expect(await hash(v.id)).toBe(''); expect(await sessions(v.id)).toBe(0);
    // acontece uma vez: a senha que ela cria depois fica
    await sql(`update auth.users set encrypted_password = 'senha-dela' where id = $1`, [v.id]);
    const org3 = await asUser(db, other.id, (tx) => createOrganization(tx, { name: 'Terceira', slug: uniqueSlug('te') }));
    await asUser(db, other.id, (tx) => inviteMember(tx, org3, { email: v.email, role: 'seller' }));
    expect(await hash(v.id)).toBe('senha-dela');
    // conta que nunca teve senha definida pelo proprietário não é tocada
    const z = await newcomer(); await sql(`update auth.users set encrypted_password = 'senha-dela' where id = $1`, [z.id]); await enter(z.id);
    await asUser(db, other.id, (tx) => inviteMember(tx, org2, { email: z.email, role: 'seller' }));
    expect(await hash(z.id)).toBe('senha-dela'); expect(await sessions(z.id)).toBe(1);
    // abrir a própria organização não derruba a pessoa
    const w = await newcomer('owner'); await set(owner.id, w.m); await enter(w.id);
    await asUser(db, w.id, (tx) => createOrganization(tx, { name: 'Dela', slug: uniqueSlug('de') }));
    expect(await sessions(w.id)).toBe(1);
  });

  it('ao mesmo tempo: definir a senha e entrar em outra organização nunca deixa a senha valendo nas duas', async () => {
    const other = await createUser(db, 'pri-jun'); await allowOrgCreation(db, other.id);
    const org2 = await asUser(db, other.id, (tx) => createOrganization(tx, { name: 'Juntas', slug: uniqueSlug('jt') }));
    for (let i = 0; i < 6; i++) {
      const u = await newcomer();
      const invite = () => asUser(db, other.id, (tx) => inviteMember(tx, org2, { email: u.email, role: 'owner' }));
      const [a, b] = i % 2 ? [invite(), set(owner.id, u.m)] : [set(owner.id, u.m), invite()];
      await Promise.allSettled([a, b]);
      expect((await hash(u.id)) || '').toBe('');
    }
  });

  it('equipe da plataforma: nem antes nem depois', async () => {
    const u = await newcomer();
    await db.pool.query('insert into private.platform_admins (user_id) values ($1)', [u.id]);
    await expect(set(owner.id, u.m)).rejects.toThrow(/equipe da plataforma/);
    const v = await newcomer(); await set(owner.id, v.m);
    await db.pool.query('insert into private.platform_admins (user_id) values ($1)', [v.id]);
    expect(await hash(v.id)).toBe('');
    await db.pool.query('delete from private.platform_admins where user_id = any($1)', [[u.id, v.id]]);
  });

  it('tamanho: 8 caracteres a 72 bytes, na tela e no banco', async () => {
    const u = await newcomer();
    for (const bad of ['curta12', 'á'.repeat(37), '']) {
      await expect(set(owner.id, u.m, bad)).rejects.toThrow(/8 a 72/);
      await expect(asUser(db, owner.id, (tx) => tx.query('select public.set_first_password($1, $2, $3)', [org, u.m, bad]))).rejects.toThrow(/8 a 72/);
    }
    await expect(set(owner.id, u.m, 'com-espaco ')).rejects.toThrow(/espaço/);
    await set(owner.id, u.m, 'á'.repeat(36));
  });

});
