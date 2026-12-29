import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { expect, test } from '@playwright/test';

// Link de nova senha aberto em OUTRO navegador (caso real de 28/12/2026). Auth de mentira, sem e-mail nem banco.
const APP = 'http://localhost:5311'; const AUTH = 'http://localhost:5312';
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u1', exp: Math.floor(Date.now() / 1000) + 3600 })}.c2ln`;
const user = { id: 'u1', aud: 'authenticated', email: 'pessoa@teste.local', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
let app: ChildProcess; let auth: Server;
let recover: { body: Record<string, unknown>; redirect: string } | null = null;
let newPassword: string | null = null;

test.setTimeout(60_000); // a cena 3D do login é lenta com vários navegadores ao mesmo tempo

test.beforeAll(async () => {
  auth = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const url = new URL(req.url!, AUTH);
      const json = (status: number, o: object) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (url.pathname === '/auth/v1/recover') { recover = { body: JSON.parse(raw), redirect: url.searchParams.get('redirect_to')! }; return json(200, {}); }
      if (url.pathname === '/auth/v1/user') {
        if (req.headers.authorization !== `Bearer ${token}`) return json(401, { code: 'bad_jwt', msg: 'invalid' });
        if (req.method === 'PUT') newPassword = JSON.parse(raw).password;
        return json(200, user);
      }
      return json(404, {});
    });
  });
  await new Promise<void>((r) => auth.listen(5312, r));
  app = spawn('npx', ['next', 'start', '-p', '5311'], { cwd: 'apps/web', detached: true, stdio: 'ignore',
    env: { ...process.env, NUTRA_PUBLIC_URL: APP, NUTRA_SUPABASE_URL: AUTH, NUTRA_SUPABASE_ANON_KEY: 'anon', DATABASE_URL: 'postgresql://u:p@localhost:1/x' } });
  await expect.poll(() => fetch(`${APP}/nutra/privacidade`).then((r) => r.status, () => 0), { timeout: 25_000 }).toBe(200);
});
test.afterAll(() => { if (app?.pid) process.kill(-app.pid); auth?.close(); });

test('link pedido em um navegador abre em outro e cria a senha', async ({ browser }) => {
  const first = await (await browser.newContext()).newPage();
  await first.goto(`${APP}/nutra/recuperar-senha`);
  await first.locator('input[name=email]').fill(user.email);
  await first.locator('form button').click();
  await expect(first.getByText(/enviamos um link/)).toBeVisible();
  expect(recover!.body.code_challenge ?? null).toBeNull(); // sem PKCE: não fica preso ao navegador

  const ctx = await browser.newContext(); const other = await ctx.newPage();
  await other.goto(`${recover!.redirect}#access_token=${token}&refresh_token=r1&expires_in=3600&token_type=bearer&type=recovery`);
  await expect(other).toHaveURL(`${APP}/nutra/redefinir-senha`);
  await expect(other.getByText(`Conta ${user.email}`)).toBeVisible();
  const cookies = (await ctx.cookies(`${APP}/nutra`)).filter((c) => c.name.includes('auth-token'));
  expect(cookies.length).toBeGreaterThan(0);
  expect(cookies.every((c) => c.httpOnly)).toBe(true);
  await other.locator('#password').fill('senha-de-teste-1'); await other.locator('#confirm').fill('senha-de-teste-1');
  await other.getByRole('button', { name: 'Salvar nova senha' }).click();
  await expect.poll(() => newPassword).toBe('senha-de-teste-1');
});

test('link vencido, token falso e outro site não entram', async ({ page, request }) => {
  const cb = `${APP}/nutra/auth/callback?next=/redefinir-senha`;
  for (const hash of ['error=access_denied&error_code=otp_expired', `access_token=${token}x&refresh_token=r`, '']) {
    await page.goto('about:blank');
    await page.goto(`${cb}#${hash}`);
    await expect(page).toHaveURL(`${APP}/nutra/login?erro=link`);
  }
  const data = { access_token: token, refresh_token: 'r1' };
  expect((await request.post(cb, { data, headers: { origin: 'https://outro.example' } })).status()).toBe(403);
});
