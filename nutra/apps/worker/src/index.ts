/**
 * Worker do Nutra (processo separado do web).
 * - Relay do outbox → BullMQ (Redis)
 * - Consumidores idempotentes (automações)
 * - Heartbeat para a tela de Monitoramento
 * Requer DATABASE_URL e REDIS_URL. Sem elas, encerra com "Aguardando credenciais".
 */
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { getDb, MissingConfigError } from '@nutra/database';
import { bullPublisher, heartbeat, relayOnce, startConsumers, type Consumer } from '@nutra/events';
import { automationConsumer } from '@nutra/automation-engine';
import { whatsapp } from '@nutra/integrations';

const e = process.env;
const consumers: Consumer[] = [automationConsumer({
  whatsapp: e.WHATSAPP_ACCESS_TOKEN ? { token: e.WHATSAPP_ACCESS_TOKEN, version: whatsapp.WA_VERSION(e.WHATSAPP_API_VERSION), appId: e.META_APP_ID ?? null, appSecret: e.WHATSAPP_APP_SECRET ?? e.META_APP_SECRET ?? null } : null,
})];

async function main() {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) throw new MissingConfigError('REDIS_URL');
  const db = getDb();
  const connection = { url: redisUrl, maxRetriesPerRequest: null } as const;
  const workerId = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  const startedAt = new Date();
  const bus = bullPublisher(connection, consumers);
  const worker = startConsumers(db, connection, consumers);
  let stopping = false;

  const loop = async () => {
    while (!stopping) {
      try {
        const r = await relayOnce(db, bus.publish);
        if (r.published + r.failed === 0) await new Promise((res) => setTimeout(res, 1000));
      } catch (e) {
        console.error('[relay]', (e as Error).message);
        await new Promise((res) => setTimeout(res, 5000));
      }
    }
  };
  const hb = setInterval(() => heartbeat(db, workerId, 'outbox-relay', startedAt, { consumers: consumers.map((c) => c.name) }).catch((e) => console.error('[heartbeat]', e.message)), 30_000);
  await heartbeat(db, workerId, 'outbox-relay', startedAt);
  const stop = async () => { stopping = true; clearInterval(hb); await worker.close(); await bus.close(); await db.end(); process.exit(0); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  console.log(`[worker] ${workerId} iniciado`);
  await loop();
}

main().catch((e) => { console.error(e instanceof MissingConfigError ? `[worker] ${e.message}` : e); process.exit(1); });
