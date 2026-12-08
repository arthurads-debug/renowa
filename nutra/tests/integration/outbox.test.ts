import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import type { Db } from '@nutra/database';
import { createOrganization } from '@nutra/domain';
import { bullPublisher, consumeOnce, relayOnce, startConsumers, type DomainEvent } from '@nutra/events';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;

d('outbox transacional e consumidores idempotentes', () => {
  let db: Db;
  beforeAll(async () => {
    db = testDb();
    // isola este arquivo: marca pendências de outros testes como publicadas
    await asService(db, (tx) => tx.query('update public.outbox_events set published_at = now() where published_at is null'));
  });
  afterAll(() => db.end());

  it('rollback da transação não deixa evento órfão', async () => {
    const u = await createUser(db, 'rb');
    await allowOrgCreation(db, u.id);
    const slug = uniqueSlug('rb');
    await expect(asUser(db, u.id, async (tx) => { await createOrganization(tx, { name: 'Rollback', slug }); throw new Error('falha depois'); })).rejects.toThrow('falha depois');
    const r = await asService(db, (tx) => tx.query(`select 1 from public.outbox_events where payload->'after'->>'slug' = $1`, [slug]));
    expect(r.rowCount).toBe(0);
  });

  it('relay publica cada evento uma vez; falha reagenda com backoff', async () => {
    const u = await createUser(db, 'relay');
    await allowOrgCreation(db, u.id);
    await asUser(db, u.id, (tx) => createOrganization(tx, { name: 'Relay', slug: uniqueSlug('relay') }));
    const seen: DomainEvent[] = [];
    let fail = true;
    const first = await relayOnce(db, async (e) => { if (fail && e.type === 'organization.created') { fail = false; throw new Error('redis fora'); } seen.push(e); });
    expect(first.failed).toBe(1);
    const again = await relayOnce(db, async (e) => { seen.push(e); });
    expect(again.published + again.failed).toBe(0); // o que falhou está em backoff; o resto já foi
    await asService(db, (tx) => tx.query('update public.outbox_events set available_at = now() where published_at is null'));
    await relayOnce(db, async (e) => { seen.push(e); });
    const ids = seen.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(seen.some((e) => e.type === 'organization.created')).toBe(true);
    const pend = await asService(db, (tx) => tx.query('select count(*)::int n from public.outbox_events where published_at is null'));
    expect(pend.rows[0].n).toBe(0);
  });

  it('relays concorrentes não publicam o mesmo evento duas vezes', async () => {
    const u = await createUser(db, 'conc');
    await allowOrgCreation(db, u.id);
    for (let i = 0; i < 5; i++) await asUser(db, u.id, (tx) => createOrganization(tx, { name: `Conc ${i}`, slug: uniqueSlug('conc') }));
    const seen: string[] = [];
    const slow = async (e: DomainEvent) => { await new Promise((r) => setTimeout(r, 5)); seen.push(e.id); };
    await Promise.all([relayOnce(db, slow, 7), relayOnce(db, slow, 7), relayOnce(db, slow, 7), relayOnce(db, slow, 100)]);
    await relayOnce(db, slow);
    expect(seen.length).toBeGreaterThan(5);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('consumidor processa o mesmo evento só uma vez (entrega repetida)', async () => {
    const ev: DomainEvent = { id: crypto.randomUUID(), organizationId: null, type: 'teste.evento', version: 1, aggregateType: 't', aggregateId: '1', payload: {}, occurredAt: new Date().toISOString() };
    let effects = 0;
    const h = async () => { effects++; };
    const results = await Promise.all([consumeOnce(db, 'c1', ev, h), consumeOnce(db, 'c1', ev, h), consumeOnce(db, 'c1', ev, h)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(effects).toBe(1);
    expect(await consumeOnce(db, 'c2', ev, h)).toBe(true); // outro consumidor processa independente
  });

  it('falha no handler desfaz a marca de processado (permite retry)', async () => {
    const ev: DomainEvent = { id: crypto.randomUUID(), organizationId: null, type: 'teste.evento', version: 1, aggregateType: 't', aggregateId: '2', payload: {}, occurredAt: new Date().toISOString() };
    await expect(consumeOnce(db, 'c3', ev, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await consumeOnce(db, 'c3', ev, async () => {})).toBe(true);
  });
});

// BullMQ com Redis real (redis-server local), se disponível
const redisBin = ['/opt/homebrew/bin/redis-server', '/usr/local/bin/redis-server', '/usr/bin/redis-server'].find((p) => spawnSync(p, ['--version']).status === 0);
const dr = hasDb() && redisBin ? describe : describe.skip;

dr('fila BullMQ (Redis real): jobs deduplicados e reinício do worker sem duplicidade', () => {
  let db: Db; let redis: ChildProcess; let url: string;
  beforeAll(async () => {
    db = testDb();
    const port = 56000 + Math.floor(Math.random() * 3000);
    redis = spawn(redisBin!, ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
    url = `redis://127.0.0.1:${port}`;
    await new Promise((r) => setTimeout(r, 400));
  });
  afterAll(async () => { redis.kill(); await db.end(); });

  it('mesmo evento publicado 3 vezes e worker reiniciado → efeito único', async () => {
    const effects: string[] = [];
    const consumers = [{ name: 'contador', handles: () => true, handler: async (_tx: unknown, e: DomainEvent) => { effects.push(e.id); } }];
    const conn = { url, maxRetriesPerRequest: null };
    const bus = bullPublisher(conn, consumers);
    const ev: DomainEvent = { id: crypto.randomUUID(), organizationId: null, type: 'teste.bull', version: 1, aggregateType: 't', aggregateId: '1', payload: {}, occurredAt: new Date().toISOString() };
    await bus.publish(ev); await bus.publish(ev); await bus.publish(ev);
    let w = startConsumers(db, conn, consumers);
    await new Promise((r) => setTimeout(r, 1200));
    await w.close();
    // "reinício": novo worker, evento reenviado (ex.: relay caiu antes de marcar publicado)
    await bus.publish(ev);
    w = startConsumers(db, conn, consumers);
    await new Promise((r) => setTimeout(r, 800));
    await w.close(); await bus.close();
    expect(effects).toEqual([ev.id]);
  });
});
