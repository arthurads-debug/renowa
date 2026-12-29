'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { saveMyProfile, setMyPhoto } from '@nutra/domain';
import { act, type ActionState } from '@/lib/actions';
import { currentUser } from '@/lib/session';
import { supabaseEmailLinks, supabaseServer } from '@/lib/supabase';

/** Nome e foto aparecem no menu e em várias telas: atualiza todas. */
const everywhere = (s: ActionState) => { if (s?.ok) revalidatePath('/', 'layout'); return s; };

export async function saveProfileAction(_: ActionState, f: FormData): Promise<ActionState> {
  return everywhere(await act((tx, c) => saveMyProfile(tx, c.org.organizationId, { name: f.get('name'), whatsapp: f.get('whatsapp') }), 'Perfil salvo.'));
}

export async function savePhotoAction(f: FormData): Promise<ActionState> {
  const file = f.get('photo');
  if (!(file instanceof Blob)) return { ok: false, message: 'Escolha uma foto.' };
  const jpeg = new Uint8Array(await file.arrayBuffer());
  return everywhere(await act((tx, c) => setMyPhoto(tx, c.org.organizationId, jpeg), 'Foto atualizada.'));
}
export async function removePhotoAction(): Promise<ActionState> {
  return everywhere(await act((tx, c) => setMyPhoto(tx, c.org.organizationId, null), 'Foto removida.'));
}

const passwords = z.object({ current: z.string().min(1), next: z.string().min(8).refine((v) => new TextEncoder().encode(v).length <= 72), confirm: z.string() });

/** Troca a própria senha: confere a atual antes e desconecta os outros aparelhos. */
export async function changePasswordAction(_: ActionState, f: FormData): Promise<ActionState> {
  const p = passwords.safeParse({ current: f.get('current'), next: f.get('next'), confirm: f.get('confirm') });
  if (!p.success) return { ok: false, message: p.error.issues[0]?.path[0] === 'current' ? 'Informe a senha atual.' : 'A nova senha precisa ter de 8 a 72 caracteres.' };
  if (p.data.next !== p.data.confirm) return { ok: false, message: 'As senhas novas não conferem.' };
  if (p.data.next === p.data.current) return { ok: false, message: 'Use uma senha diferente da atual.' };
  const user = await currentUser();
  const sb = await supabaseServer();
  const check = supabaseEmailLinks(); // sessão à parte, só em memória: não mexe na da pessoa
  if (!user || !sb || !check) return { ok: false, message: 'Sua sessão terminou. Entre de novo.' };
  const { error: wrong } = await check.auth.signInWithPassword({ email: user.email, password: p.data.current });
  if (wrong) {
    if (wrong.code === 'invalid_credentials') return { ok: false, message: 'A senha atual não confere.' };
    return { ok: false, message: wrong.status === 429 ? 'Muitas tentativas. Aguarde alguns minutos.' : 'Não foi possível conferir a senha atual. Tente de novo.' };
  }
  await check.auth.signOut({ scope: 'local' }).catch(() => undefined);
  const { error } = await sb.auth.updateUser({ password: p.data.next, current_password: p.data.current });
  if (error) {
    if (error.code === 'reauthentication_needed') return { ok: false, message: 'Por segurança, saia do Nutra, entre de novo e troque a senha em seguida.' };
    if (error.code === 'weak_password') return { ok: false, message: 'Senha fraca ou exposta em vazamentos. Escolha outra.' };
    console.error('[senha]', error.code ?? error.status);
    return { ok: false, message: 'Não foi possível trocar a senha. Tente de novo.' };
  }
  const { error: others } = await sb.auth.signOut({ scope: 'others' });
  return { ok: true, message: others ? 'Senha trocada.' : 'Senha trocada. Os outros aparelhos foram desconectados.' };
}
