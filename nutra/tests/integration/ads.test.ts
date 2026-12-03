import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  adAccountsDiscovered, adLoginCiphertext, addMember, adoptPlatformCampaign, adSyncTargets, createCampaign, createDemoOrganization, createOrganization,
  linkPlatformCampaign, listAdAccounts, listAdLogins, listAdSpend, listIntegrations, listPlatformCampaigns, marketingReport, recordAdSpend,
  removeAdLogin, saveAdLogin, setAdAccountEnabled, storeAdSync,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());
const ago = (n: number) => { const x = new Date(`${today()}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - n); return x.toISOString().slice(0, 10); };
const CT = 'v1.aaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbbbbbbbb.cccccccccccc'; // cifra simulada (o banco não decifra)

d('Fase 6 · Conexão Meta/Google Ads (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let seller: { id: string; email: string }; let org: string;

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'ads-dono'); seller = await createUser(db, 'ads-vend');
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Ads', slug: uniqueSlug('ads') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
  });
  afterAll(() => db.end());

  it('login → contas → importação → ligação → investimento e ROAS; token nunca legível pela tela', async () => {
    const loginId = await asUser(db, owner.id, (tx) => saveAdLogin(tx, org, { provider: 'meta', externalUserId: '999', label: 'Fulano', ciphertext: CT, expiresAt: null }));
    // mesmo usuário da plataforma → mesmo login
    expect(await asUser(db, owner.id, (tx) => saveAdLogin(tx, org, { provider: 'meta', externalUserId: '999', label: 'Fulano', ciphertext: CT, expiresAt: null }))).toBe(loginId);
    // tabela de tokens fica fora do alcance de usuários
    await expect(asUser(db, owner.id, (tx) => tx.query('select * from private.ad_logins'))).rejects.toThrow();
    // quem não gerencia marketing não lê o token cifrado
    await expect(asUser(db, seller.id, (tx) => adLoginCiphertext(tx, org, loginId))).rejects.toThrow();
    expect(await asUser(db, owner.id, (tx) => adLoginCiphertext(tx, org, loginId))).toBe(CT);

    await asUser(db, owner.id, (tx) => adAccountsDiscovered(tx, org, loginId, [
      { id: 'act_1', name: 'Conta BRL', currency: 'BRL', status: 'Ativa' }, { id: 'act_2', name: 'Conta USD', currency: 'USD', status: 'Ativa' },
    ]));
    const integ = await asUser(db, owner.id, (tx) => listIntegrations(tx, org));
    expect(integ.find((i) => i.provider === 'meta_ads')?.status).toBe('connected');
    const accounts = await asUser(db, owner.id, (tx) => listAdAccounts(tx, org));
    const brl = accounts.find((a) => a.externalId === 'act_1')!; const usd = accounts.find((a) => a.externalId === 'act_2')!;
    expect(brl.enabled).toBe(false);
    await asUser(db, owner.id, (tx) => setAdAccountEnabled(tx, org, { accountId: brl.id, enabled: 'true' }));
    await asUser(db, owner.id, (tx) => setAdAccountEnabled(tx, org, { accountId: usd.id, enabled: 'true' }));

    // importação (como o serviço faria na rotina diária)
    const rows = [
      { day: ago(2), campaignId: '501', campaignName: 'Reels', spendCents: 10000, impressions: 1000, clicks: 30 },
      { day: ago(1), campaignId: '501', campaignName: 'Reels v2', spendCents: 5000, impressions: 500, clicks: 10 },
      { day: ago(1), campaignId: '502', campaignName: 'Stories', spendCents: 2000, impressions: 100, clicks: 2 },
    ];
    expect(await asService(db, (tx) => storeAdSync(tx, org, brl.id, ago(29), today(), rows, 'BRL'))).toBe(3);
    await asService(db, (tx) => storeAdSync(tx, org, usd.id, ago(29), today(), [{ day: ago(1), campaignId: '777', campaignName: 'Fora', spendCents: 99999, impressions: 1, clicks: 1 }], 'USD'));
    const platform = await asUser(db, owner.id, (tx) => listPlatformCampaigns(tx, org, 30));
    expect(platform.find((p) => p.externalId === '501')?.name).toBe('Reels v2');
    expect(platform.find((p) => p.externalId === '501')?.spendCents).toBe(15000);
    // nada ligado ainda → nenhum investimento importado
    expect((await asUser(db, owner.id, (tx) => listAdSpend(tx, org))).filter((s) => s.source !== 'manual')).toHaveLength(0);

    // ligar 501 a uma campanha existente (com lançamento manual no mesmo dia) e adotar 502
    const camp = await asUser(db, owner.id, (tx) => createCampaign(tx, org, { name: 'Colágeno', platform: 'meta' }));
    await asUser(db, owner.id, (tx) => recordAdSpend(tx, org, { campaignId: camp, day: ago(1), spendCents: '300,00' }));
    const p501 = platform.find((p) => p.externalId === '501')!; const p502 = platform.find((p) => p.externalId === '502')!;
    await asUser(db, owner.id, (tx) => linkPlatformCampaign(tx, org, { platformCampaignId: p501.id, campaignId: camp }));
    const adopted = await asUser(db, owner.id, (tx) => adoptPlatformCampaign(tx, org, { platformCampaignId: p502.id }));
    const usdPc = platform.find((p) => p.externalId === '777')!;
    await asUser(db, owner.id, (tx) => linkPlatformCampaign(tx, org, { platformCampaignId: usdPc.id, campaignId: camp }));

    const spend = await asUser(db, owner.id, (tx) => listAdSpend(tx, org));
    expect(spend.filter((s) => s.source === 'meta_api').map((s) => [s.campaignId, s.day, s.spendCents]).sort()).toEqual(
      [[adopted, ago(1), 2000], [camp, ago(1), 5000], [camp, ago(2), 10000]].sort());
    // relatório: importado substitui o manual do mesmo dia; conta em USD não soma
    const rep = await asUser(db, owner.id, (tx) => marketingReport(tx, org, { from: ago(10), to: today() }));
    expect(rep.totals.spendCents).toBe(17000);

    // nova importação do mesmo período corrige valores e remove dia que sumiu
    await asService(db, (tx) => storeAdSync(tx, org, brl.id, ago(29), today(), [rows[0]!], 'BRL'));
    const rep2 = await asUser(db, owner.id, (tx) => marketingReport(tx, org, { from: ago(10), to: today() }));
    expect(rep2.totals.spendCents).toBe(10000 + 30000); // dia 1 volta a valer o manual

    // desligar a conta tira o importado
    await asUser(db, owner.id, (tx) => setAdAccountEnabled(tx, org, { accountId: brl.id, enabled: 'false' }));
    expect((await asUser(db, owner.id, (tx) => listAdSpend(tx, org))).filter((s) => s.source !== 'manual')).toHaveLength(0);
    await asUser(db, owner.id, (tx) => setAdAccountEnabled(tx, org, { accountId: brl.id, enabled: 'true' }));

    // rotina diária enxerga só contas ativas com login
    const targets = await asService(db, (tx) => adSyncTargets(tx));
    expect(targets.filter((t) => t.organizationId === org).map((t) => t.accountId).sort()).toEqual([brl.id, usd.id].sort());

    // vendedor não gerencia
    await expect(asUser(db, seller.id, (tx) => setAdAccountEnabled(tx, org, { accountId: brl.id, enabled: 'false' }))).rejects.toThrow();
    await expect(asUser(db, seller.id, (tx) => saveAdLogin(tx, org, { provider: 'google', externalUserId: 'x', label: 'x', ciphertext: CT, expiresAt: null }))).rejects.toThrow();

    // desconectar: token apagado, histórico mantido, integração volta a aguardar
    await asUser(db, owner.id, (tx) => removeAdLogin(tx, org, { loginId }));
    expect(await asUser(db, owner.id, (tx) => listAdLogins(tx, org))).toHaveLength(0);
    expect((await asUser(db, owner.id, (tx) => listAdSpend(tx, org))).filter((s) => s.source === 'meta_api').length).toBeGreaterThan(0);
    expect((await asUser(db, owner.id, (tx) => listIntegrations(tx, org))).find((i) => i.provider === 'meta_ads')?.status).toBe('awaiting_credentials');
    expect((await asService(db, (tx) => adSyncTargets(tx))).filter((t) => t.organizationId === org)).toHaveLength(0);
  });

  it('organização de demonstração não se conecta a contas reais', async () => {
    const u = await createUser(db, 'ads-demo');
    const demo = await asUser(db, u.id, (tx) => createDemoOrganization(tx));
    await expect(asUser(db, u.id, (tx) => saveAdLogin(tx, demo, { provider: 'meta', externalUserId: '1', label: 'x', ciphertext: CT, expiresAt: null }))).rejects.toThrow(/demonstração/);
  });
});
