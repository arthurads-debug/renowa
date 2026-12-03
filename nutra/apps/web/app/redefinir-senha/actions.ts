'use server';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase';
import type { ActionState } from '@/lib/actions';

const input = z.object({ password: z.string().min(8, 'a senha precisa de ao menos 8 caracteres').max(128), confirm: z.string() })
  .refine((v) => v.password === v.confirm, { message: 'as senhas não conferem' });

export async function updatePassword(_: ActionState, form: FormData): Promise<ActionState> {
  const p = input.safeParse({ password: form.get('password'), confirm: form.get('confirm') });
  if (!p.success) return { ok: false, message: p.error.issues[0]!.message.replace(/^./, (c) => c.toUpperCase()) + '.' };
  const sb = await supabaseServer();
  if (!sb) redirect('/aguardando-credenciais');
  const { data } = await sb.auth.getUser();
  if (!data.user) return { ok: false, message: 'O link expirou. Peça um novo em "Esqueci minha senha".' };
  const { error } = await sb.auth.updateUser({ password: p.data.password });
  if (error) return { ok: false, message: /same|different/i.test(error.message) ? 'Use uma senha diferente da anterior.' : /weak|pwned|leaked/i.test(error.message) ? 'Senha fraca ou exposta em vazamentos. Escolha outra.' : 'Não foi possível alterar a senha. Tente de novo.' };
  redirect('/');
}
