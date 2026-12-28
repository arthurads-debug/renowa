import { ziveBase } from '@/lib/env';
import { serviceRun } from '@/lib/whatsapp';
import { syncZive } from '@/lib/zive-core';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/** Chamada a cada minuto pelo Supabase (migration 20261228000200). Sem segredo de propósito: o banco reserva cada empresa no máximo 1x por minuto. Devolve só contagens. */
export async function GET() {
  try { return Response.json(await syncZive(serviceRun, { base: ziveBase() })); } catch (e) {
    console.error('[cron zive]', (e as Error).message);
    return Response.json({ error: 'falha ao processar' }, { status: 500 });
  }
}
