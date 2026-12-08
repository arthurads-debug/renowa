import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getDb, withUser, type Tx } from '@nutra/database';
import { acceptMyInvitations, myMemberships, myPermissions, type MembershipSummary } from '@nutra/domain';
import { viewRole, type Permission } from '@nutra/shared';
import { missingConfig } from './env';
import { supabaseServer } from './supabase';

export const ORG_COOKIE = 'nutra_org';
/** Proprietário vendo como vendedor (só tela; ignorado para outros cargos). */
export const VIEW_COOKIE = 'nutra_view';

/** Usuário validado no servidor de Auth (getUser revalida o JWT; nunca confiar só no cookie). */
export const currentUser = cache(async () => {
  const sb = await supabaseServer();
  if (!sb) return null;
  const { data, error } = await sb.auth.getUser();
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email ?? '' };
});

export interface AppContext {
  user: { id: string; email: string };
  memberships: MembershipSummary[];
  org: MembershipSummary;
  permissions: Set<string>;
}

export const appContext = cache(async (): Promise<AppContext> => {
  if (missingConfig().length) redirect('/aguardando-credenciais');
  const user = await currentUser();
  if (!user) redirect('/login');
  const store = await cookies();
  const wanted = store.get(ORG_COOKIE)?.value;
  const { memberships, org, permissions } = await withUser(getDb(), user.id, async (tx) => {
    await acceptMyInvitations(tx); // convites pendentes do e-mail viram vínculo no primeiro acesso
    const ms = await myMemberships(tx);
    const org = ms.find((m) => m.organizationId === wanted) ?? ms[0];
    const permissions = org ? await myPermissions(tx, org.organizationId) : new Set<string>();
    return { memberships: ms, org, permissions };
  });
  if (!org) redirect('/onboarding');
  return { user, memberships, org, permissions };
});

/** Guarda de página/ação: valida a permissão no servidor. */
export async function requirePermission(perm: Permission): Promise<AppContext> {
  const ctx = await appContext();
  if (!ctx.permissions.has(perm)) redirect('/sem-acesso');
  return ctx;
}

/** Executa no banco como o usuário logado (RLS ativo). */
export async function asCurrentUser<T>(fn: (tx: Tx, ctx: AppContext) => Promise<T>): Promise<T> {
  const ctx = await appContext();
  return withUser(getDb(), ctx.user.id, (tx) => fn(tx, ctx));
}

/** Perfil da tela atual: 'seller' para vendedor ou proprietário vendo como vendedor; senão o cargo. */
export async function screenRole(ctx: AppContext): Promise<string> {
  return viewRole(ctx.org.role, (await cookies()).get(VIEW_COOKIE)?.value);
}
