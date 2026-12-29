import type { Tx } from '@nutra/database';
import { memberWhatsappInput, profileInput, uuid } from '@nutra/validation';
import { DomainError, guard } from './errors';
import { setMemberWhatsapp } from './push';

// =====================================================================
// Perfil da própria pessoa: nome, foto e WhatsApp (regras e auditoria no banco)
// =====================================================================

export interface MyProfile { name: string | null; photo: string | null; whatsapp: string | null }

export async function myProfile(tx: Tx, org: string): Promise<MyProfile> {
  const { rows } = await tx.query(`select nullif(trim(p.full_name), '') as name, p.photo_version, m.whatsapp
      from public.profiles p left join public.memberships m on m.user_id = p.id and m.organization_id = $1 where p.id = auth.uid()`, [org]);
  return { name: rows[0]?.name ?? null, photo: rows[0]?.photo_version ?? null, whatsapp: rows[0]?.whatsapp ?? null };
}

/** Nome e WhatsApp juntos: se um for recusado, nenhum muda. */
export async function saveMyProfile(tx: Tx, org: string, raw: unknown): Promise<void> {
  const p = profileInput.safeParse(raw);
  if (!p.success) throw new DomainError('invalid', 'O nome precisa ter de 2 a 120 letras.');
  await guard(tx.query('select public.set_my_name($1, $2)', [org, p.data.name]));
  const phone = memberWhatsappInput.safeParse({ whatsapp: p.data.whatsapp });
  if (!phone.success) throw new DomainError('invalid', 'WhatsApp inválido: use DDD + número, como (11) 98765-4321.');
  await setMemberWhatsapp(tx, org, { whatsapp: p.data.whatsapp });
}

export const PHOTO_MAX_BYTES = 200 * 1024;

/** Foto já cortada e em JPEG pelo navegador; `null` remove. */
export async function setMyPhoto(tx: Tx, org: string, jpeg: Uint8Array | null): Promise<void> {
  if (jpeg && (jpeg.length < 100 || jpeg.length > PHOTO_MAX_BYTES || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff)) {
    throw new DomainError('invalid', 'Não consegui usar esta imagem. Escolha uma foto em JPG ou PNG.');
  }
  await guard(tx.query('select public.set_my_photo($1, $2)', [org, jpeg && Buffer.from(jpeg)]));
}

/** Foto de alguém da equipe, ou null (sem foto ou sem acesso: o RLS decide). */
export async function photoOf(tx: Tx, userId: string): Promise<Buffer | null> {
  if (!uuid.safeParse(userId).success) return null;
  const { rows } = await tx.query<{ jpeg: Buffer }>('select jpeg from public.profile_photos where user_id = $1', [userId]);
  return rows[0]?.jpeg ?? null;
}
