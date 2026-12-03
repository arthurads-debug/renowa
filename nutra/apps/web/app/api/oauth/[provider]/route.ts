import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { beginAdOAuth, finishAdOAuth, storeAdLogin } from '@nutra/domain';
import { AdsApiError, googleAds, metaAds } from '@nutra/integrations';
import { adsConfig, discoverAccounts } from '@/lib/ads';
import { publicOrigin } from '@/lib/env';
import { appContext, asCurrentUser } from '@/lib/session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * "Conectar Facebook" / "Conectar Google" (Fase 6), no estilo UTMify: clicar → entrar na plataforma →
 * voltar para escolher as contas. Ida: confere sessão e permissão e cria um state de uso único no banco
 * (15 min, amarrado à organização e ao usuário). Volta: consome o state, troca o código pelo token,
 * guarda o token no Supabase Vault e lista as contas (teste real da conexão).
 */
const PAGE = '/trafego/conexoes';

function back(origin: string, q: Record<string, string>) {
  const res = NextResponse.redirect(`${origin}/nutra${PAGE}?${new URLSearchParams(q)}`, 303);
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  if (provider !== 'meta' && provider !== 'google') return new Response('not found', { status: 404 });
  const origin = publicOrigin(await headers());
  const redirectUri = `${origin}/nutra/api/oauth/${provider}`;
  const ctx = await appContext(); // sem sessão → login
  const org = ctx.org.organizationId;
  if (!ctx.permissions.has('marketing.manage')) return back(origin, { erro: 'Você não tem permissão para conectar contas de anúncio.' });
  const cfg = await adsConfig((fn) => asCurrentUser((tx) => fn(tx)), org);
  if (!cfg[provider]) return back(origin, { erro: `Ative primeiro o app ${provider === 'meta' ? 'da Meta' : 'do Google'} aqui em Conexões (uma vez só).` });
  const q = new URL(req.url).searchParams;

  // ---------- Ida ----------
  if (!q.get('code') && !q.get('error')) {
    if (ctx.org.isDemo) return back(origin, { erro: 'A organização de demonstração não se conecta a contas reais.' });
    const state = await asCurrentUser((tx) => beginAdOAuth(tx, org, provider));
    const url = provider === 'meta' ? metaAds.metaAuthUrl(cfg.meta!, redirectUri, state) : googleAds.googleAuthUrl(cfg.google!, redirectUri, state);
    const res = NextResponse.redirect(url, 303);
    res.headers.set('Cache-Control', 'no-store');
    return res;
  }

  // ---------- Volta ----------
  const valid = await asCurrentUser((tx) => finishAdOAuth(tx, org, provider, q.get('state') ?? ''));
  if (!valid) return back(origin, { erro: 'A conexão expirou ou foi iniciada em outra sessão. Clique em Conectar de novo.' });
  if (q.get('error')) {
    return back(origin, { erro: provider === 'meta' ? 'A autorização foi cancelada no Facebook.' : 'O Google não autorizou. Tente de novo e aceite a permissão do Google Ads.' });
  }
  try {
    let login: { externalUserId: string; label: string; token: string; expiresAt: Date | null };
    if (provider === 'meta') {
      const t = await metaAds.metaExchangeCode(cfg.meta!, redirectUri, q.get('code')!);
      login = { externalUserId: t.userId || 'me', label: t.name, token: t.token, expiresAt: t.expiresAt };
    } else {
      const t = await googleAds.googleExchangeCode(cfg.google!, redirectUri, q.get('code')!);
      // Sem escopo de perfil: identifica o login pelas contas que ele enxerga
      const res = await fetch(`https://googleads.googleapis.com/${cfg.google!.version}/customers:listAccessibleCustomers`, { headers: { Authorization: `Bearer ${t.accessToken}` } });
      const ids = res.ok ? (((await res.json()) as { resourceNames?: string[] }).resourceNames ?? []).map((r) => r.split('/')[1]).sort() : [];
      login = { externalUserId: ids.length ? `contas:${ids.join(',').slice(0, 180)}` : `login:${Date.now()}`, label: 'Google Ads', token: t.refreshToken, expiresAt: null };
    }
    const loginId = await asCurrentUser((tx) => storeAdLogin(tx, org, { provider, ...login }));
    const r = await discoverAccounts((fn) => asCurrentUser((tx) => fn(tx)), org, loginId, provider);
    return back(origin, r.ok ? { escolher: loginId } : { erro: r.message });
  } catch (e) {
    console.error(`[oauth ${provider}]`, e instanceof AdsApiError ? e.detail : e);
    return back(origin, { erro: e instanceof AdsApiError ? e.message : 'Não foi possível concluir a conexão. Clique em Conectar de novo.' });
  }
}
