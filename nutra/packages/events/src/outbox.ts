import type { Db, Tx } from '@nutra/database';
import { withService } from '@nutra/database';
import type { DomainEvent } from './catalog';

export type Publisher = (e: DomainEvent) => Promise<void>;

/** Grava evento no outbox NA MESMA transação da mudança de estado. */
export async function enqueue(tx: Tx, e: Omit<DomainEvent, 'id' | 'occurredAt' | 'version'> & { idempotencyKey: string; version?: number }): Promise<void> {
  await tx.query(
    `insert into public.outbox_events (organization_id, event_type, event_version, aggregate_type, aggregate_id, payload, idempotency_key)
     values ($1, $2, $3, $4, $5, $6, $7) on conflict (idempotency_key) do nothing`,
    [e.organizationId, e.type, e.version ?? 1, e.aggregateType, e.aggregateId, e.payload, e.idempotencyKey]);
}

const backoffSeconds = (attempt: number) => Math.min(3600, 2 ** attempt * 5);

/**
 * Publica um lote de eventos pendentes. Seguro com vários relays em paralelo
 * (FOR UPDATE SKIP LOCKED). Entrega "pelo menos uma vez": consumidores DEVEM ser idempotentes.
 */
export async function relayOnce(db: Db, publish: Publisher, batch = 100): Promise<{ published: number; failed: number }> {
  return withService(db, async (tx) => {
    const { rows } = await tx.query(
      `select id, organization_id, event_type, event_version, aggregate_type, aggregate_id, payload, occurred_at, attempts
         from public.outbox_events
        where published_at is null and available_at <= now()
        order by occurred_at, id
        for update skip locked
        limit $1`, [batch]);
    let published = 0; let failed = 0;
    for (const r of rows) {
      const ev: DomainEvent = { id: r.id, organizationId: r.organization_id, type: r.event_type, version: r.event_version, aggregateType: r.aggregate_type, aggregateId: r.aggregate_id, payload: r.payload, occurredAt: new Date(r.occurred_at).toISOString() };
      try {
        await publish(ev);
        await tx.query('update public.outbox_events set published_at = now(), attempts = attempts + 1, last_error = null where id = $1', [r.id]);
        published++;
      } catch (err) {
        await tx.query(`update public.outbox_events set attempts = attempts + 1, last_error = $2, available_at = now() + make_interval(secs => $3) where id = $1`,
          [r.id, String((err as Error).message).slice(0, 2000), backoffSeconds(r.attempts + 1)]);
        failed++;
      }
    }
    return { published, failed };
  });
}

export type Handler = (tx: Tx, e: DomainEvent) => Promise<void>;

/**
 * Processa um evento exatamente uma vez por consumidor: o registro em
 * processed_events e os efeitos do handler são gravados na mesma transação.
 * Retorna false se o evento já tinha sido processado (duplicata).
 */
export async function consumeOnce(db: Db, consumer: string, e: DomainEvent, handler: Handler): Promise<boolean> {
  return withService(db, async (tx) => {
    const ins = await tx.query('insert into public.processed_events (consumer, event_id) values ($1, $2) on conflict do nothing', [consumer, e.id]);
    if (ins.rowCount === 0) return false;
    await handler(tx, e);
    return true;
  });
}

export async function deadLetter(db: Db, consumer: string, e: DomainEvent, error: string, attempts: number): Promise<void> {
  await withService(db, (tx) => tx.query(
    `insert into public.dead_letter_events (consumer, event_id, event_type, payload, error, attempts) values ($1, $2, $3, $4, $5, $6)
     on conflict (consumer, event_id) do update set error = excluded.error, attempts = excluded.attempts, failed_at = now()`,
    [consumer, e.id, e.type, e, error.slice(0, 4000), attempts]));
}

export async function heartbeat(db: Db, workerId: string, kind: string, startedAt: Date, info: Record<string, unknown> = {}): Promise<void> {
  await withService(db, (tx) => tx.query(
    `insert into public.worker_heartbeats (worker_id, kind, started_at, last_seen_at, info) values ($1, $2, $3, now(), $4)
     on conflict (worker_id) do update set last_seen_at = now(), info = excluded.info`, [workerId, kind, startedAt, info]));
}

/** Consumidor executado no próprio processo (sem Redis). Mesmo formato do Consumer do bus. */
export interface InlineConsumer { name: string; handles: (type: string) => boolean; handler: Handler }

/**
 * Processamento sem Redis: publica os eventos pendentes chamando os consumidores na hora
 * (cada um com consumeOnce). Usado pela rota /api/cron/outbox, chamada a cada minuto pelo Supabase.
 * Se um consumidor falhar, o evento volta para a fila com espera crescente.
 */
export async function drainOnce(db: Db, consumers: InlineConsumer[], batch = 50): Promise<{ published: number; failed: number }> {
  return relayOnce(db, async (e) => {
    for (const c of consumers.filter((c) => c.handles(e.type))) await consumeOnce(db, c.name, e, c.handler);
  }, batch);
}
