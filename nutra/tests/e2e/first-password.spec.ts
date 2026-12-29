import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { migrate } from '../../packages/database/src/migrate';
import { startPg, type PgServer } from '../support/pg-server';

// Do começo ao fim: o proprietário define a primeira senha na tela e a pessoa entra só com e-mail e senha.
// Banco efêmero de verdade; o Auth é de mentira, mas confere a senha pelo hash gravado, como o Supabase.
const APP = 'http://localhost:5313'; const AUTH = 'http://localhost:5314';
const OWNER = 'dono@teste.local'; const NEW = 'nova@teste.local'; const PW = 'dono-senha-1'; const NEW_PW = 'Primeira çenha 1';
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (sub: string) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, exp: Math.floor(Date.now() / 1000) + 3600 })}.c2ln`;
let server: PgServer | null; let db: pg.Pool; let app: ChildProcess | undefined; let auth: Server | undefined;

test.beforeAll(async () => {
  server = startPg();
  if (!server) return;
  const c = new pg.Client({ connectionString: server.url }); await c.connect();
  await migrate(c, fileURLToPath(new URL('../..', import.meta.url)), { withCompat: true });
  await c.query(`insert into auth.users (email, encrypted_password, email_confirmed_at, last_sign_in_at) values ($1, extensions.crypt($2, extensions.gen_salt('bf', 4)), now(), now())`, [OWNER, PW]);
  await c.query('insert into auth.users (email, email_confirmed_at) values ($1, now())', [NEW]);
  await c.query(`with o as (insert into public.organizations (name, slug) values ('Teste', 'teste-senha') returning id)
    insert into public.memberships (organization_id, user_id, role_key) select o.id, u.id, 'owner' from o, auth.users u`);
  await c.end();
  db = new pg.Pool({ connectionString: server.url });

  const shape = (r: { id: string; email: string }) => ({ id: r.id, aud: 'authenticated', email: r.email, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
  auth = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => { raw += d; });
    req.on('end', async () => {
      const url = new URL(req.url!, AUTH);
      const json = (status: number, o: object) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
        const b = JSON.parse(raw);
        const { rows } = await db.query(`select id, email from auth.users where email = $1 and encrypted_password <> '' and extensions.crypt($2, encrypted_password) = encrypted_password`, [b.email, b.password]);
        if (rows[0]) await db.query('update auth.users set last_sign_in_at = now() where id = $1', [rows[0].id]);
        return rows[0] ? json(200, { access_token: jwt(rows[0].id), refresh_token: 'r', token_type: 'bearer', expires_in: 3600, user: shape(rows[0]) }) : json(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      }
      if (url.pathname === '/auth/v1/user') {
        const sub = JSON.parse(Buffer.from(req.headers.authorization!.split('.')[1]!, 'base64url').toString()).sub;
        return json(200, shape((await db.query('select id, email from auth.users where id = $1', [sub])).rows[0]));
      }
      return json(404, {});
    });
  });
  await new Promise<void>((r) => auth!.listen(5314, r));
  app = spawn('npx', ['next', 'start', '-p', '5313'], { cwd: 'apps/web', detached: true, stdio: 'ignore',
    env: { ...process.env, NUTRA_PUBLIC_URL: APP, NUTRA_SUPABASE_URL: AUTH, NUTRA_SUPABASE_ANON_KEY: 'anon', DATABASE_URL: server.url } });
  await expect.poll(() => fetch(`${APP}/nutra/privacidade`).then((r) => r.status, () => 0), { timeout: 25_000 }).toBe(200);
});
test.afterAll(async () => { if (app?.pid) process.kill(-app.pid); auth?.close(); await db?.end(); server?.stop(); });

async function login(page: Page, email: string, password: string) {
  await page.goto(`${APP}/nutra/login`);
  await page.locator('#email').fill(email); await page.locator('#password').fill(password);
  await page.locator('form button').click();
}

test('proprietário define a senha e a pessoa entra só com e-mail e senha', async ({ browser }) => {
  test.skip(!server, 'sem Postgres local');
  const person = await (await browser.newContext()).newPage();
  await login(person, NEW, NEW_PW);
  await expect(person.getByText(/E-mail ou senha incorretos/)).toBeVisible(); // antes: a conta não tem senha

  const owner = await (await browser.newContext()).newPage();
  await login(owner, OWNER, PW);
  await expect(owner).not.toHaveURL(/login/);
  await owner.goto(`${APP}/nutra/admin/permissoes`);
  await expect(owner.getByRole('heading', { name: 'Definir a primeira senha' })).toBeVisible();
  await owner.getByLabel(`Senha de ${NEW}`).fill(NEW_PW);
  await owner.getByRole('button', { name: 'Definir senha' }).click();
  await expect(owner.getByText(/Senha definida/)).toBeVisible();
  await expect(owner.getByRole('button', { name: 'Trocar senha' })).toBeVisible(); // dá para corrigir até o primeiro acesso

  await login(person, NEW, NEW_PW);
  await expect(person).not.toHaveURL(/login/);
  await person.goto(`${APP}/nutra/admin/permissoes`);
  await expect(person.getByRole('heading', { name: /Membros \(2\)/ })).toBeVisible();
  await owner.reload(); // a pessoa entrou: o proprietário não troca mais
  await expect(owner.getByRole('heading', { name: /Membros \(2\)/ })).toBeVisible();
  await expect(owner.getByRole('heading', { name: 'Definir a primeira senha' })).toHaveCount(0);
});
