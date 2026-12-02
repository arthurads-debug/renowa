'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { appContext, ORG_COOKIE } from '@/lib/session';

export async function switchOrg(form: FormData) {
  const ctx = await appContext();
  const id = String(form.get('organizationId') ?? '');
  if (!ctx.memberships.some((m) => m.organizationId === id)) redirect('/sem-acesso');
  (await cookies()).set(ORG_COOKIE, id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/nutra' });
  redirect('/');
}
