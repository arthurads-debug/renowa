'use server';
import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { adoptPlatformCampaign, linkPlatformCampaign, listAdLogins, removeAdLogin, setAdAccountEnabled } from '@nutra/domain';
import { adLoginInput, adSyncInput } from '@nutra/validation';
import { discoverAccounts, syncAccount } from '@/lib/ads';
import { act, fields, toState, type ActionState } from '@/lib/actions';
import { asCurrentUser, requirePermission } from '@/lib/session';

const PATHS = ['/trafego', '/trafego/conexoes', '/trafego/investimento', '/trafego/campanhas', '/admin/integracoes'];
const userRun = <T,>(fn: (tx: Parameters<Parameters<typeof asCurrentUser>[0]>[0]) => Promise<T>) => asCurrentUser((tx) => fn(tx));

export async function toggleAccountAction(_: ActionState, f: FormData) {
  return act((tx, c) => setAdAccountEnabled(tx, c.org.organizationId, fields(f)), 'Escolha salva.', PATHS);
}
export async function linkPlatformAction(_: ActionState, f: FormData) {
  return act((tx, c) => linkPlatformCampaign(tx, c.org.organizationId, fields(f)), 'Ligação salva.', PATHS);
}
export async function adoptPlatformAction(_: ActionState, f: FormData) {
  return act((tx, c) => adoptPlatformCampaign(tx, c.org.organizationId, fields(f)), 'Campanha criada e ligada.', PATHS);
}
export async function removeLoginAction(_: ActionState, f: FormData) {
  return act((tx, c) => removeAdLogin(tx, c.org.organizationId, fields(f)), 'Login desconectado. O histórico importado foi mantido.', PATHS);
}

/** Importa agora (fala com a plataforma fora da transação). */
export async function syncAccountAction(_: ActionState, f: FormData): Promise<ActionState> {
  try {
    const ctx = await requirePermission('marketing.manage');
    const { accountId } = adSyncInput.parse(fields(f));
    const r = await syncAccount(userRun, ctx.org.organizationId, accountId);
    for (const p of PATHS) revalidatePath(p);
    return r;
  } catch (e) { unstable_rethrow(e); return toState(e); }
}

/** Atualiza a lista de contas que o login enxerga (refaz o teste real). */
export async function refreshLoginAction(_: ActionState, f: FormData): Promise<ActionState> {
  try {
    const ctx = await requirePermission('marketing.manage');
    const { loginId } = adLoginInput.parse(fields(f));
    const login = (await asCurrentUser((tx) => listAdLogins(tx, ctx.org.organizationId))).find((l) => l.id === loginId);
    if (!login) return { ok: false, message: 'Login não encontrado.' };
    const r = await discoverAccounts(userRun, ctx.org.organizationId, loginId, login.provider);
    for (const p of PATHS) revalidatePath(p);
    return r;
  } catch (e) { unstable_rethrow(e); return toState(e); }
}
