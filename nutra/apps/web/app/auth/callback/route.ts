import { NextResponse, type NextRequest } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { supabaseServer } from '@/lib/supabase';
import { publicOrigin, safeNext } from '@/lib/env';

export const dynamic = 'force-dynamic';

/**
 * Retorno dos links enviados pelo Supabase Auth (confirmação de cadastro e recuperação de senha).
 * Aceita o fluxo PKCE (?code=) e o de token (?token_hash=&type=). Cria a sessão em cookie httpOnly
 * e segue para `next` (apenas caminhos internos).
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const base = `${publicOrigin(req.headers)}/nutra`;
  const next = safeNext(sp.get('next'));
  const sb = await supabaseServer();
  if (!sb) return NextResponse.redirect(`${base}/aguardando-credenciais`);
  const code = sp.get('code');
  const tokenHash = sp.get('token_hash');
  const type = sp.get('type') as EmailOtpType | null;
  const { error } = code
    ? await sb.auth.exchangeCodeForSession(code)
    : tokenHash && type ? await sb.auth.verifyOtp({ token_hash: tokenHash, type }) : { error: new Error('link incompleto') };
  if (error) return NextResponse.redirect(`${base}/login?erro=link`);
  return NextResponse.redirect(`${base}${next}`);
}
