'use server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { supabaseEmailLinks, supabaseServer } from '@/lib/supabase';
import type { ActionState } from '@/lib/actions';
import { publicOrigin } from '@/lib/env';

const creds = z.object({ email: z.string().trim().email(), password: z.string().min(8, 'mínimo de 8 caracteres') });

export async function signIn(_: ActionState, form: FormData): Promise<ActionState> {
  const p = creds.safeParse({ email: form.get('email'), password: form.get('password') });
  if (!p.success) return { ok: false, message: 'Informe e-mail e senha válidos.' };
  const sb = await supabaseServer();
  if (!sb) redirect('/aguardando-credenciais');
  const { error } = await sb.auth.signInWithPassword(p.data);
  if (error) return { ok: false, message: 'E-mail ou senha incorretos, ou e-mail ainda não confirmado.' };
  redirect('/');
}

export async function signUp(_: ActionState, form: FormData): Promise<ActionState> {
  const p = creds.extend({ fullName: z.string().trim().min(2).max(120) })
    .safeParse({ email: form.get('email'), password: form.get('password'), fullName: form.get('fullName') });
  if (!p.success) return { ok: false, message: p.error.issues.map((i) => i.message).join('; ') };
  const sb = supabaseEmailLinks();
  if (!sb) redirect('/aguardando-credenciais');
  const { error } = await sb.auth.signUp({ email: p.data.email, password: p.data.password, options: {
    data: { full_name: p.data.fullName },
    emailRedirectTo: `${publicOrigin(await headers())}/nutra/auth/callback?next=/`, // confirmou o e-mail → já entra
  } });
  if (error) return { ok: false, message: 'Não foi possível criar a conta. Verifique os dados.' };
  return { ok: true, message: 'Conta de vendedor criada. Confirme o e-mail recebido e peça ao proprietário para liberar seu acesso.' };
}

export async function signOut() {
  const sb = await supabaseServer();
  await sb?.auth.signOut();
  redirect('/login');
}
