'use server';
import { revalidatePath } from 'next/cache';
import { redirect, unstable_rethrow } from 'next/navigation';
import { amPlatformAdmin, chooseAdAccounts, chooseAdCampaigns, linkPlatformCampaign, listAdAccounts, listAdLogins, removeAdApp, removeAdLogin, removeMetaDataset, saveAdApp, saveMetaDataset } from '@nutra/domain';
import { AdsApiError, metaCapi } from '@nutra/integrations';
import { adAppInput, adChooseInput, adLoginInput, adSyncInput, metaDatasetInput } from '@nutra/validation';
import { checkAdApp, discoverAccounts, syncAccount, syncMany, type Runner } from '@/lib/ads';
import { metaVersion } from '@/lib/capi';
import { act, fields, toState, type ActionState } from '@/lib/actions';
import { appContext, asCurrentUser, requirePermission } from '@/lib/session';

const PATHS = ['/trafego', '/trafego/conexoes', '/trafego/investimento', '/trafego/campanhas', '/admin/integracoes'];
const userRun: Runner = (fn) => asCurrentUser((tx) => fn(tx));
const refresh = () => { for (const p of PATHS) revalidatePath(p); };

export async function linkPlatformAction(_: ActionState, f: FormData) {
  return act((tx, c) => linkPlatformCampaign(tx, c.org.organizationId, fields(f)), 'Ligação salva.', PATHS);
}
/** Campanhas que contam nos relatórios desta conta. */
export async function chooseCampaignsAction(_: ActionState, f: FormData) {
  return act((tx, c) => chooseAdCampaigns(tx, c.org.organizationId, fields(f)), 'Salvo. Os relatórios já contam só o que você escolheu.', [...PATHS, '/', '/relatorios', '/vendedor']);
}
export async function removeLoginAction(_: ActionState, f: FormData) {
  return act((tx, c) => removeAdLogin(tx, c.org.organizationId, fields(f)), 'Desconectado. O histórico já importado foi mantido.', PATHS);
}

/** Salva as contas marcadas e já importa o investimento delas. */
export async function chooseAccountsAction(_: ActionState, f: FormData): Promise<ActionState> {
  let msg: string;
  try {
    const ctx = await requirePermission('marketing.manage');
    const org = ctx.org.organizationId;
    const v = adChooseInput.parse(fields(f));
    await asCurrentUser((tx) => chooseAdAccounts(tx, org, v));
    const r = await syncMany(userRun, org, v.accountIds);
    refresh();
    msg = !v.accountIds.length ? 'Nenhuma conta marcada: nada será importado desse login.'
      : r.errors.length ? `${r.ok} conta(s) importada(s). ${r.errors[0]}` : `Pronto: ${r.ok} conta(s) conectada(s) e importada(s). Os números chegam sozinhos todo dia.`;
  } catch (e) { unstable_rethrow(e); return toState(e); }
  redirect(`/trafego/conexoes?ok=${encodeURIComponent(msg)}`);
}

/** Importa agora todas as contas ativas da organização. */
export async function syncAllAction(): Promise<ActionState> {
  try {
    const ctx = await requirePermission('marketing.manage');
    const org = ctx.org.organizationId;
    const ids = (await asCurrentUser((tx) => listAdAccounts(tx, org))).filter((a) => a.enabled && a.available).map((a) => a.id);
    if (!ids.length) return { ok: false, message: 'Nenhuma conta marcada para importar.' };
    const r = await syncMany(userRun, org, ids);
    refresh();
    return r.errors.length ? { ok: r.ok > 0, message: `${r.ok} de ${ids.length} atualizada(s). ${r.errors[0]}` } : { ok: true, message: `${r.ok} conta(s) atualizada(s).` };
  } catch (e) { unstable_rethrow(e); return toState(e); }
}

/** Meia hora sem importar: a Meta já tem números novos (a rotina da Vercel só roda 1x por dia). */
const STALE_MS = 30 * 60_000;

/**
 * Chamada pelas telas de Tráfego e Tracking ao abrir: importa as contas ativas paradas há mais de 30 min.
 * Só para quem gerencia marketing (a importação grava como o usuário logado); para os outros não faz nada.
 */
export async function refreshStaleAdsAction(): Promise<number> {
  try {
    const ctx = await appContext();
    if (!ctx.permissions.has('marketing.manage')) return 0;
    const org = ctx.org.organizationId;
    const now = Date.now();
    const ids = (await asCurrentUser((tx) => listAdAccounts(tx, org)))
      .filter((a) => a.enabled && a.available && (!a.lastSyncedAt || now - new Date(a.lastSyncedAt).getTime() > STALE_MS)).map((a) => a.id);
    if (!ids.length) return 0;
    const r = await syncMany(userRun, org, ids);
    refresh(); revalidatePath('/tracking');
    return r.ok;
  } catch (e) { unstable_rethrow(e); console.error('[ads auto-sync]', e instanceof Error ? e.message : e); return 0; }
}

