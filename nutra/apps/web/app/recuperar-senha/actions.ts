'use server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { supabaseEmailLinks } from '@/lib/supabase';
import { publicOrigin } from '@/lib/env';
import type { ActionState } from '@/lib/actions';

const GENERIC = 'Se houver uma conta com este e-mail, enviamos um link para criar uma nova senha. Use sempre o e-mail mais recente: cada link vale uma vez só.';

export async function requestReset(_: ActionState, form: FormData): Promise<ActionState> {
  const p = z.string().trim().email().max(254).safeParse(form.get('email'));
  if (!p.success) return { ok: false, message: 'Informe um e-mail válido.' };
  const sb = supabaseEmailLinks();
  if (!sb) redirect('/aguardando-credenciais');
  const origin = publicOrigin(await headers());
  const { error } = await sb.auth.resetPasswordForEmail(p.data, { redirectTo: `${origin}/nutra/auth/callback?next=/redefinir-senha` });
  // Mesma resposta exista ou não a conta (não revela quem está cadastrado). Limite de envio é o único erro mostrado.
  if (error && /rate|limit|seconds/i.test(error.message)) return { ok: false, message: 'Muitos pedidos seguidos. Aguarde alguns minutos e tente de novo.' };
  if (error) console.error('[reset]', error.message);
  return { ok: true, message: GENERIC };
}
