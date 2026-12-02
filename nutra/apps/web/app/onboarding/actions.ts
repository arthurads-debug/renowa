'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getDb, withUser } from '@nutra/database';
import { createOrganization } from '@nutra/domain';
import { currentUser, ORG_COOKIE } from '@/lib/session';
import { toState, type ActionState } from '@/lib/actions';

export async function createOrg(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await currentUser();
  if (!user) redirect('/login');
  let id: string;
  try {
    id = await withUser(getDb(), user.id, (tx) => createOrganization(tx, { name: form.get('name'), slug: form.get('slug') }));
  } catch (e) { return toState(e); }
  (await cookies()).set(ORG_COOKIE, id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/nutra' });
  redirect('/');
}