/** Importa uma conta. */
export async function syncAccountAction(_: ActionState, f: FormData): Promise<ActionState> {
  try {
    const ctx = await requirePermission('marketing.manage');
    const { accountId } = adSyncInput.parse(fields(f));
    const r = await syncAccount(userRun, ctx.org.organizationId, accountId);
    refresh();
    return r;
  } catch (e) { unstable_rethrow(e); return toState(e); }
}

/** Atualiza a lista de contas do login (refaz o teste real) e abre a escolha. */
export async function refreshLoginAction(_: ActionState, f: FormData): Promise<ActionState> {
  let loginId: string;
  try {
    const ctx = await requirePermission('marketing.manage');
    loginId = adLoginInput.parse(fields(f)).loginId;
    const login = (await asCurrentUser((tx) => listAdLogins(tx, ctx.org.organizationId))).find((l) => l.id === loginId);
    if (!login) return { ok: false, message: 'Login não encontrado.' };
    const r = await discoverAccounts(userRun, ctx.org.organizationId, loginId, login.provider);
    refresh();
    if (!r.ok) return r;
  } catch (e) { unstable_rethrow(e); return toState(e); }
  redirect(`/trafego/conexoes?escolher=${loginId}`);
}

/**
 * App da plataforma (estilo UTMify): só o administrador da plataforma ativa, uma vez, para todas as
 * empresas. Testa o ID e a chave direto na plataforma e só então grava (chave no Supabase Vault).
 */
export async function activateAppAction(_: ActionState, f: FormData): Promise<ActionState> {
  let msg: string;
  try {
    if (!(await asCurrentUser((tx) => amPlatformAdmin(tx)))) return { ok: false, message: 'Só o administrador da plataforma ativa o app.' };
    const v = adAppInput.parse(fields(f));
    let name: string | null;
    try { name = await checkAdApp(v.provider, v.appId, v.secret); } catch (e) {
      if (e instanceof AdsApiError) { console.error('[ad app check]', v.provider, e.detail); return { ok: false, message: e.message }; }
      throw e;
    }
    await asCurrentUser((tx) => saveAdApp(tx, v, name));
    refresh();
    msg = v.provider === 'meta'
      ? `App da Meta ativado${name ? ` (${name})` : ''} para todas as empresas. Agora o botão "Conectar com o Facebook" aparece para elas.`
      : 'App do Google ativado para todas as empresas. Agora o botão "Conectar com o Google" aparece para elas.';
  } catch (e) { unstable_rethrow(e); return toState(e); }
  redirect(`/trafego/conexoes?ok=${encodeURIComponent(msg)}`);
}

export async function removeAppAction(_: ActionState, f: FormData): Promise<ActionState> {
  try {
    await asCurrentUser((tx) => removeAdApp(tx, fields(f)));
    refresh();
    return { ok: true, message: 'App removido. As contas e o histórico continuam; sem app, o botão de conectar some para todas as empresas.' };
  } catch (e) { unstable_rethrow(e); return toState(e); }
}

/** Conjunto de dados + código de acesso do Gerenciador de Eventos. Código recusado pela Meta não é guardado. */
export async function saveDatasetAction(_: ActionState, f: FormData): Promise<ActionState> {
  try {
    const ctx = await requirePermission('marketing.manage');
    const v = metaDatasetInput.parse(fields(f));
    let name: string | null;
    try { name = await metaCapi.capiDatasetName({ token: v.token, version: metaVersion() }, v.datasetId); } catch (e) {
      return { ok: false, message: e instanceof metaCapi.CapiError ? 'O Facebook não reconheceu este código de acesso. Gere outro e cole inteiro.' : 'Não consegui falar com o Facebook. Tente de novo.' };
    }
    await asCurrentUser((tx) => saveMetaDataset(tx, ctx.org.organizationId, { ...v, name }));
    refresh();
    return { ok: true, message: name ? `Guardado: ${name}. Agora envie uma venda pela tela do pedido.` : 'Guardado. O Facebook não mostrou o nome; o teste de verdade é a primeira venda enviada.' };
  } catch (e) { unstable_rethrow(e); return toState(e); }
}
export async function removeDatasetAction() {
  return act((tx, c) => removeMetaDataset(tx, c.org.organizationId), 'Desconectado. O código de acesso foi apagado.', PATHS);
}
