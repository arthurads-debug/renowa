import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';

const PUBLIC = ['/login', '/aguardando-credenciais'];

export async function middleware(req: NextRequest) {
  const url = process.env.NUTRA_SUPABASE_URL; const key = process.env.NUTRA_SUPABASE_ANON_KEY;
  const path = req.nextUrl.pathname;
  if (!url || !key || !process.env.DATABASE_URL) {
    if (path === '/aguardando-credenciais') return NextResponse.next();
    return NextResponse.redirect(new URL('/nutra/aguardando-credenciais', req.url));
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
  if (!data.user && !PUBLIC.includes(path)) return NextResponse.redirect(new URL('/nutra/login', req.url));
  return res;
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
