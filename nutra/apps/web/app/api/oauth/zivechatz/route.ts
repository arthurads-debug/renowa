import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { ziveBegin, ziveClientId, ziveStore, ziveTake } from '@nutra/domain';
import { zivechatz } from '@nutra/integrations';
import { publicOrigin, ziveBase } from '@/lib/env';
import { appContext, asCurrentUser } from '@/lib/session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * "Conectar ZiveChatz": ida para a tela de login deles e volta com o código (OAuth com PKCE; state de uso único, 15 min,
 * amarrado à organização e à pessoa). O acesso vai direto para o Vault; a lista de conexões é o teste real.
 */
function back(origin: string, q: Record<string, string> = {}) {
  const res = NextResponse.redirect(`${origin}/nutra/admin/integracoes/zivechatz${Object.keys(q).length ? `?${new URLSearchParams(q)}` : ''}`, 303);
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

export async function GET(req: Request) {
  const origin = publicOrigin(await headers());
  const redirect = `${origin}/nutra/api/oauth/zivechatz`;
  const ctx = await appContext();
  const org = ctx.org.organizationId;
  if (!ctx.permissions.has('integrations.manage')) return back(origin, { erro: 'Você não tem permissão para conectar integrações.' });
  if (ctx.org.isDemo) return back(origin, { erro: 'A organização de demonstração não se conecta a contas reais.' });
  const q = new URL(req.url).searchParams;
  try {
    if (!q.get('code') && !q.get('error')) {
      const clientId = await asCurrentUser((tx) => ziveClientId(tx, org, redirect)) ?? await zivechatz.register(redirect, ziveBase());
      const { state, verifier } = zivechatz.newLogin();
      await asCurrentUser((tx) => ziveBegin(tx, org, { stateHash: zivechatz.sha256(state), verifier, clientId, redirect }));
      const res = NextResponse.redirect(zivechatz.authUrl({ clientId, redirectUri: redirect, state, verifier }, ziveBase()), 303);
      res.headers.set('Cache-Control', 'no-store');
      return res;
    }
    const login = await asCurrentUser((tx) => ziveTake(tx, org, zivechatz.sha256(q.get('state') ?? '')));
    if (!login) return back(origin, { erro: 'O login expirou ou foi iniciado em outra sessão. Clique em Conectar de novo.' });
    const iss = q.get('iss');
    if (iss && iss !== `${ziveBase() ?? zivechatz.ZIVE_BASE}/mcp-oauth`) return back(origin, { erro: 'A resposta não veio da ZiveChatz. Clique em Conectar de novo.' });
    if (q.get('error')) return back(origin, { erro: 'A autorização foi cancelada na ZiveChatz.' });
    const tokens = await zivechatz.exchangeCode({ clientId: login.clientId, redirectUri: login.redirect, code: q.get('code')!, verifier: login.verifier }, ziveBase());
    const connections = await (await new zivechatz.ZiveClient(tokens.access, ziveBase()).start()).connections();
    await asCurrentUser((tx) => ziveStore(tx, org, { clientId: login.clientId, redirect, tokens, connections }));
    return back(origin, connections.length ? {} : { erro: 'Esse usuário não vê nenhum WhatsApp na ZiveChatz. Entre com outro.' });
  } catch (e) {
    console.error('[oauth zivechatz]', e instanceof zivechatz.ZiveError ? e.detail || e.message : (e as Error).message);
    return back(origin, { erro: e instanceof zivechatz.ZiveError && !e.login ? e.message : 'Não foi possível concluir a conexão. Clique em Conectar de novo.' });
  }
}
