import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  adAccountsDiscovered, adAppCredentials, adAppStatus, amPlatformAdmin, adLoginToken, addMember, adSyncTargets, beginAdOAuth, chooseAdAccounts, createCampaign, createDemoOrganization,
  attributeInbound, createOrganization, finishAdOAuth, ingestInbound, trafficDashboard, linkPlatformCampaign, listAdAccounts, listAdLogins, listAdSpend, listCampaigns, listIntegrations,
  listPlatformCampaigns, marketingReport, recordAdSpend, removeAdApp, removeAdLogin, saveAdApp, storeAdFx, storeAdLogin, storeAdSync,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());
const ago = (n: number) => { const x = new Date(`${today()}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - n); return x.toISOString().slice(0, 10); };

d('Fase 6 · Conexão Meta/Google Ads no estilo UTMify (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let seller: { id: string; email: string }; let org: string;

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'ads-dono'); seller = await createUser(db, 'ads-vend');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Ads', slug: uniqueSlug('ads') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
  });
  afterAll(() => db.end());

  it('state do OAuth: uso único, mesmo usuário, mesma plataforma', async () => {
    await expect(asUser(db, seller.id, (tx) => beginAdOAuth(tx, org, 'meta'))).rejects.toThrow();
    const s = await asUser(db, owner.id, (tx) => beginAdOAuth(tx, org, 'meta'));
    expect(s).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(await asUser(db, seller.id, (tx) => finishAdOAuth(tx, org, 'meta', s))).toBe(false); // outro usuário
    expect(await asUser(db, owner.id, (tx) => finishAdOAuth(tx, org, 'google', s))).toBe(false); // outra plataforma
    expect(await asUser(db, owner.id, (tx) => finishAdOAuth(tx, org, 'meta', s))).toBe(true);
    expect(await asUser(db, owner.id, (tx) => finishAdOAuth(tx, org, 'meta', s))).toBe(false); // já usado
    expect(await asUser(db, owner.id, (tx) => finishAdOAuth(tx, org, 'meta', 'x'))).toBe(false);
  });

  it('conectar → escolher contas → importar com ligação automática → ROAS; token só no Vault', async () => {
    const loginId = await asUser(db, owner.id, (tx) => storeAdLogin(tx, org, { provider: 'meta', externalUserId: '999', label: 'Fulano', token: 'token-meta-1-teste', expiresAt: null }));
    expect(await asUser(db, owner.id, (tx) => storeAdLogin(tx, org, { provider: 'meta', externalUserId: '999', label: 'Fulano', token: 'token-meta-2-teste', expiresAt: null }))).toBe(loginId);
    expect(await asUser(db, owner.id, (tx) => adLoginToken(tx, org, loginId))).toBe('token-meta-2-teste');
    expect(await asService(db, (tx) => adLoginToken(tx, org, loginId))).toBe('token-meta-2-teste');
    await expect(asUser(db, seller.id, (tx) => adLoginToken(tx, org, loginId))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => tx.query('select * from private.ad_logins'))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => tx.query('select * from vault.secrets'))).rejects.toThrow();
    expect((await asUser(db, owner.id, (tx) => listAdLogins(tx, org)))[0]).not.toHaveProperty('token');

    await asUser(db, owner.id, (tx) => adAccountsDiscovered(tx, org, loginId, [
      { id: 'act_1', name: 'Conta BRL', currency: 'BRL', status: 'Ativa' }, { id: 'act_2', name: 'Conta USD', currency: 'USD', status: 'Ativa' },
      { id: 'act_3', name: 'Outra BRL', currency: 'BRL', status: 'Ativa' },
    ]));
    expect((await asUser(db, owner.id, (tx) => listIntegrations(tx, org))).find((i) => i.provider === 'meta_ads')?.status).toBe('connected');
    const acc = await asUser(db, owner.id, (tx) => listAdAccounts(tx, org));
    const brl = acc.find((a) => a.externalId === 'act_1')!; const usd = acc.find((a) => a.externalId === 'act_2')!; const other = acc.find((a) => a.externalId === 'act_3')!;
    expect(await asUser(db, owner.id, (tx) => chooseAdAccounts(tx, org, { loginId, accountIds: [brl.id, usd.id] }))).toBe(2);
    await expect(asUser(db, seller.id, (tx) => chooseAdAccounts(tx, org, { loginId, accountIds: [other.id] }))).rejects.toThrow();

    // campanha "Stories" já existe no Nutra (com lançamento manual); "Reels" não
    const stories = await asUser(db, owner.id, (tx) => createCampaign(tx, org, { name: 'Stories', platform: 'meta' }));
    await asUser(db, owner.id, (tx) => recordAdSpend(tx, org, { campaignId: stories, day: ago(1), spendCents: '300,00' }));
    const rows = [
      { day: ago(2), campaignId: '501', campaignName: 'Reels', spendCents: 10000, impressions: 1000, clicks: 30, adId: '9001', adName: 'Vídeo depoimento', adsetId: '801', adsetName: 'Mulheres 30+' },
      { day: ago(1), campaignId: '501', campaignName: 'Reels', spendCents: 3000, impressions: 300, clicks: 6, adId: '9001', adName: 'Vídeo depoimento', adsetId: '801', adsetName: 'Mulheres 30+' },
      { day: ago(1), campaignId: '501', campaignName: 'Reels', spendCents: 2000, impressions: 200, clicks: 4, adId: '9002', adName: 'Carrossel', adsetId: '801', adsetName: 'Mulheres 30+' },
      { day: ago(1), campaignId: '502', campaignName: 'STORIES', spendCents: 2000, impressions: 100, clicks: 2 },
    ];
    // conversa chega de um anúncio que ainda não foi importado: fica sem campanha até a importação
    await asService(db, async (tx) => {
      await ingestInbound(tx, org, { waId: '5591971000001', name: 'Contato Teste', externalId: `wamid.ADS${Date.now()}`, kind: 'text', body: 'Oi', at: null });
      await attributeInbound(tx, org, '5591971000001', 'Oi', { sourceId: '9001', sourceType: 'ad', ctwaClid: 'clid-ads', headline: 'Depoimento' });
    });
    const conv = async () => (await asService(db, (tx) => tx.query('select campaign_id, attribution from public.conversations where organization_id = $1 and contact_wa_id = $2', [org, '5591971000001']))).rows[0]!;
    expect((await conv()).campaign_id).toBeNull();
    expect(await asService(db, (tx) => storeAdSync(tx, org, brl.id, ago(89), today(), rows, 'BRL'))).toBe(3);
    // conta em dólar: a importação já grava em reais (US$ 10,00 × PTAX 5,73440 = R$ 57,34) e guarda a cotação usada
    await asService(db, (tx) => storeAdSync(tx, org, usd.id, ago(89), today(), [{ day: ago(1), campaignId: '777', campaignName: 'Dólar', spendCents: 5734, impressions: 1, clicks: 1 }], 'USD'));
    expect(await asService(db, (tx) => storeAdFx(tx, org, usd.id, 'USD', [{ day: ago(1), rate: '5.73440', quoteDate: ago(1), bulletin: 'Fechamento' }], 350))).toBe(1);
    expect((await asUser(db, owner.id, (tx) => tx.query('select currency, rate::text, bulletin, iof_bp from public.ad_fx_daily where ad_account_id = $1', [usd.id]))).rows)
      .toEqual([{ currency: 'USD', rate: '5.73440', bulletin: 'Fechamento', iof_bp: 350 }]);
    await expect(asUser(db, seller.id, (tx) => storeAdFx(tx, org, usd.id, 'USD', [{ day: ago(1), rate: '1.00000', quoteDate: ago(1), bulletin: 'Fechamento' }]))).rejects.toThrow();
    await expect(asService(db, (tx) => storeAdFx(tx, org, usd.id, 'BRL', [{ day: ago(1), rate: '1.00000', quoteDate: ago(1), bulletin: 'Fechamento' }]))).rejects.toThrow();

    const camps = await asUser(db, owner.id, (tx) => listCampaigns(tx, org));
    const reels = camps.find((c) => c.name === 'Reels')!;
    expect(reels.platform).toBe('meta');
    expect(camps.filter((c) => c.name.toLowerCase() === 'stories')).toHaveLength(1); // ligou à existente, não duplicou
    const platform = await asUser(db, owner.id, (tx) => listPlatformCampaigns(tx, org, 30));
    expect(platform.find((p) => p.externalId === '502')?.campaignId).toBe(stories);
    expect(platform.find((p) => p.externalId === '501')?.campaignId).toBe(reels.id);

    // anúncio importado liga a conversa à campanha sem cadastrar o ID na mão; criativos com investimento por anúncio
    expect(await conv()).toMatchObject({ campaign_id: reels.id, attribution: 'ad_referral' });
    const dash = await asUser(db, owner.id, (tx) => trafficDashboard(tx, org, { from: ago(10), to: today() }));
    const ad = dash.ads.find((a) => a.adId === '9001')!;
    expect(ad).toMatchObject({ name: 'Vídeo depoimento', adset: 'Mulheres 30+', campaign: 'Reels', spendCents: 13000, clicks: 36, conversations: 1, orders: 0 });
    expect(ad.profitCents).toBe(-13000);
    expect(dash.ads.find((a) => a.adId === '9002')!.spendCents).toBe(2000);
    await expect(asUser(db, seller.id, (tx) => tx.query('select public.traffic_ads($1,$2,$3)', [org, ago(10), today()]))).rejects.toThrow();

    // relatório: importado entra; manual do mesmo dia/campanha é substituído; conta em dólar soma já convertida
    let rep = await asUser(db, owner.id, (tx) => marketingReport(tx, org, { from: ago(10), to: today() }));
    expect(rep.totals.spendCents).toBe(17000 + 5734);

    // ajuste manual: 501 vai para "Stories"; reimportar não desfaz
    await asUser(db, owner.id, (tx) => linkPlatformCampaign(tx, org, { platformCampaignId: platform.find((p) => p.externalId === '501')!.id, campaignId: stories }));
    await asService(db, (tx) => storeAdSync(tx, org, brl.id, ago(29), today(), rows, 'BRL'));
    expect((await asUser(db, owner.id, (tx) => listPlatformCampaigns(tx, org, 30))).find((p) => p.externalId === '501')?.campaignId).toBe(stories);
    // "fora do relatório" também é respeitado
    await asUser(db, owner.id, (tx) => linkPlatformCampaign(tx, org, { platformCampaignId: platform.find((p) => p.externalId === '502')!.id, campaignId: '' }));
    await asService(db, (tx) => storeAdSync(tx, org, brl.id, ago(29), today(), rows, 'BRL'));
    rep = await asUser(db, owner.id, (tx) => marketingReport(tx, org, { from: ago(10), to: today() }));
    expect(rep.totals.spendCents).toBe(15000 + 5734);

    // desmarcar a conta tira o importado
    await asUser(db, owner.id, (tx) => chooseAdAccounts(tx, org, { loginId, accountIds: [usd.id] }));
    expect((await asUser(db, owner.id, (tx) => listAdSpend(tx, org))).filter((s) => s.source !== 'manual').map((s) => [s.campaignName, s.spendCents])).toEqual([['Dólar', 5734]]);
    await asUser(db, owner.id, (tx) => chooseAdAccounts(tx, org, { loginId, accountIds: [brl.id] }));

    // rotina diária: só contas marcadas com login; com idade mínima, pula as recém-importadas
    expect((await asService(db, (tx) => adSyncTargets(tx))).filter((t) => t.organizationId === org).map((t) => t.accountId)).toEqual([brl.id]);
    expect((await asService(db, (tx) => adSyncTargets(tx, 6))).filter((t) => t.organizationId === org)).toHaveLength(0);

    // desconectar: token apagado do Vault, histórico mantido, integração volta a aguardar
    await asUser(db, owner.id, (tx) => removeAdLogin(tx, org, { loginId }));
    expect(await asUser(db, owner.id, (tx) => listAdLogins(tx, org))).toHaveLength(0);
    expect((await db.pool.query("select count(*)::int n from vault.secrets where secret in ('token-meta-1-teste', 'token-meta-2-teste')")).rows[0].n).toBe(0); // conexão de teste (dona do banco)
    expect((await asUser(db, owner.id, (tx) => listAdSpend(tx, org))).filter((s) => s.source === 'meta_api').length).toBeGreaterThan(0);
    expect((await asUser(db, owner.id, (tx) => listIntegrations(tx, org))).find((i) => i.provider === 'meta_ads')?.status).toBe('awaiting_credentials');
    expect((await asService(db, (tx) => adSyncTargets(tx))).filter((t) => t.organizationId === org)).toHaveLength(0);
  });

  it('organização de demonstração não se conecta a contas reais', async () => {
    const u = await createUser(db, 'ads-demo');
    const demo = await asUser(db, u.id, (tx) => createDemoOrganization(tx));
    await expect(asUser(db, u.id, (tx) => beginAdOAuth(tx, demo, 'meta'))).rejects.toThrow(/demonstração/);
    await expect(asUser(db, u.id, (tx) => storeAdLogin(tx, demo, { provider: 'meta', externalUserId: '1', label: 'x', token: 'token-qualquer', expiresAt: null }))).rejects.toThrow(/demonstração/);
  });

  it('app da plataforma (estilo UTMify): só o administrador da plataforma grava; vale para todas as empresas; chave no Vault', async () => {
    const meta = { provider: 'meta', appId: '1234567890123', secret: 'segredo-do-app-123' };
    // Dono de empresa não é administrador da plataforma: não cadastra app
    expect(await asUser(db, owner.id, (tx) => amPlatformAdmin(tx))).toBe(false);
    await expect(asUser(db, owner.id, (tx) => saveAdApp(tx, meta, 'App'))).rejects.toThrow(/administrador da plataforma/);
    const admin = await createUser(db, 'ads-plataforma');
    await db.pool.query('insert into private.platform_admins (user_id) values ($1)', [admin.id]);
    expect(await asUser(db, admin.id, (tx) => amPlatformAdmin(tx))).toBe(true);
    await expect(asUser(db, admin.id, (tx) => saveAdApp(tx, { ...meta, appId: 'abc' }, null))).rejects.toThrow(/só números/);
    // A tela passa o valor já validado (developerToken: null no app da Meta): precisa ser aceito
    await asUser(db, admin.id, (tx) => saveAdApp(tx, { ...meta, developerToken: null }, 'Renowa Nutra'));
    // Qualquer usuário vê que está liberado (sem a chave)
    const st = await asUser(db, seller.id, (tx) => adAppStatus(tx));
    expect(st).toEqual([expect.objectContaining({ provider: 'meta', appId: '1234567890123', appName: 'Renowa Nutra' })]);
    expect(JSON.stringify(st)).not.toContain('segredo');
    // A chave só sai para quem age por uma empresa com permissão de marketing (ou serviço)
    expect(await asUser(db, owner.id, (tx) => adAppCredentials(tx, org, 'meta'))).toMatchObject({ appId: '1234567890123', secret: 'segredo-do-app-123' });
    expect(await asService(db, (tx) => adAppCredentials(tx, org, 'meta'))).toMatchObject({ secret: 'segredo-do-app-123' });
    await expect(asUser(db, seller.id, (tx) => adAppCredentials(tx, org, 'meta'))).rejects.toThrow();
    const other = await createUser(db, 'ads-outra');
    await allowOrgCreation(db, other.id);
    const org2 = await asUser(db, other.id, (tx) => createOrganization(tx, { name: 'Outra', slug: uniqueSlug('ads2') }));
    expect(await asUser(db, other.id, (tx) => adAppCredentials(tx, org2, 'meta'))).toMatchObject({ appId: '1234567890123' }); // mesmo app para todas
    await expect(asUser(db, other.id, (tx) => adAppCredentials(tx, org, 'meta'))).rejects.toThrow(); // mas não age por empresa alheia
    // Trocar mantém um só segredo no Vault
    await asUser(db, admin.id, (tx) => saveAdApp(tx, { ...meta, secret: 'segredo-novo-456' }, null));
    expect((await asUser(db, owner.id, (tx) => adAppCredentials(tx, org, 'meta')))!.secret).toBe('segredo-novo-456');
    expect((await db.pool.query("select count(*)::int n from vault.secrets where secret like 'segredo-%'")).rows[0].n).toBe(1);
    await expect(asUser(db, admin.id, (tx) => saveAdApp(tx, { provider: 'google', appId: 'x.com', secret: 'segredo-google' }, null))).rejects.toThrow(/googleusercontent/);
    await expect(asUser(db, owner.id, (tx) => removeAdApp(tx, { provider: 'meta' }))).rejects.toThrow(/administrador da plataforma/);
    await asUser(db, admin.id, (tx) => removeAdApp(tx, { provider: 'meta' }));
    expect(await asUser(db, owner.id, (tx) => adAppCredentials(tx, org, 'meta'))).toBeNull();
    expect((await db.pool.query("select count(*)::int n from vault.secrets where secret like 'segredo-%'")).rows[0].n).toBe(0);
  });
});
