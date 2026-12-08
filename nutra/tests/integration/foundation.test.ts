import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { ALL_PERMISSIONS, ROLE_KEYS, ROLES } from '@nutra/shared';
import {
  addMember, changeMemberRole, createOperation, createOrganization, DomainError, listAudit, listMembers,
  listIntegrations, monitoringSummary, myMemberships, myPermissions, setMemberStatus, updateOrganization, verifyAuditChain,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;

d('Fase 1 · organizações, RBAC, RLS e auditoria (Postgres real)', () => {
  let db: Db;
  let owner: { id: string; email: string };
  let other: { id: string; email: string };
  let seller: { id: string; email: string };
  let adminU: { id: string; email: string };
  let orgA: string; let orgB: string;

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'dono');
    await allowOrgCreation(db, owner.id);
    other = await createUser(db, 'outro');
    await allowOrgCreation(db, other.id);
    seller = await createUser(db, 'vend');
    adminU = await createUser(db, 'adm');
    orgA = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Nutra A', slug: uniqueSlug('a') }));
    orgB = await asUser(db, other.id, (tx) => createOrganization(tx, { name: 'Nutra B', slug: uniqueSlug('b') }));
    await asUser(db, owner.id, (tx) => addMember(tx, orgA, { email: seller.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, orgA, { email: adminU.email, role: 'admin' }));
  });
  afterAll(() => db.end());

  it('catálogo no banco é idêntico ao do código', async () => {
    const rows = await asService(db, (tx) => tx.query('select role_key, permission_key from public.role_permissions'));
    const fromDb = new Map<string, Set<string>>();
    for (const r of rows.rows) (fromDb.get(r.role_key) ?? fromDb.set(r.role_key, new Set()).get(r.role_key)!).add(r.permission_key);
    for (const k of ROLE_KEYS) expect([...(fromDb.get(k) ?? [])].sort()).toEqual([...new Set(ROLES[k].permissions)].sort());
    const perms = await asService(db, (tx) => tx.query('select key from public.permissions'));
    expect(perms.rows.map((r) => r.key).sort()).toEqual([...ALL_PERMISSIONS].sort());
  });

  it('criar organização torna o criador proprietário, com operação e integrações aguardando credenciais', async () => {
    const ms = await asUser(db, owner.id, myMemberships);
    expect(ms.find((m) => m.organizationId === orgA)?.role).toBe('owner');
    const integ = await asUser(db, owner.id, (tx) => listIntegrations(tx, orgA));
    expect(integ.length).toBe(6);
    expect(integ.every((i) => i.status === 'awaiting_credentials')).toBe(true);
  });

  it('isolamento entre organizações (RLS): ninguém vê dados de outra org', async () => {
    const seen = await asUser(db, other.id, (tx) => tx.query('select id from public.organizations'));
    expect(seen.rows.map((r) => r.id)).toEqual([orgB]);
    const ops = await asUser(db, other.id, (tx) => tx.query('select 1 from public.operations where organization_id = $1', [orgA]));
    expect(ops.rowCount).toBe(0);
    const audit = await asUser(db, other.id, (tx) => tx.query('select 1 from public.audit_logs where organization_id = $1', [orgA]));
    expect(audit.rowCount).toBe(0);
    await expect(asUser(db, other.id, (tx) => listMembers(tx, orgA))).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('RLS barra escrita direta mesmo sem passar pelo domínio', async () => {
    const r = await asUser(db, seller.id, (tx) => tx.query(`update public.organizations set name = 'hack' where id = $1`, [orgA]));
    expect(r.rowCount).toBe(0);
    await expect(asUser(db, seller.id, (tx) => tx.query('insert into public.memberships (organization_id, user_id, role_key) values ($1, $2, $3)', [orgA, other.id, 'owner'])))
      .rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => tx.query(`insert into public.outbox_events (event_type, aggregate_type, aggregate_id, payload, idempotency_key) values ('x','x','x','{}','x')`)))
      .rejects.toThrow(/permission denied/);
  });

  it('backend valida permissão: vendedor não gerencia membros nem configurações', async () => {
    await expect(asUser(db, seller.id, (tx) => addMember(tx, orgA, { email: other.email, role: 'seller' }))).rejects.toBeInstanceOf(DomainError);
    await expect(asUser(db, seller.id, (tx) => updateOrganization(tx, orgA, { name: 'X Y', timezone: 'America/Belem' }))).rejects.toMatchObject({ code: 'forbidden' });
    const perms = await asUser(db, seller.id, (tx) => myPermissions(tx, orgA));
    expect(perms.has('orders.create')).toBe(true);
    expect(perms.has('finance.read')).toBe(false);
  });

  it('administrador não consegue se promover nem promover alguém a proprietário', async () => {
    const members = await asUser(db, owner.id, (tx) => listMembers(tx, orgA));
    const sellerM = members.find((m) => m.userId === seller.id)!;
    const adminM = members.find((m) => m.userId === adminU.id)!;
    const ownerM = members.find((m) => m.userId === owner.id)!;
    await expect(asUser(db, adminU.id, (tx) => changeMemberRole(tx, orgA, { membershipId: sellerM.membershipId, role: 'owner' }))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(asUser(db, adminU.id, (tx) => changeMemberRole(tx, orgA, { membershipId: adminM.membershipId, role: 'owner' }))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(asUser(db, adminU.id, (tx) => setMemberStatus(tx, orgA, { membershipId: ownerM.membershipId, status: 'suspended' }))).rejects.toMatchObject({ code: 'forbidden' });
    await asUser(db, adminU.id, (tx) => changeMemberRole(tx, orgA, { membershipId: sellerM.membershipId, role: 'supervisor' }));
    await asUser(db, adminU.id, (tx) => changeMemberRole(tx, orgA, { membershipId: sellerM.membershipId, role: 'seller' }));
  });

  it('organização nunca fica sem proprietário ativo', async () => {
    const ownerM = (await asUser(db, owner.id, (tx) => listMembers(tx, orgA))).find((m) => m.userId === owner.id)!;
    // o próprio dono não pode alterar o próprio vínculo
    await expect(asUser(db, owner.id, (tx) => changeMemberRole(tx, orgA, { membershipId: ownerM.membershipId, role: 'admin' }))).rejects.toMatchObject({ code: 'forbidden' });
    // nem o sistema pode remover o último proprietário
    await expect(asService(db, (tx) => tx.query(`update public.memberships set status = 'suspended' where id = $1`, [ownerM.membershipId]))).rejects.toThrow(/proprietário/);
  });

  it('membro suspenso perde acesso imediatamente', async () => {
    const sellerM = (await asUser(db, owner.id, (tx) => listMembers(tx, orgA))).find((m) => m.userId === seller.id)!;
    await asUser(db, owner.id, (tx) => setMemberStatus(tx, orgA, { membershipId: sellerM.membershipId, status: 'suspended' }));
    const perms = await asUser(db, seller.id, (tx) => myPermissions(tx, orgA));
    expect(perms.size).toBe(0);
    const orgs = await asUser(db, seller.id, (tx) => tx.query('select 1 from public.organizations where id = $1', [orgA]));
    expect(orgs.rowCount).toBe(0);
    await asUser(db, owner.id, (tx) => setMemberStatus(tx, orgA, { membershipId: sellerM.membershipId, status: 'active' }));
  });

  it('toda mudança gera auditoria com ator e diff, e evento no outbox na mesma transação', async () => {
    await asUser(db, owner.id, (tx) => createOperation(tx, orgA, { name: 'Operação Norte', slug: uniqueSlug('norte') }));
    await asUser(db, owner.id, (tx) => updateOrganization(tx, orgA, { name: 'Nutra A Ltda', timezone: 'America/Belem' }));
    const log = await asUser(db, owner.id, (tx) => listAudit(tx, orgA, { limit: 100 }));
    const upd = log.find((l) => l.action === 'organizations.update')!;
    expect(upd.actorUserId).toBe(owner.id);
    expect((upd.before as { name: string }).name).toBe('Nutra A');
    expect((upd.after as { name: string }).name).toBe('Nutra A Ltda');
    expect(log.some((l) => l.action === 'operations.insert')).toBe(true);
    expect(log.some((l) => l.action === 'memberships.update')).toBe(true);
    const ev = await asService(db, (tx) => tx.query(`select event_type from public.outbox_events where organization_id = $1`, [orgA]));
    const types = ev.rows.map((r) => r.event_type);
    expect(types).toContain('organization.created');
    expect(types).toContain('organization.updated');
    expect(types).toContain('membership.created');
    expect(types).toContain('operation.created');
  });

  it('auditoria é imutável e a cadeia de hash é verificável', async () => {
    await expect(asService(db, (tx) => tx.query(`update public.audit_logs set action = 'x' where organization_id = $1`, [orgA]))).rejects.toThrow(/imutável/);
    await expect(asService(db, (tx) => tx.query(`delete from public.audit_logs where organization_id = $1`, [orgA]))).rejects.toThrow(/imutável/);
    await expect(asUser(db, owner.id, (tx) => tx.query(`insert into public.audit_logs (organization_id, action, entity_type, hash) values ($1, 'fake', 'x', 'x')`, [orgA]))).rejects.toThrow();
    const v = await asUser(db, owner.id, (tx) => verifyAuditChain(tx, orgA));
    expect(v.ok).toBe(true);
    expect(v.checked).toBeGreaterThan(5);
    // adulteração por superusuário (fora da aplicação) é detectada
    const c = await db.pool.connect();
    try {
      await c.query('alter table public.audit_logs disable trigger audit_logs_no_update');
      await c.query(`update public.audit_logs set action = 'adulterado' where id = (select min(id) from public.audit_logs where organization_id = $1)`, [orgA]);
      await c.query('alter table public.audit_logs enable trigger audit_logs_no_update');
    } finally { c.release(); }
    const broken = await asUser(db, owner.id, (tx) => verifyAuditChain(tx, orgA));
    expect(broken.ok).toBe(false);
    expect(broken.firstBrokenId).not.toBeNull();
    await expect(asUser(db, seller.id, (tx) => verifyAuditChain(tx, orgA))).rejects.toThrow(/permissão/);
  });

  it('integração não pode ser marcada conectada sem teste real registrado', async () => {
    await expect(asService(db, (tx) => tx.query(`update public.integration_connections set status = 'connected' where organization_id = $1 and provider = 'paylog'`, [orgA]))).rejects.toThrow(/check/);
  });

  it('monitoramento exige permissão e não expõe dados pessoais', async () => {
    const m = await asUser(db, owner.id, (tx) => monitoringSummary(tx, orgA));
    expect(m.outboxPending).toBeGreaterThan(0);
    expect(JSON.stringify(m)).not.toMatch(/@teste\.local/);
    await expect(asUser(db, seller.id, (tx) => monitoringSummary(tx, orgA))).rejects.toMatchObject({ code: 'forbidden' });
  });
});

const d2 = hasDb() ? describe : describe.skip;
d2('endurecimento', () => {
  it('papel anon não executa nenhuma RPC', async () => {
    const db = testDb();
    try {
      for (const fn of ['create_organization(text,text)', 'add_member_by_email(uuid,text,text)', 'audit_verify_chain(uuid)', 'my_permissions(uuid)', 'monitoring_summary(uuid)']) {
        const r = await asService(db, (tx) => tx.query(`select has_function_privilege('anon', 'public.${fn}', 'execute') as ok`));
        expect(r.rows[0].ok, fn).toBe(false);
      }
    } finally { await db.end(); }
  });
});
