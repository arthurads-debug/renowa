import { getDb, withService } from '@nutra/database';
import { focusCredentials, nfeFile } from '@nutra/domain';
import { appContext, asCurrentUser } from '@/lib/session';
import { fetchFocusFile } from '@/lib/focus-core';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * DANFE (PDF) ou XML de uma nota emitida pela Focus. Quem pede precisa enxergar a nota (RLS: invoices.manage ou finance.read);
 * só então o servidor busca o arquivo na Focus com o token da organização (o token nunca vai ao navegador).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response('não encontrado', { status: 404 });
  const xml = new URL(req.url).searchParams.get('xml') === '1';
  const ctx = await appContext();
  if (!ctx.permissions.has('invoices.manage') && !ctx.permissions.has('finance.read')) return new Response('sem permissão', { status: 403 });
  const org = ctx.org.organizationId;
  const nfe = await asCurrentUser((tx) => nfeFile(tx, org, id)).catch(() => null);
  const path = xml ? nfe?.xmlPath : nfe?.danfePath;
  if (!nfe || !path) return new Response('arquivo não disponível', { status: 404 });
  const cred = await withService(getDb(), (tx) => focusCredentials(tx, org));
  if (!cred || cred.environment !== nfe.environment) return new Response('Conecte a Focus NFe no mesmo ambiente da nota para baixar o arquivo.', { status: 409 });
  const res = await fetchFocusFile(nfe.environment, cred.token, path).catch(() => null);
  if (!res?.ok || !res.body) return new Response('A Focus não entregou o arquivo agora. Tente de novo em instantes.', { status: 502 });
  return new Response(res.body, {
    headers: {
      'content-type': xml ? 'application/xml; charset=utf-8' : 'application/pdf',
      'content-disposition': `${xml ? 'attachment' : 'inline'}; filename="nota-${nfe.ref}.${xml ? 'xml' : 'pdf'}"`,
      'cache-control': 'private, no-store',
    },
  });
}
