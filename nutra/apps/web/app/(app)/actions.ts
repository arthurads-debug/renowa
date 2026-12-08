'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getDb, withUser } from '@nutra/database';
import { createDemoOrganization, deleteDemoOrganization } from '@nutra/domain';
import { appContext, currentUser, ORG_COOKIE, VIEW_COOKIE } from '@/lib/session';
import { toState, type ActionState } from '@/lib/actions';

export async function switchOrg(form: FormData) {
  const ctx = await appContext();
  const id = String(form.get('organizationId') ?? '');
  if (!ctx.memberships.some((m) => m.organizationId === id)) redirect('/sem-acesso');
  (await cookies()).set(ORG_COOKIE, id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/nutra' });
  revalidatePath('/', 'layout'); // a tela passa a mostrar a organização nova na hora
  // volta para a tela pedida (só caminhos internos)
  const next = String(form.get('next') ?? '');
  redirect(/^\/(?!\/)[\w\-/]*$/.test(next) ? next : '/');
}

const orgCookie = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/nutra' };

/** Cria (ou abre) a organização de demonstração, com dados fictícios, e passa a usá-la. */
export async function createDemoAction(_: ActionState, _f: FormData): Promise<ActionState> {
  const user = await currentUser();
  if (!user) redirect('/login');
  let id: string;
  try { id = await withUser(getDb(), user.id, (tx) => createDemoOrganization(tx)); } catch (e) { return toState(e); }
  (await cookies()).set(ORG_COOKIE, id, orgCookie);
  redirect('/visao-geral');
}

/** Apaga a organização de demonstração atual (o banco recusa organizações reais). */
export async function deleteDemoAction(_: ActionState, f: FormData): Promise<ActionState> {
  const user = await currentUser();
  if (!user) redirect('/login');
  try { await withUser(getDb(), user.id, (tx) => deleteDemoOrganization(tx, String(f.get('organizationId') ?? ''))); } catch (e) { return toState(e); }
  (await cookies()).delete({ name: ORG_COOKIE, path: '/nutra' });
  redirect('/');
}

/** Só o proprietário alterna entre o perfil de proprietário e o de vendedor (a troca muda a tela, não o cargo). */
export async function switchView(form: FormData) {
  const ctx = await appContext();
  if (ctx.org.role !== 'owner') redirect('/sem-acesso');
  const to = String(form.get('view') ?? '') === 'seller' ? 'seller' : 'owner';
  const store = await cookies();
  if (to === 'seller') store.set(VIEW_COOKIE, 'seller', orgCookie); else store.delete({ name: VIEW_COOKIE, path: '/nutra' });
  revalidatePath('/', 'layout');
  redirect(to === 'seller' ? '/vendedor' : '/');
}
