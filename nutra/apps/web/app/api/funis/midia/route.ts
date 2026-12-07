import { addFunnelMedia, DomainError, funnelMediaType } from '@nutra/domain';
import { FUNNEL_MEDIA_MAX } from '@nutra/validation';
import { appContext, asCurrentUser } from '@/lib/session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Recebe um arquivo do editor de funil (áudio, imagem, vídeo ou PDF) e guarda no banco da organização. */
const ALLOWED = new Set(['renowa-theta.vercel.app']);

export async function POST(req: Request) {
  // só aceita envio vindo das próprias telas do Nutra
  const origin = req.headers.get('origin');
  if (origin) {
    let host = '';
    try { host = new URL(origin).host; } catch { /* inválido */ }
    if (host !== req.headers.get('host') && !ALLOWED.has(host)) return Response.json({ error: 'Origem não permitida.' }, { status: 403 });
  }
  const ctx = await appContext();
  if (!ctx.permissions.has('automations.manage')) return Response.json({ error: 'Sem permissão.' }, { status: 403 });
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > FUNNEL_MEDIA_MAX + 64 * 1024) return Response.json({ error: 'Arquivo maior que 4 MB. Diminua o tamanho e envie de novo.' }, { status: 413 });
  let file: File | null = null;
  try { const form = await req.formData(); const v = form.get('file'); file = v instanceof File ? v : null; } catch { /* corpo inválido */ }
  if (!file) return Response.json({ error: 'Escolha um arquivo.' }, { status: 400 });
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    const id = await asCurrentUser((tx, c) => addFunnelMedia(tx, c.org.organizationId, { name: file!.name, mime: file!.type, data }));
    const t = funnelMediaType(file.type, file.name)!;
    return Response.json({ id, kind: t.kind, voice: t.voice, fileName: file.name.slice(0, 200), sizeBytes: data.byteLength });
  } catch (e) {
    if (e instanceof DomainError) return Response.json({ error: e.message }, { status: 400 });
    console.error('[funnel media]', (e as Error).message);
    return Response.json({ error: 'Não foi possível guardar o arquivo. Tente de novo.' }, { status: 500 });
  }
}
