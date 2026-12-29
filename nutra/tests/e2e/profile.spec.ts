import { expect, test } from '@playwright/test';
import { startApp, type E2eApp } from '../support/e2e-app';

// Cada pessoa cuida do próprio perfil: nome, WhatsApp, foto (cortada no aparelho) e senha.
const OWNER = 'dono@teste.local'; const SELLER = 'vendedora@teste.local'; const PW = 'senha-antiga-1'; const NEW_PW = 'senha-nova-22';
let app: E2eApp | null;

test.setTimeout(60_000);

test.beforeAll(async () => {
  app = await startApp(5321);
  if (!app) return;
  await app.db.query(`insert into auth.users (email, encrypted_password, email_confirmed_at, last_sign_in_at)
    select e, extensions.crypt($1, extensions.gen_salt('bf', 4)), now(), now() from unnest($2::text[]) e`, [PW, [OWNER, SELLER]]);
  await app.db.query(`with o as (insert into public.organizations (name, slug) values ('Teste', 'teste-perfil') returning id)
    insert into public.memberships (organization_id, user_id, role_key) select o.id, u.id, case u.email when $1 then 'owner' else 'seller' end from o, auth.users u`, [OWNER]);
});
test.afterAll(() => app?.stop());

test('nome, WhatsApp, foto e senha', async ({ browser }) => {
  test.skip(!app, 'sem Postgres local');
  const url = app!.url; const { db } = app!;
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  await app!.login(page, SELLER, PW);
  await page.getByRole('link', { name: /Completar perfil/ }).click();
  await expect(page).toHaveURL(`${url}/nutra/perfil`);

  await page.getByLabel('Nome completo').fill('Ana Souza');
  await page.getByLabel('WhatsApp').fill('98765-4321'); // sem DDD: recusa, mas não apaga o que foi digitado
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByText(/WhatsApp inválido: use DDD/)).toBeVisible();
  await expect(page.getByLabel('Nome completo')).toHaveValue('Ana Souza'); await expect(page.getByLabel('WhatsApp')).toHaveValue('98765-4321');

  await page.getByLabel('Nome completo').fill('  Ana   Souza Lima ');
  await page.getByLabel('WhatsApp').fill('(11) 98765-4321');
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByText('Perfil salvo.')).toBeVisible();
  await expect(page.locator('aside').getByText('Ana', { exact: true })).toBeVisible(); // o menu já mostra o nome
  await expect(page.getByLabel('Nome completo')).toHaveValue('Ana Souza Lima');
  expect((await db.query(`select p.full_name, m.whatsapp from public.profiles p join public.memberships m on m.user_id = p.id where p.email = $1`, [SELLER])).rows[0]).toEqual({ full_name: 'Ana Souza Lima', whatsapp: '5511987654321' });

  // Foto grande, em pé e em PNG: sai quadrada, pequena e em JPEG
  const png = Buffer.from(await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1500; c.height = 2400; const g = c.getContext('2d')!;
    g.fillStyle = '#c00'; g.fillRect(0, 0, 1500, 2400); g.fillStyle = '#0a0'; g.fillRect(0, 300, 1500, 1500);
    return c.toDataURL('image/png').split(',')[1]!;
  }), 'base64');
  await page.getByLabel('Foto do perfil').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByText('Foto atualizada.')).toBeVisible();
  const { jpeg } = (await db.query('select jpeg from public.profile_photos')).rows[0];
  expect(jpeg.subarray(0, 3).toString('hex')).toBe('ffd8ff'); expect(jpeg.length).toBeLessThan(60_000);
  const photo = page.locator('aside [data-photo]');
  const src = (await photo.evaluate((e) => /url\("(.+)"\)/.exec((e as HTMLElement).style.backgroundImage)![1]!));
  expect(src).toMatch(/^\/nutra\/api\/perfil\/foto\/[0-9a-f-]{36}\?v=[0-9a-f]{16}$/);
  expect(await page.evaluate(async (src) => { // o corte pegou a faixa verde inteira, sem o vermelho
    const i = new Image(); i.src = src; await i.decode(); if (i.naturalWidth !== 384 || i.naturalHeight !== 384) return false;
    const c = document.createElement('canvas'); c.width = c.height = 384; const g = c.getContext('2d')!; g.drawImage(i, 0, 0);
    return [4, 192, 379].every((y) => { const [r, gr] = g.getImageData(192, y, 1, 1).data; return gr! > 120 && r! < 60; });
  }, src)).toBe(true);

  await page.getByLabel('Foto do perfil').setInputFiles({ name: 'nota.png', mimeType: 'image/png', buffer: Buffer.from('isto não é imagem') });
  await expect(page.getByText(/Não consegui abrir esta imagem/)).toBeVisible();

  // A equipe vê nome e foto; quem está fora do login, não
  const owner = await (await browser.newContext()).newPage();
  await app!.login(owner, OWNER, PW); await expect(owner).not.toHaveURL(/login/);
  for (const path of ['equipe', 'admin/permissoes']) {
    await owner.goto(`${url}/nutra/${path}`);
    await expect(owner.locator('main [data-photo]')).toHaveCount(1);
    expect(await owner.evaluate(async (src) => { const i = new Image(); i.src = src; await i.decode(); return i.naturalWidth; }, src)).toBe(384);
    await expect(owner.locator('main').getByText('Ana Souza Lima')).toBeVisible();
  }
  expect((await fetch(`${url}${src}`, { redirect: 'manual' })).status).toBe(307);

  // Senha: pede a atual, troca e desconecta os outros aparelhos
  await page.getByText('Trocar senha').click();
  const change = async (current: string, next: string, again = next) => {
    await page.getByLabel('Senha atual').fill(current); await page.getByLabel('Nova senha', { exact: true }).fill(next); await page.getByLabel('Repita a nova senha').fill(again);
    await page.getByRole('button', { name: 'Salvar nova senha' }).click();
  };
  await change('errada-errada', NEW_PW); await expect(page.getByText('A senha atual não confere.')).toBeVisible();
  await change(PW, NEW_PW, 'outra-coisa-1'); await expect(page.getByText('As senhas novas não conferem.')).toBeVisible();
  await change(PW, NEW_PW); await expect(page.getByText(/Senha trocada\. Os outros aparelhos/)).toBeVisible();
  expect(app!.signedOut).toContain('others');
  await page.reload(); await expect(page).toHaveURL(`${url}/nutra/perfil`); // continua conectada aqui
  const again = await (await browser.newContext()).newPage();
  await app!.login(again, SELLER, PW); await expect(again.getByText(/E-mail ou senha incorretos/)).toBeVisible();
  await app!.login(again, SELLER, NEW_PW); await expect(again).not.toHaveURL(/login/);

  page.on('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Remover' }).click();
  await expect(page.getByText('Foto removida.')).toBeVisible();
  await expect(photo).toHaveCount(0);
  await expect(page.locator('aside').getByText('AL', { exact: true })).toBeVisible(); // volta às iniciais
});

test('no celular: abre pelo Menu e cabe na tela', async ({ browser }) => {
  test.skip(!app, 'sem Postgres local');
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await app!.login(page, OWNER, PW); await expect(page).not.toHaveURL(/login/);
  await page.goto(`${app!.url}/nutra/menu`);
  await page.getByRole('link', { name: /Completar perfil/ }).click();
  await expect(page.getByRole('heading', { name: 'Meu perfil' }).filter({ visible: true })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('link', { name: 'Voltar' }).click();
  await expect(page).toHaveURL(/\/menu$/);
});
