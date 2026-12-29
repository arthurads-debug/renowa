import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import pg from 'pg';
import { migrate } from '../../packages/database/src/migrate';
import { startPg } from './pg-server';

/**
 * Nutra de verdade (build publicado) sobre um Postgres efêmero. O Auth é de mentira, mas guarda e confere a senha pelo
 * hash em auth.users, como o Supabase. Devolve null sem Postgres local.
 */
export interface E2eApp { url: string; db: pg.Pool; signedOut: string[]; login(page: Page, email: string, password: string): Promise<void>; stop(): Promise<void> }

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (sub: string) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, exp: Math.floor(Date.now() / 1000) + 3600 })}.c2ln`;

export async function startApp(port: number): Promise<E2eApp | null> {
  const server = startPg();
  if (!server) return null;
  const url = `http://localhost:${port}`; const authUrl = `http://localhost:${port + 1}`;
  const c = new pg.Client({ connectionString: server.url }); await c.connect();
  await migrate(c, fileURLToPath(new URL('../..', import.meta.url)), { withCompat: true });
  await c.end();
  const db = new pg.Pool({ connectionString: server.url });
  const signedOut: string[] = [];

  const shape = (r: { id: string; email: string }) => ({ id: r.id, aud: 'authenticated', email: r.email, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
  const auth: Server = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => { raw += d; });
    req.on('end', async () => { try {
      const u = new URL(req.url!, authUrl);
      const json = (status: number, o: object) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (u.pathname === '/auth/v1/token' && u.searchParams.get('grant_type') === 'password') {
        const b = JSON.parse(raw);
        const { rows } = await db.query(`select id, email from auth.users where email = $1 and encrypted_password <> '' and extensions.crypt($2, encrypted_password) = encrypted_password`, [b.email, b.password]);
        if (!rows[0]) return json(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        await db.query('update auth.users set last_sign_in_at = now() where id = $1', [rows[0].id]);
        return json(200, { access_token: jwt(rows[0].id), refresh_token: 'r', token_type: 'bearer', expires_in: 3600, user: shape(rows[0]) });
      }
      if (u.pathname === '/auth/v1/user') {
        const sub = JSON.parse(Buffer.from(req.headers.authorization!.split('.')[1]!, 'base64url').toString()).sub;
        if (req.method === 'PUT') await db.query(`update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf', 4)) where id = $1`, [sub, JSON.parse(raw).password]);
        return json(200, shape((await db.query('select id, email from auth.users where id = $1', [sub])).rows[0]));
      }
      if (u.pathname === '/auth/v1/logout') { signedOut.push(u.searchParams.get('scope') ?? ''); res.writeHead(204); return res.end(); }
      return json(404, {});
    } catch { res.destroy(); } }); // pedido que chegou depois do fim do teste
  });
  await new Promise<void>((r) => auth.listen(port + 1, r));
  const app: ChildProcess = spawn('npx', ['next', 'start', '-p', String(port)], { cwd: 'apps/web', detached: true, stdio: 'ignore',
    env: { ...process.env, NUTRA_PUBLIC_URL: url, NUTRA_SUPABASE_URL: authUrl, NUTRA_SUPABASE_ANON_KEY: 'anon', DATABASE_URL: server.url } });
  const stop = async () => { if (app.pid) try { process.kill(-app.pid); } catch { /* já parou */ } auth.close(); await db.end(); server.stop(); };
  for (let i = 0; ; i++) {
    if (await fetch(`${url}/nutra/privacidade`).then((r) => r.ok, () => false)) break;
    if (i > 100) { await stop(); throw new Error('o app não subiu'); }
    await new Promise((r) => setTimeout(r, 250));
  }
  return { url, db, signedOut, stop, async login(page, email, password) {
    await page.goto(`${url}/nutra/login`);
    await page.locator('#email').fill(email); await page.locator('#password').fill(password);
    await page.locator('form button').click();
  } };
}
