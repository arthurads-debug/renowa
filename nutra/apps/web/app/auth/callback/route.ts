import { NextResponse, type NextRequest } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase';
import { publicOrigin, safeNext } from '@/lib/env';

export const dynamic = 'force-dynamic';

// Tira a sessão do endereço (e do histórico) antes de enviá-la. Texto fixo: nada da URL entra no HTML.
const HASH_PAGE = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Entrando · Nutra</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#081510;color:#fff;font:16px system-ui,sans-serif"><p role="status">Abrindo seu acesso…</p><noscript>Ative o JavaScript para continuar.</noscript>
<script>
(async function () {
  var h = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search);
  var to = '/nutra/login?erro=link';
  try {
    if (h.get('access_token') && h.get('refresh_token')) {
      var r = await fetch(location.pathname + location.search, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ access_token: h.get('access_token'), refresh_token: h.get('refresh_token') }) });
      if (r.ok) to = (await r.json()).to;
    }
  } catch (e) { /* segue para o aviso de link inválido */ }
  location.replace(to);
})();
</script></body></html>`;

/**
 * Retorno dos links enviados pelo Supabase Auth (confirmação de cadastro e recuperação de senha).
 * Aceita o fluxo PKCE (?code=), o de token (?token_hash=&type=) e o implícito (sessão no # do endereço, que
 * só o navegador lê: a página abaixo a envia ao POST). Cria a sessão em cookie httpOnly e segue para `next`
 * (apenas caminhos internos).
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
  if (!code && !tokenHash && !sp.get('error')) {
    return new NextResponse(HASH_PAGE, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }
  const { error } = code
    ? await sb.auth.exchangeCodeForSession(code)
    : tokenHash && type ? await sb.auth.verifyOtp({ token_hash: tokenHash, type }) : { error: new Error('link incompleto') };
  if (error) return NextResponse.redirect(`${base}/login?erro=link`);
  return NextResponse.redirect(`${base}${next}`);
}

const session = z.object({ access_token: z.string().min(1).max(8192), refresh_token: z.string().min(1).max(1024) });

/** Recebe da página acima a sessão do link; o Supabase valida o token antes de virar cookie. */
export async function POST(req: NextRequest) {
  // Só a própria página do Nutra pode enviar (outro site não consegue trocar a sessão da pessoa)
  if (req.headers.get('origin') !== publicOrigin(req.headers)) return NextResponse.json({ ok: false }, { status: 403 });
  const p = session.safeParse(await req.json().catch(() => null));
  const sb = await supabaseServer();
  if (!p.success || !sb) return NextResponse.json({ ok: false }, { status: 400 });
  const { error } = await sb.auth.setSession(p.data);
  if (error) return NextResponse.json({ ok: false }, { status: 401 });
  return NextResponse.json({ to: `/nutra${safeNext(req.nextUrl.searchParams.get('next'))}` });
}
