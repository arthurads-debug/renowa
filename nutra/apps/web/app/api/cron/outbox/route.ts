import { getDb } from '@nutra/database';
import { heartbeat } from '@nutra/events/outbox';
import { drainEvents } from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

const STARTED = new Date();

/**
 * Processa os eventos pendentes (automações). Chamado a cada minuto pelo Supabase (pg_cron + pg_net) e
 * uma vez por dia pela Vercel. Só trabalha o que está na fila e é idempotente: chamadas extras não duplicam nada,
 * e a resposta traz apenas contagens.
 */
export async function GET() {
  try {
    const r = await drainEvents();
    await heartbeat(getDb(), 'vercel:outbox', 'outbox-relay', STARTED, { mode: 'inline', ...r }).catch(() => undefined);
    return Response.json(r);
  } catch (e) {
    console.error('[cron outbox]', (e as Error).message);
    return Response.json({ error: 'falha ao processar' }, { status: 500 });
  }
}
