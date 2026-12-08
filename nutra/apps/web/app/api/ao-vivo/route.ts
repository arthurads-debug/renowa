import { livePulse } from '@nutra/domain';
import { appContext, asCurrentUser } from '@/lib/session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Pulso dos painéis ao vivo (Tempo real e modo TV): a tela só recarrega quando o valor muda. */
export async function GET() {
  const ctx = await appContext();
  if (!ctx.permissions.has('realtime.read') && !ctx.permissions.has('realtime.tv')) return Response.json({ error: 'Sem permissão.' }, { status: 403 });
  const v = await asCurrentUser((tx, c) => livePulse(tx, c.org.organizationId));
  return Response.json({ v }, { headers: { 'Cache-Control': 'no-store' } });
}
