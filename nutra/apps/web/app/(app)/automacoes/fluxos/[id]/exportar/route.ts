import { exportFlow } from '@nutra/domain';
import { asCurrentUser, requirePermission } from '@/lib/session';

export const dynamic = 'force-dynamic';

/** Baixa o fluxo (rascunho) como arquivo nutra.flow.v1 — sem credenciais nem webhooks. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission('automations.read');
  try {
    const data = await asCurrentUser((tx) => exportFlow(tx, ctx.org.organizationId, id));
    const file = `${data.name.normalize('NFD').replace(/[^\w-]+/g, '-').replace(/-+/g, '-').slice(0, 60) || 'fluxo'}.nutra-flow.json`;
    return new Response(JSON.stringify(data, null, 2), { headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${file}"`, 'cache-control': 'no-store' } });
  } catch {
    return new Response('Fluxo não encontrado.', { status: 404 });
  }
}
