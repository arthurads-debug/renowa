import { timingSafeEqual } from 'node:crypto';
import { syncAll } from '@/lib/ads';
import { adsEnv } from '@/lib/env';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/** Sincronização diária das contas de anúncio (Vercel Cron envia Authorization: Bearer CRON_SECRET). */
export async function GET(req: Request) {
  const secret = adsEnv().cronSecret;
  if (!secret) return new Response('Aguardando credenciais', { status: 503 });
  const got = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return new Response('unauthorized', { status: 401 });
  const r = await syncAll();
  return Response.json(r);
}
