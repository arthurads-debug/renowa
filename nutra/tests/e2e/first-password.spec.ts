import { expect, test } from '@playwright/test';
import { startApp, type E2eApp } from '../support/e2e-app';

// Do começo ao fim: o proprietário define a primeira senha na tela e a pessoa entra só com e-mail e senha.
const OWNER = 'dono@teste.local'; const NEW = 'nova@teste.local'; const PW = 'dono-senha-1'; const NEW_PW = 'Primeira çenha 1';
let app: E2eApp | null;

test.setTimeout(60_000); // a cena 3D do login é lenta com vários navegadores ao mesmo tempo

test.beforeAll(async () => {
  app = await startApp(5313);
  if (!app) return;
  await app.db.query(`insert into auth.users (email, encrypted_password, email_confirmed_at, last_sign_in_at) values ($1, extensions.crypt($2, extensions.gen_salt('bf', 4)), now(), now())`, [OWNER, PW]);
  await app.db.query('insert into auth.users (email, email_confirmed_at) values ($1, now())', [NEW]);
  await app.db.query(`with o as (insert into public.organizations (name, slug) values ('Teste', 'teste-senha') returning id)
    insert into public.memberships (organization_id, user_id, role_key) select o.id, u.id, 'owner' from o, auth.users u`);
});
test.afterAll(() => app?.stop());

test('proprietário define a senha e a pessoa entra só com e-mail e senha', async ({ browser }) => {
  test.skip(!app, 'sem Postgres local');
  const person = await (await browser.newContext()).newPage();
  await app!.login(person, NEW, NEW_PW);
  await expect(person.getByText(/E-mail ou senha incorretos/)).toBeVisible(); // antes: a conta não tem senha

  const owner = await (await browser.newContext()).newPage();
  await app!.login(owner, OWNER, PW);
  await expect(owner).not.toHaveURL(/login/);
  await owner.goto(`${app!.url}/nutra/admin/permissoes`);
  await expect(owner.getByRole('heading', { name: 'Definir a primeira senha' })).toBeVisible();
  await owner.getByLabel(`Senha de ${NEW}`).fill(NEW_PW);
  await owner.getByRole('button', { name: 'Definir senha' }).click();
  await expect(owner.getByText(/Senha definida/)).toBeVisible();
  await expect(owner.getByRole('button', { name: 'Trocar senha' })).toBeVisible(); // dá para corrigir até o primeiro acesso

  await app!.login(person, NEW, NEW_PW);
  await expect(person).not.toHaveURL(/login/);
  await person.goto(`${app!.url}/nutra/admin/permissoes`);
  await expect(person.getByRole('heading', { name: /Membros \(2\)/ })).toBeVisible();
  await owner.reload(); // a pessoa entrou: o proprietário não troca mais
  await expect(owner.getByRole('heading', { name: /Membros \(2\)/ })).toBeVisible();
  await expect(owner.getByRole('heading', { name: 'Definir a primeira senha' })).toHaveCount(0);
});
