import 'server-only';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { supabaseEnv } from './env';

/** Cliente Supabase só no servidor (Auth). Dados de negócio passam pelo Postgres com RLS. */
export async function supabaseServer() {
  const env = supabaseEnv();
  if (!env) return null;
  const store = await cookies();
  return createServerClient(env.url, env.key, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => { try { for (const c of list) store.set(c.name, c.value, { ...c.options, httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/nutra' }); } catch { /* Server Component: middleware renova */ } },
    },
  });
}

/**
 * Cliente só para pedir e-mails com link (nova senha, confirmação de cadastro). O fluxo PKCE do cliente acima
 * prende o link ao navegador que fez o pedido; no implícito ele abre em qualquer navegador ou celular,
 * e o /auth/callback recebe a sessão no # do endereço.
 */
export function supabaseEmailLinks() {
  const env = supabaseEnv();
  if (!env) return null;
  return createClient(env.url, env.key, { auth: { flowType: 'implicit', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}
