import { runAlerts } from '@/lib/avisos-core';
import { serviceRun, userRun } from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/** Chamada a cada minuto pelo Supabase (migration 20261229000200). Sem segredo de propósito: cada aviso tem uma chave única no banco e sai uma vez só. Devolve só contagens. */
export async function GET() {
  try { return Response.json(await runAlerts(serviceRun, userRun)); } catch (e) {
    console.error('[cron avisos]', (e as Error).message);
    return Response.json({ error: 'falha ao processar' }, { status: 500 });
  }
}
