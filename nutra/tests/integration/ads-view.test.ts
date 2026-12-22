import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  adAccountsDiscovered, adCampaignsPanel, attributeInbound, chooseAdAccounts, chooseAdCampaigns, listPlatformCampaigns, listSellerCampaigns,  createOrganization, executiveSummary, ingestInbound, listAdAccounts,
  marketingReport, myPermissions, storeAdLogin, storeAdSync, trafficDashboard,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());

d('Visualização por perfil/conta de anúncio (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let org: string; let a1: string; let a2: string;
  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'view-dono');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Visão', slug: uniqueSlug('visao') }));
    // dois perfis do Facebook, cada um com sua conta
    const l1 = await asUser(db, owner.id, (tx) => storeAdLogin(tx, org, { provider: 'meta', externalUserId: '101', label: 'Perfil A', token: 'token-view-a-teste', expiresAt: null }));
    const l2 = await asUser(db, owner.id, (tx) => storeAdLogin(tx, org, { provider: 'meta', externalUserId: '202', label: 'Perfil B', token: 'token-view-b-teste', expiresAt: null }));
    await asUser(db, owner.id, (tx) => adAccountsDiscovered(tx, org, l1, [{ id: 'act_101', name: 'Conta A', currency: 'BRL', status: 'Ativa' }]));
    await asUser(db, owner.id, (tx) => adAccountsDiscovered(tx, org, l2, [{ id: 'act_202', name: 'Conta B', currency: 'USD', status: 'Ativa' }]));
    const acc = await asUser(db, owner.id, (tx) => listAdAccounts(tx, org));
    a1 = acc.find((a) => a.externalId === 'act_101')!.id; a2 = acc.find((a) => a.externalId === 'act_202')!.id;
    await asUser(db, owner.id, (tx) => chooseAdAccounts(tx, org, { loginId: l1, accountIds: [a1] }));
    await asUser(db, owner.id, (tx) => chooseAdAccounts(tx, org, { loginId: l2, accountIds: [a2] }));
    await asService(db, (tx) => storeAdSync(tx, org, a1, today(), today(), [
      { day: today(), campaignId: 'c1', campaignName: 'Campanha A', spendCents: 10000, impressions: 1000, clicks: 10, adId: 'ad-a', adName: 'Anúncio A' }], 'BRL'));
    await asService(db, (tx) => storeAdSync(tx, org, a2, today(), today(), [
      { day: today(), campaignId: 'c2', campaignName: 'Campanha B', spendCents: 5734, impressions: 500, clicks: 5, adId: 'ad-b', adName: 'Anúncio B' }], 'USD'));
    // uma conversa de cada anúncio
    await asService(db, async (tx) => {
      for (const [wa, ad] of [['5591972000001', 'ad-a'], ['5591972000002', 'ad-b']] as const) {
        await ingestInbound(tx, org, { waId: wa, name: 'Contato Teste', externalId: `wamid.VIEW${wa}`, kind: 'text', body: 'Oi', at: null });
        await attributeInbound(tx, org, wa, 'Oi', { sourceId: ad, sourceType: 'ad', ctwaClid: `clid-${ad}`, headline: ad });
      }
    });
  });
  afterAll(() => db.end());
  const p = { from: today(), to: today() };

  it('todas as contas somam; um perfil/conta mostra só o dele (investimento, campanhas, anúncios e conversas)', async () => {
    const all = await asUser(db, owner.id, (tx) => marketingReport(tx, org, p));
    expect(all.totals.spendCents).toBe(15734);
    expect(all.totals.conversations).toBe(2);

    const onlyA = await asUser(db, owner.id, (tx) => marketingReport(tx, org, { ...p, accounts: [a1] }));
    expect(onlyA.totals.spendCents).toBe(10000);
    expect(onlyA.totals.conversations).toBe(1);
    expect(onlyA.rows.map((r) => r.label)).toEqual(['Campanha A']);

    const dash = await asUser(db, owner.id, (tx) => trafficDashboard(tx, org, { ...p, accounts: [a2] }));
    expect(dash.totals.spendCents).toBe(5734);
    expect(dash.ads.map((a) => a.adId)).toEqual(['ad-b']);
    expect(dash.ads[0]!.conversations).toBe(1);

    const panel = await asUser(db, owner.id, (tx) => adCampaignsPanel(tx, org, { ...p, accounts: [a1] }));
    expect(panel.map((c) => c.name)).toEqual(['Campanha A']);
    expect((await asUser(db, owner.id, (tx) => adCampaignsPanel(tx, org, p))).map((c) => c.name).sort()).toEqual(['Campanha A', 'Campanha B']);

    const perms = await asUser(db, owner.id, (tx) => myPermissions(tx, org));
    const ex = await asUser(db, owner.id, (tx) => executiveSummary(tx, org, perms, { from: today(), to: today() }, [a2]));
    expect(ex.traffic?.monthCents).toBe(5734);

    // lista vazia = todas; conta de outra empresa não vaza nada
    expect((await asUser(db, owner.id, (tx) => marketingReport(tx, org, { ...p, accounts: [] }))).totals.spendCents).toBe(15734);
    expect((await asUser(db, owner.id, (tx) => marketingReport(tx, org, { ...p, accounts: ['00000000-0000-4000-8000-000000000000'] }))).totals.spendCents).toBe(0);
  });

  it('só as campanhas marcadas contam em todos os relatórios; as outras ficam guardadas e campanha nova não entra sozinha', async () => {
    const sync = (extra: { campaignId: string; campaignName: string; spendCents: number; adId: string }[] = []) => asService(db, (tx) => storeAdSync(tx, org, a1, today(), today(), [
      { campaignId: 'c1', campaignName: 'Campanha A', spendCents: 10000, adId: 'ad-a' }, ...extra,
    ].map((r) => ({ day: today(), impressions: 100, clicks: 1, adName: r.adId, ...r })), 'BRL'));
    const mine = async () => (await asUser(db, owner.id, (tx) => listPlatformCampaigns(tx, org))).filter((c) => c.adAccountId === a1);
    const spend = async () => (await asUser(db, owner.id, (tx) => marketingReport(tx, org, { ...p, accounts: [a1] }))).totals.spendCents;
    const adsSpend = async () => (await asUser(db, owner.id, (tx) => trafficDashboard(tx, org, { ...p, accounts: [a1] }))).ads.reduce((s, a) => s + a.spendCents, 0);

    await sync([{ campaignId: 'c3', campaignName: 'De outra pessoa', spendCents: 7000, adId: 'ad-c' }]);
    expect(await spend()).toBe(17000);
    const only = (await mine()).find((c) => c.externalId === 'c1')!;
    const other = (await mine()).find((c) => c.externalId === 'c3')!;

    expect(await asUser(db, owner.id, (tx) => chooseAdCampaigns(tx, org, { accountId: a1, scope: 'chosen', campaignIds: only.id }))).toBe(1);
    expect(await spend()).toBe(10000);
    expect(await adsSpend()).toBe(10000);
    expect((await asUser(db, owner.id, (tx) => adCampaignsPanel(tx, org, { ...p, accounts: [a1] }))).map((c) => c.name)).toEqual(['Campanha A']);
    expect((await asUser(db, owner.id, (tx) => listSellerCampaigns(tx, org))).map((c) => c.name).sort()).toEqual(['Campanha A', 'Campanha B']); // a outra conta segue inteira

    // a importação seguinte (várias vezes) mantém o filtro, atualiza as guardadas e não inclui a campanha nova
    const next = [{ campaignId: 'c3', campaignName: 'De outra pessoa', spendCents: 8000, adId: 'ad-c' }, { campaignId: 'c4', campaignName: 'Novíssima', spendCents: 500, adId: 'ad-d' }];
    await sync(next); await sync(next);
    expect(await spend()).toBe(10000);
    expect(await adsSpend()).toBe(10000);
    expect((await mine()).map((c) => [c.name, c.counted, c.spendCents, c.campaignId !== null]).sort()).toEqual([
      ['Campanha A', true, 10000, true], ['De outra pessoa', false, 8000, true], ['Novíssima', false, 500, false]]);

    // trocar a escolha traz o histórico guardado, sem importar de novo
    await asUser(db, owner.id, (tx) => chooseAdCampaigns(tx, org, { accountId: a1, scope: 'chosen', campaignIds: [other.id] }));
    expect(await spend()).toBe(8000);

    // proteções: lista vazia, campanha de outra conta, quem não gerencia marketing
    await expect(asUser(db, owner.id, (tx) => chooseAdCampaigns(tx, org, { accountId: a1, scope: 'chosen' }))).rejects.toThrow(/pelo menos uma/);
    await expect(asUser(db, owner.id, (tx) => chooseAdCampaigns(tx, org, { accountId: a2, scope: 'chosen', campaignIds: [only.id] }))).rejects.toThrow(/não encontrada/);
    const stranger = await createUser(db, 'view-fora');
    await expect(asUser(db, stranger.id, (tx) => chooseAdCampaigns(tx, org, { accountId: a1, scope: 'all' }))).rejects.toThrow();
    expect((await asUser(db, stranger.id, (tx) => tx.query('select * from public.ad_platform_daily'))).rows).toHaveLength(0);

    await asUser(db, owner.id, (tx) => chooseAdCampaigns(tx, org, { accountId: a1, scope: 'all' }));
    expect(await spend()).toBe(18500);
  });
});
