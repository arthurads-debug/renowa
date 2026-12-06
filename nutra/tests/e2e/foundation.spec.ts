import { expect, test } from '@playwright/test';

test('sem credenciais, qualquer rota leva à tela "Aguardando credenciais"', async ({ page }) => {
  for (const path of ['/nutra', '/nutra/admin/permissoes', '/nutra/admin/auditoria', '/nutra/login']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/nutra\/aguardando-credenciais$/);
  }
  await expect(page.getByRole('heading', { name: /Aguardando credenciais/ })).toBeVisible();
  const list = page.getByTestId('config-list');
  for (const v of ['NUTRA_SUPABASE_URL', 'NUTRA_SUPABASE_ANON_KEY', 'DATABASE_URL']) await expect(list).toContainText(v);
  await expect(list.getByText('Aguardando credenciais')).toHaveCount(3);
});

test('cabeçalhos de segurança presentes e sem x-powered-by', async ({ request }) => {
  const r = await request.get('/nutra/aguardando-credenciais');
  expect(r.status()).toBe(200);
  const h = r.headers();
  expect(h['x-frame-options']).toBe('DENY');
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['x-robots-tag']).toContain('noindex');
  expect(h['x-powered-by']).toBeUndefined();
});

test('nenhuma variável de ambiente sensível vaza no HTML', async ({ page }) => {
  await page.goto('/nutra/aguardando-credenciais');
  const html = await page.content();
  expect(html).not.toMatch(/service_role|SERVICE_ROLE|postgres:\/\//);
});

test('fora do basePath não há app', async ({ request }) => {
  const r = await request.get('/admin/permissoes', { maxRedirects: 0 });
  expect(r.status()).toBe(404);
});

test('Privacidade e Exclusão de dados são públicas (exigidas pela Meta), sem login', async ({ page }) => {
  for (const [path, title] of [['/nutra/privacidade', 'Política de Privacidade'], ['/nutra/exclusao-de-dados', 'Exclusão de dados']] as const) {
    const r = await page.goto(path);
    expect(r?.status()).toBe(200);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  }
});
