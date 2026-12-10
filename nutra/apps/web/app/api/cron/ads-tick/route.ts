import { syncTick } from '@/lib/ads';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Chamada a cada minuto pelo Supabase (pg_cron + pg_net, migration 20261219000400). Sem segredo de propósito:
 * o banco reserva cada conta no máximo 1x por minuto, então chamar a mais não consulta a Meta de novo.
 * Devolve só contagens.
 */
export async function GET() {
  const r = await syncTick();
  return Response.json(r);
}
