import { NextResponse, type NextRequest } from 'next/server';
import { getDb, withUser } from '@nutra/database';
import { photoOf } from '@nutra/domain';
import { currentUser } from '@/lib/session';

export const dynamic = 'force-dynamic';

/** Foto de perfil: só para quem está logado e trabalha com a pessoa (RLS). `?v=` muda a cada foto nova, então o navegador pode guardar. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new NextResponse(null, { status: 401 });
  const { id } = await params;
  const jpeg = await withUser(getDb(), user.id, (tx) => photoOf(tx, id));
  if (!jpeg) return new NextResponse(null, { status: 404, headers: { 'cache-control': 'no-store' } });
  return new NextResponse(new Uint8Array(jpeg), { headers: {
    'content-type': 'image/jpeg', 'content-disposition': 'inline',
    'cache-control': req.nextUrl.searchParams.has('v') ? 'private, max-age=604800, immutable' : 'private, no-store',
  } });
}
