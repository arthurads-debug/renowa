import { timingSafeEqual } from 'node:crypto';
import { syncAll } from '@/lib/ads';
import { adsEnv } from '@/lib/env';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Rotina diária das contas de anúncio (Vercel Cron). Com CRON_SECRET, só aceita o cabeçalho
 * Authorization: Bearer CRON_SECRET. Sem ele, roda mas só importa contas paradas há mais de 6 horas
 * (chamadas repetidas não fazem nada) e não devolve dado nenhum além de contagens.
 */
export async function GET(req: Request) {
  const secret = adsEnv().cronSecret;
  if (secret) {
    const got = Buffer.from(req.headers.get('authorization') ?? '');
    const want = Buffer.from(`Bearer ${secret}`);
    if (got.length !== want.length || !timingSafeEqual(got, want)) return new Response('unauthorized', { status: 401 });
  }
  const r = await syncAll(secret ? 0 : 6);
  return Response.json(r);
}
