import { randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { saveAdLogin } from '@nutra/domain';
import { AdsApiError, googleAds, metaAds, secrets } from '@nutra/integrations';
import { adsConfig, adsMissing, discoverAccounts } from '@/lib/ads';
import { isProduction, publicOrigin } from '@/lib/env';
import { appContext, asCurrentUser } from '@/lib/session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * "Conectar Facebook" / "Conectar Google" (Fase 6). Ida: confere sessão e permissão, gera o state assinado
 * (organização, usuário, nonce, validade de 15 min) e manda para a plataforma. Volta: confere state + cookie
 * do nonce + o mesmo usuário, troca o código pelo token, cifra e grava, e lista as contas (teste real).
 */
type State = { p: 'meta' | 'google'; o: string; u: string; n: string; exp: number };
const COOKIE = 'nutra_oauth';
const PAGE = '/trafego/conexoes';

function back(origin: string, q: Record<string, string>) {
  const res = NextResponse.redirect(`${origin}/nutra${PAGE}?${new URLSearchParams(q)}`, 303);
  res.headers.set('Cache-Control', 'no-store');
  res.cookies.set(COOKIE, '', { path: '/nutra/api/oauth', maxAge: 0 });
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
  const miss = adsMissing(provider);
  if (miss.length) return back(origin, { erro: `Aguardando credenciais: ${miss.join(', ')}.` });
  const cfg = adsConfig();
  const key = cfg.key!;
  const q = new URL(req.url).searchParams;

  // ---------- Ida ----------
  if (!q.get('code') && !q.get('error')) {
    if (ctx.org.isDemo) return back(origin, { erro: 'A organização de demonstração não se conecta a contas reais.' });
    const nonce = randomBytes(16).toString('base64url');
    const state = secrets.signState({ p: provider, o: org, u: ctx.user.id, n: nonce, exp: Date.now() + 15 * 60_000 } satisfies State, key);
    const url = provider === 'meta' ? metaAds.metaAuthUrl(cfg.meta!, redirectUri, state) : googleAds.googleAuthUrl(cfg.google!, redirectUri, state);
    const res = NextResponse.redirect(url, 303);
    res.headers.set('Cache-Control', 'no-store');
    res.cookies.set(COOKIE, nonce, { path: '/nutra/api/oauth', httpOnly: true, secure: isProduction(), sameSite: 'lax', maxAge: 900 });
    return res;
  }

  // ---------- Volta ----------
  const st = secrets.verifyState<State>(q.get('state'), key);
  const nonce = (await cookies()).get(COOKIE)?.value ?? '';
  const sameNonce = !!st && nonce.length === st.n.length && timingSafeEqual(Buffer.from(nonce), Buffer.from(st.n));
  if (!st || st.p !== provider || !sameNonce || st.u !== ctx.user.id || st.o !== org) {
    return back(origin, { erro: 'A conexão expirou ou foi iniciada em outra sessão. Clique em Conectar de novo.' });
  }
  if (q.get('error')) {
    return back(origin, { erro: provider === 'meta' ? 'A autorização foi cancelada no Facebook.' : 'O Google não autorizou. Tente de novo e aceite a permissão do Google Ads.' });
  }
  try {
    let login: { externalUserId: string; label: string; secret: string; expiresAt: Date | null };
    if (provider === 'meta') {
      const t = await metaAds.metaExchangeCode(cfg.meta!, redirectUri, q.get('code')!);
      login = { externalUserId: t.userId || 'me', label: t.name, secret: t.token, expiresAt: t.expiresAt };
    } else {
      const t = await googleAds.googleExchangeCode(cfg.google!, redirectUri, q.get('code')!);
      // Sem escopo de perfil: identifica o login pelas contas que ele enxerga
      const res = await fetch(`https://googleads.googleapis.com/${cfg.google!.version}/customers:listAccessibleCustomers`, { headers: { Authorization: `Bearer ${t.accessToken}` } });
      const ids = res.ok ? (((await res.json()) as { resourceNames?: string[] }).resourceNames ?? []).map((r) => r.split('/')[1]).sort() : [];
      login = { externalUserId: ids.length ? `contas:${ids.join(',').slice(0, 180)}` : `login:${Date.now()}`, label: 'Google Ads', secret: t.refreshToken, expiresAt: null };
    }
    const ciphertext = secrets.encryptSecret(login.secret, key);
    const loginId = await asCurrentUser((tx) => saveAdLogin(tx, org, { provider, externalUserId: login.externalUserId, label: login.label, ciphertext, expiresAt: login.expiresAt }));
    const r = await discoverAccounts((fn) => asCurrentUser((tx) => fn(tx)), org, loginId, provider);
    return back(origin, r.ok ? { ok: r.message } : { erro: r.message });
  } catch (e) {
    console.error(`[oauth ${provider}]`, e instanceof AdsApiError ? e.detail : e);
    return back(origin, { erro: e instanceof AdsApiError ? e.message : 'Não foi possível concluir a conexão. Clique em Conectar de novo.' });
  }
}
