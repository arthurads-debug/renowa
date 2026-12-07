import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';

const PUBLIC = ['/login', '/aguardando-credenciais', '/recuperar-senha', '/auth/callback'];
const LEGAL = ['/privacidade', '/exclusao-de-dados'];

// Em produção o Nutra é servido pelo rewrite de renowa-theta.vercel.app/nutra, mas req.url traz o host
// interno do projeto (nutra-ashen.vercel.app). NUTRA_PUBLIC_URL (não secreta) fixa o domínio público;
// sem ela (dev, testes) usa a origem da própria requisição. O middleware do Next exige URL absoluta.
function redirectTo(req: NextRequest, path: string) {
  const base = process.env.NUTRA_PUBLIC_URL || req.nextUrl.origin;
  return NextResponse.redirect(new URL(`/nutra${path}`, base));
}

export async function middleware(req: NextRequest) {
  const url = process.env.NUTRA_SUPABASE_URL; const key = process.env.NUTRA_SUPABASE_ANON_KEY;
  const path = req.nextUrl.pathname;
  // Webhooks: assinatura do provedor. Cron: Authorization com CRON_SECRET (conferido na rota)
  if (path.startsWith('/api/webhooks/') || path.startsWith('/api/cron/')) return NextResponse.next();
  // Páginas legais (exigidas pela Meta/Google): públicas, sem login e sem banco
  if (LEGAL.includes(path)) return NextResponse.next();
  if (!url || !key || !process.env.DATABASE_URL) {
    if (path === '/aguardando-credenciais') return NextResponse.next();
    return redirectTo(req, '/aguardando-credenciais');
  }
  let res = NextResponse.next({ request: req });
  const sb = createServerClient(url, key, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        for (const c of list) req.cookies.set(c.name, c.value);
        res = NextResponse.next({ request: req });
        for (const c of list) res.cookies.set(c.name, c.value, { ...c.options, httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/nutra' });
      },
    },
  });
  const { data } = await sb.auth.getUser();
  if (!data.user && !PUBLIC.includes(path)) return redirectTo(req, '/login');
  return res;
}

// sw.js, manifesto e ícones do app ficam fora do login (o navegador os busca sem sessão)
export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg|sw.js|manifest.webmanifest|pwa-icon/).*)'] };
