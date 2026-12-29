import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { addMember, createDemoOrganization, createOrganization, listActiveMembers, listMembers, myProfile, photoOf, saveMyProfile, setMemberStatus, setMemberWhatsapp, setMyPhoto } from '@nutra/domain';
import { allowOrgCreation, asService, asUser, createUser, hasDb, testDb, uniqueSlug } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const jpeg = (n = 500, fill = 7) => { const b = Buffer.alloc(n, fill); b.set([0xff, 0xd8, 0xff]); return b; };

d('Perfil de cada usuário (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let ana: { id: string; email: string }; let bia: { id: string; email: string }; let out: { id: string }; let org: string; let org2: string; let mBia: string;
  const sql = <T extends object>(q: string, p: unknown[] = []) => db.pool.query<T>(q, p).then((r) => r.rows);
  /** Conta com e-mail confirmado: incluir alguém na organização passa a exigir isso. */
  const person = async (l: string) => { const u = await createUser(db, l); await sql('update auth.users set email_confirmed_at = now() where id = $1', [u.id]); return u; };
  beforeAll(async () => {
    db = testDb(); owner = await person('perf-dono'); ana = await person('perf-ana'); bia = await person('perf-bia'); out = await person('perf-fora');
    for (const u of [owner, out]) await allowOrgCreation(db, u.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Perfis', slug: uniqueSlug('pf') }));
    org2 = await asUser(db, out.id, (tx) => createOrganization(tx, { name: 'Outra', slug: uniqueSlug('pg') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: ana.email, role: 'seller' }));
    mBia = await asUser(db, owner.id, (tx) => addMember(tx, org, { email: bia.email, role: 'seller' }));
  });
  afterAll(() => db.end());

  it('nome e WhatsApp: só o próprio, com auditoria; o e-mail não muda', async () => {
    await asUser(db, ana.id, (tx) => saveMyProfile(tx, org, { name: ' Ana \n Souza ', whatsapp: '(11) 98765-4321' }));
    expect(await asUser(db, ana.id, (tx) => myProfile(tx, org))).toEqual({ name: 'Ana Souza', photo: null, whatsapp: '5511987654321' });
    expect((await sql<{ email: string }>('select email from public.profiles where id = $1', [ana.id]))[0]!.email).toBe(ana.email);
    expect((await asUser(db, bia.id, (tx) => listActiveMembers(tx, org))).find((m) => m.userId === ana.id)?.name).toBe('Ana Souza');
    const log = await sql<{ before: unknown; after: unknown }>(`select before, after from public.audit_logs where action = 'profiles.name' and entity_id = $1`, [ana.id]);
    expect(log).toEqual([{ before: { full_name: null }, after: { full_name: 'Ana Souza' } }]);
    await asUser(db, ana.id, (tx) => saveMyProfile(tx, org, { name: 'Ana Souza', whatsapp: '' })); // sem mudança de nome: não repete na auditoria
    expect((await asUser(db, ana.id, (tx) => myProfile(tx, org))).whatsapp).toBeNull();
    expect(await sql(`select 1 from public.audit_logs where action = 'profiles.name' and entity_id = $1`, [ana.id])).toHaveLength(1);
  });

  it('nome ou WhatsApp inválido não muda nada', async () => {
    await asUser(db, bia.id, (tx) => saveMyProfile(tx, org, { name: 'Bia Lima', whatsapp: '11987650000' }));
    for (const bad of [{ name: 'B', whatsapp: '' }, { name: ' '.repeat(5), whatsapp: '' }, { name: 'x'.repeat(121), whatsapp: '' }, { name: 'Trocado', whatsapp: '123' }, { name: null, whatsapp: '' }]) {
      await expect(asUser(db, bia.id, (tx) => saveMyProfile(tx, org, bad))).rejects.toThrow();
    }
    await expect(asUser(db, bia.id, (tx) => tx.query('select public.set_my_name($1, $2)', [org, '\n \t a']))).rejects.toThrow(/2 a 120/);
    expect(await asUser(db, bia.id, (tx) => myProfile(tx, org))).toEqual({ name: 'Bia Lima', photo: null, whatsapp: '5511987650000' });
  });

  it('foto: troca a versão, aparece nas listas e some ao remover', async () => {
    const seen = async () => (await asUser(db, owner.id, (tx) => listMembers(tx, org))).find((m) => m.userId === ana.id)!.photo;
    await asUser(db, ana.id, (tx) => setMyPhoto(tx, org, jpeg()));
    const v1 = await seen(); expect(v1).toMatch(/^[0-9a-f]{16}$/);
    await asUser(db, ana.id, (tx) => setMyPhoto(tx, org, jpeg(600, 9)));
    const v2 = await seen(); expect(v2).toMatch(/^[0-9a-f]{16}$/); expect(v2).not.toBe(v1);
    expect((await asUser(db, bia.id, (tx) => listActiveMembers(tx, org))).find((m) => m.userId === ana.id)?.photo).toBe(v2);
    expect(await asUser(db, bia.id, (tx) => photoOf(tx, ana.id))).toEqual(jpeg(600, 9));
    const logs = await sql<{ t: string }>(`select to_jsonb(a)::text t from public.audit_logs a where action = 'profiles.photo' and entity_id = $1`, [ana.id]);
    expect(logs).toHaveLength(2); expect(Math.max(...logs.map((l) => l.t.length))).toBeLessThan(900); // sem a imagem
    await asUser(db, ana.id, (tx) => setMyPhoto(tx, org, null));
    expect(await seen()).toBeNull(); expect(await asUser(db, ana.id, (tx) => photoOf(tx, ana.id))).toBeNull();
    await asUser(db, ana.id, (tx) => setMyPhoto(tx, org, null)); // remover de novo não falha nem registra
    expect(await sql(`select 1 from public.audit_logs where action = 'profiles.photo_removed' and entity_id = $1`, [ana.id])).toHaveLength(1);
  });

  it('só JPEG de até 200 KB, no app e no banco', async () => {
    const html = Buffer.from('<script>alert(1)</script>'.padEnd(300));
    for (const bad of [html, jpeg(50), jpeg(200 * 1024 + 1), Buffer.alloc(0)]) {
      await expect(asUser(db, ana.id, (tx) => setMyPhoto(tx, org, bad))).rejects.toThrow(/imagem/);
      await expect(asUser(db, ana.id, (tx) => tx.query('select public.set_my_photo($1, $2)', [org, bad]))).rejects.toThrow(/JPEG/);
    }
    await asUser(db, ana.id, (tx) => setMyPhoto(tx, org, jpeg(200 * 1024)));
  });

  it('quem vê a foto: a própria pessoa e a equipe ativa; outra organização, demonstração e suspensos não', async () => {
    await asUser(db, bia.id, (tx) => setMyPhoto(tx, org, jpeg()));
    const sees = async (who: string) => (await asUser(db, who, (tx) => photoOf(tx, bia.id))) !== null;
    expect(await sees(bia.id)).toBe(true); expect(await sees(owner.id)).toBe(true); expect(await sees(ana.id)).toBe(true);
    expect(await sees(out.id)).toBe(false);
    const demo = await asUser(db, out.id, (tx) => createDemoOrganization(tx));
    await asUser(db, out.id, (tx) => addMember(tx, demo, { email: bia.email, role: 'seller' }));
    expect(await sees(out.id)).toBe(false);
    await asUser(db, owner.id, (tx) => setMemberStatus(tx, org, { membershipId: mBia, status: 'suspended' }));
    expect(await sees(ana.id)).toBe(false); expect(await sees(bia.id)).toBe(true);
    await expect(asUser(db, bia.id, (tx) => saveMyProfile(tx, org, { name: 'Bia Suspensa', whatsapp: '' }))).rejects.toThrow(/permissão/);
    await expect(asUser(db, bia.id, (tx) => setMyPhoto(tx, org, null))).rejects.toThrow(/permissão/);
    await asUser(db, owner.id, (tx) => setMemberStatus(tx, org, { membershipId: mBia, status: 'active' }));
    expect(await asUser(db, bia.id, (tx) => photoOf(tx, 'nao-e-uuid'))).toBeNull();
  });

  it('a lista só anuncia a foto que quem olha consegue abrir', async () => {
    await asUser(db, bia.id, (tx) => setMyPhoto(tx, org, jpeg()));
    const listed = async () => (await asUser(db, owner.id, (tx) => listMembers(tx, org))).find((m) => m.userId === bia.id)!.photo;
    expect(await listed()).not.toBeNull();
    await asUser(db, owner.id, (tx) => setMemberStatus(tx, org, { membershipId: mBia, status: 'suspended' }));
    expect(await listed()).toBeNull();
    await asUser(db, owner.id, (tx) => setMemberStatus(tx, org, { membershipId: mBia, status: 'active' }));
  });

  it('a organização de demonstração não serve de atalho para fugir da auditoria ou da suspensão', async () => {
    const demo = await asUser(db, bia.id, (tx) => createDemoOrganization(tx));
    const tryBoth = async () => {
      await expect(asUser(db, bia.id, (tx) => saveMyProfile(tx, demo, { name: 'Dono Falso', whatsapp: '' }))).rejects.toThrow(/troque para a sua organização/);
      await expect(asUser(db, bia.id, (tx) => setMyPhoto(tx, demo, jpeg(700)))).rejects.toThrow(/troque para a sua organização/);
    };
    await tryBoth();
    await asUser(db, owner.id, (tx) => setMemberStatus(tx, org, { membershipId: mBia, status: 'suspended' }));
    await tryBoth();
    await asUser(db, owner.id, (tx) => setMemberStatus(tx, org, { membershipId: mBia, status: 'active' }));
    // quem só tem a de demonstração edita normalmente
    const solo = await person('perf-solo'); const d2 = await asUser(db, solo.id, (tx) => createDemoOrganization(tx));
    await asUser(db, solo.id, (tx) => saveMyProfile(tx, d2, { name: 'Só Demonstração', whatsapp: '' }));
  });

  it('a pessoa e o proprietário salvando juntos não se bloqueiam', async () => {
    for (let i = 0; i < 25; i++) {
      await Promise.all([
        asUser(db, ana.id, (tx) => saveMyProfile(tx, org, { name: `Ana ${i} Souza`, whatsapp: '11987654321' })),
        asUser(db, owner.id, (tx) => setMemberWhatsapp(tx, org, { userId: ana.id, whatsapp: '11912345678' })),
      ]);
    }
  });

  it('ninguém escreve direto na tabela de fotos nem usa a organização dos outros', async () => {
    for (const q of [`insert into public.profile_photos (user_id, jpeg) values ('${ana.id}', '\\xffd8ff')`, `update public.profile_photos set updated_at = now()`, 'delete from public.profile_photos']) {
      await expect(asUser(db, bia.id, (tx) => tx.query(q))).rejects.toThrow(/permission denied/);
    }
    await expect(asUser(db, out.id, (tx) => tx.query('select public.set_my_name($1, $2)', [org, 'Intruso']))).rejects.toThrow(/sem permissão/);
    await expect(asUser(db, ana.id, (tx) => tx.query('select public.set_my_photo($1, null)', [org2]))).rejects.toThrow(/sem permissão/);
    await expect(asService(db, async (tx) => { await tx.query('set local role anon'); await tx.query('select public.set_my_name($1, $2)', [org, 'Anônimo']); })).rejects.toThrow(/permission denied/);
  });
});
