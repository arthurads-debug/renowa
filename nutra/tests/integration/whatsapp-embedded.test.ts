import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addMember, adAppStatus, connectWhatsappEmbedded, createDemoOrganization, createOrganization, disconnectWhatsapp, platformMetaSecret,
  platformWhatsappStatus, saveAdApp, savePlatformWhatsappConfig, whatsappConnection, whatsappOrgToken,
} from '@nutra/domain';
import { whatsapp } from '@nutra/integrations';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const digits = (n: number) => Array.from({ length: n }, (_, i) => (i === 0 ? 1 + Math.floor(Math.random() * 9) : Math.floor(Math.random() * 10))).join('');

/** Meta falsa: responde conforme a rota; registra as chamadas. */
function fakeMeta(handler: (url: string, init: RequestInit) => { status: number; body: unknown }) {
  const calls: { url: string; method: string; body: string | null; auth: string | null }[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', body: init.body ? String(init.body) : null, auth: new Headers(init.headers).get('authorization') });
    const r = handler(String(url), init);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe('Cadastro incorporado: chamadas à Meta (sem banco)', () => {
  it('troca o código pelo token com o ID e a chave do app; erro vira mensagem clara', async () => {
    const ok = fakeMeta(() => ({ status: 200, body: { access_token: 'EAAGtokenDeNegocio123456', token_type: 'bearer' } }));
    expect(await whatsapp.waExchangeCode('111222333', 'chave-app', 'codigo-123', 'v27.0', ok.f)).toBe('EAAGtokenDeNegocio123456');
    const u = new URL(ok.calls[0]!.url);
    expect(u.pathname).toBe('/v27.0/oauth/access_token');
    expect(Object.fromEntries(u.searchParams)).toEqual({ client_id: '111222333', client_secret: 'chave-app', code: 'codigo-123' });
    const bad = fakeMeta(() => ({ status: 400, body: { error: { code: 100, message: 'This authorization code has expired.' } } }));
    await expect(whatsapp.waExchangeCode('111222333', 'chave-app', 'velho', 'v27.0', bad.f)).rejects.toThrow(/5 minutos/);
  });

  it('registra o número com o PIN de 6 dígitos', async () => {
    const m = fakeMeta(() => ({ status: 200, body: { success: true } }));
    await whatsapp.waRegister({ token: 'EAAGtoken', version: 'v27.0' }, '1098765432', '123456', m.f);
    expect(m.calls[0]).toMatchObject({ method: 'POST', auth: 'Bearer EAAGtoken' });
    expect(m.calls[0]!.url).toContain('/v27.0/1098765432/register');
    expect(JSON.parse(m.calls[0]!.body!)).toEqual({ messaging_product: 'whatsapp', pin: '123456' });
    const no = fakeMeta(() => ({ status: 200, body: { success: false } }));
    await expect(whatsapp.waRegister({ token: 'EAAGtoken', version: 'v27.0' }, '1098765432', '123456', no.f)).rejects.toThrow(/registro/);
  });
});

d('WhatsApp pelo cadastro incorporado (Postgres real)', () => {
  let db: Db; let org: string; let demo: string;
  let owner: { id: string; email: string }; let seller: { id: string; email: string }; let admin: { id: string; email: string };
  const phone = digits(15); const waba = digits(15);
  const tokenA = 'EAAGtokenEmpresaA' + digits(20); const tokenB = 'EAAGtokenEmpresaB' + digits(20);
  const conn = (token: string, over: Partial<Parameters<typeof connectWhatsappEmbedded>[2]> = {}) =>
    ({ token, pin: '654321', phoneNumberId: phone, display: '+55 91 98888-0000', wabaId: waba, businessId: digits(15), ...over });
  const waSecrets = async () => Number((await db.pool.query("select count(*) n from vault.secrets where name like 'nutra_wa_%'")).rows[0]!.n);

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'wae-dono'); seller = await createUser(db, 'wae-vend'); admin = await createUser(db, 'wae-plat');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'WhatsApp incorporado', slug: uniqueSlug('wae') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    demo = await asUser(db, owner.id, (tx) => createDemoOrganization(tx));
    await db.pool.query('insert into private.platform_admins (user_id) values ($1) on conflict do nothing', [admin.id]);
    if (!(await asUser(db, admin.id, (tx) => adAppStatus(tx))).some((a) => a.provider === 'meta')) {
      await asUser(db, admin.id, (tx) => saveAdApp(tx, { provider: 'meta', appId: '1234567890123', secret: 'segredo-do-app-wae', developerToken: null }, 'Renowa'));
    }
  });
  afterAll(() => db.end());

  it('ID da configuração: só o administrador da plataforma grava; qualquer usuário lê o ID do app e da configuração (sem chave)', async () => {
    await expect(asUser(db, owner.id, (tx) => savePlatformWhatsappConfig(tx, '998877665544'))).rejects.toThrow(/administrador da plataforma/);
    await expect(asUser(db, admin.id, (tx) => savePlatformWhatsappConfig(tx, 'abc123'))).rejects.toThrow(/só números/);
    await asUser(db, admin.id, (tx) => savePlatformWhatsappConfig(tx, ' 998877665544 '));
    const st = await asUser(db, seller.id, (tx) => platformWhatsappStatus(tx));
    expect(st.configId).toBe('998877665544');
    expect(st.appId).toMatch(/^[0-9]+$/);
    expect(JSON.stringify(st)).not.toContain('segredo');
    // segredo do app: só o serviço (webhooks)
    await expect(asUser(db, admin.id, (tx) => platformMetaSecret(tx))).rejects.toThrow();
    expect(await asService(db, (tx) => platformMetaSecret(tx))).toBeTruthy();
  });

  it('conecta: token e PIN no Vault, número ligado; vendedor e demonstração não conectam; token inválido recusado', async () => {
    await expect(asUser(db, seller.id, (tx) => connectWhatsappEmbedded(tx, org, conn(tokenA)))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => connectWhatsappEmbedded(tx, demo, conn(tokenA, { phoneNumberId: digits(15) })))).rejects.toThrow(/demonstração/);
    await expect(asUser(db, owner.id, (tx) => connectWhatsappEmbedded(tx, org, conn('token com espaço e curto')))).rejects.toThrow(/token do WhatsApp inválido/);
    await expect(asUser(db, owner.id, (tx) => connectWhatsappEmbedded(tx, org, conn(tokenA, { pin: '12' })))).rejects.toThrow(/PIN/);
    const before = await waSecrets();
    await asUser(db, owner.id, (tx) => connectWhatsappEmbedded(tx, org, conn(tokenA)));
    expect(await waSecrets()).toBe(before + 2);
    const wa = await asUser(db, owner.id, (tx) => whatsappConnection(tx, org));
    expect(wa).toMatchObject({ status: 'connected', phoneNumberId: phone, wabaId: waba, display: '+55 91 98888-0000' });
    const row = (await db.pool.query("select config from public.integration_connections where organization_id = $1 and provider = 'whatsapp_cloud'", [org])).rows[0]!;
    expect(row.config.mode).toBe('embedded');
    expect(JSON.stringify(row)).not.toContain(tokenA);
    // o usuário não lê o token; o serviço lê
    await expect(asUser(db, owner.id, (tx) => whatsappOrgToken(tx, org))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => tx.query('select * from private.whatsapp_tokens'))).rejects.toThrow();
    expect(await asService(db, (tx) => whatsappOrgToken(tx, org))).toBe(tokenA);
  });

  it('reconectar troca o token no mesmo segredo (sem acumular no Vault); desconectar apaga token e PIN', async () => {
    const before = await waSecrets();
    await asUser(db, owner.id, (tx) => connectWhatsappEmbedded(tx, org, conn(tokenB, { pin: null })));
    expect(await waSecrets()).toBe(before);
    expect(await asService(db, (tx) => whatsappOrgToken(tx, org))).toBe(tokenB);
    const t = (await db.pool.query('select pin_id from private.whatsapp_tokens where organization_id = $1', [org])).rows[0]!;
    expect(t.pin_id).not.toBeNull(); // PIN anterior mantido quando o registro não foi refeito
    await expect(asUser(db, seller.id, (tx) => disconnectWhatsapp(tx, org))).rejects.toThrow();
    await asUser(db, owner.id, (tx) => disconnectWhatsapp(tx, org));
    expect(await waSecrets()).toBe(before - 2);
    expect(await asService(db, (tx) => whatsappOrgToken(tx, org))).toBeNull();
    expect((await asUser(db, owner.id, (tx) => whatsappConnection(tx, org))).status).toBe('awaiting_credentials');
  });
});
