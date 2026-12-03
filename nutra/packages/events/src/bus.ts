import { Queue, Worker, type ConnectionOptions, type Job } from 'bullmq';
import type { Db } from '@nutra/database';
import type { DomainEvent } from './catalog';
import { consumeOnce, deadLetter, type Handler, type Publisher } from './outbox';

export const EVENTS_QUEUE = 'nutra-domain-events';
const ATTEMPTS = 8;

export interface Consumer { name: string; handles: (type: string) => boolean; handler: Handler }

/** Publicador BullMQ: jobId = id do evento ⇒ republicar o mesmo evento não duplica o job. */
export function bullPublisher(connection: ConnectionOptions, consumers: Consumer[]): { publish: Publisher; close(): Promise<void> } {
  const queue = new Queue(EVENTS_QUEUE, { connection });
  return {
    async publish(e) {
      // Um job por consumidor interessado: falhas e retries são isolados por consumidor.
      for (const c of consumers.filter((c) => c.handles(e.type))) {
        await queue.add(c.name, e, { jobId: `${c.name}__${e.id}`, attempts: ATTEMPTS, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: 1000, removeOnFail: false });
      }
    },
    close: () => queue.close(),
  };
}

export function startConsumers(db: Db, connection: ConnectionOptions, consumers: Consumer[], concurrency = 5): Worker {
  const byName = new Map(consumers.map((c) => [c.name, c]));
  const worker = new Worker(EVENTS_QUEUE, async (job: Job<DomainEvent>) => {
    const c = byName.get(job.name);
    if (!c) throw new Error(`consumidor desconhecido: ${job.name}`);
    await consumeOnce(db, c.name, job.data, c.handler);
  }, { connection, concurrency });
  worker.on('failed', (job, err) => {
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) void deadLetter(db, job.name, job.data, err.message, job.attemptsMade);
  });
  return worker;
}

