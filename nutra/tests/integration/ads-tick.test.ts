import { afterAll, beforeAll, expect, it, describe } from 'vitest';
import type { Db } from '@nutra/database';
import { adAccountsDiscovered, adCampaignsPanel, adSyncClaim, adSyncRelease, chooseAdAccounts, createOrganization, listAdAccounts, servicePeriod, storeAdCampaignStatus, storeAdLogin, storeAdSync } from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());
const ago = (n: number) => { const x = new Date(`${today()}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - n); return x.toISOString().slice(0, 10); };

d('Importação a cada minuto: o banco reserva cada conta no máximo 1x por minuto (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let org: string; let acc: string;
  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'tick-dono');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Tick', slug: uniqueSlug('tick') }));
    const loginId = await asUser(db, owner.id, (tx) => storeAdLogin(tx, org, { provider: 'meta', externalUserId: '88', label: 'Dono', token: 'token-tick-teste', expiresAt: null }));
    await asUser(db, owner.id, (tx) => adAccountsDiscovered(tx, org, loginId, [{ id: 'act_88', name: 'Conta', currency: 'BRL', status: 'Ativa' }]));
    acc = (await asUser(db, owner.id, (tx) => listAdAccounts(tx, org)))[0]!.id;
    await asUser(db, owner.id, (tx) => chooseAdAccounts(tx, org, { loginId, accountIds: [acc] }));
  });
  afterAll(() => db.end());
  const mine = async () => (await asService(db, (tx) => adSyncClaim(tx, 100))).filter((c) => c.accountId === acc);

  it('reserva uma vez, não repete no mesmo minuto; falha solta; 30 dias a cada hora, hoje/ontem no resto', async () => {
    expect(await mine()).toEqual([{ organizationId: org, accountId: acc, full: true }]); // nunca importada: completa
    expect(await mine()).toEqual([]); // já reservada: outra chamada não pega
    await asService(db, (tx) => adSyncRelease(tx, acc));
    expect(await mine()).toHaveLength(1); // solta depois da falha: volta no próximo minuto

    // importação completa (30 dias) grava a hora e solta a reserva
    await asService(db, (tx) => storeAdSync(tx, org, acc, ago(29), today(), [
      { day: today(), campaignId: '1', campaignName: 'C', spendCents: 100, impressions: 10, clicks: 1, conversations: 2 }], 'BRL'));
    const row = async () => (await asService(db, (tx) => tx.query('select sync_started_at, last_full_sync_at, last_synced_at from public.ad_accounts where id = $1', [acc]))).rows[0];
    expect((await row()).sync_started_at).toBeNull();
    expect((await row()).last_full_sync_at).not.toBeNull();
    expect(await mine()).toEqual([]); // importada agora: espera o próximo minuto

    // um minuto depois: só hoje/ontem (a completa foi há menos de 1 hora)
    await asService(db, (tx) => tx.query("update public.ad_accounts set last_synced_at = now() - interval '61 seconds' where id = $1", [acc]));
    expect(await mine()).toEqual([{ organizationId: org, accountId: acc, full: false }]);
    // importação rápida não mexe na hora da completa
    const full = (await row()).last_full_sync_at;
    await asService(db, (tx) => storeAdSync(tx, org, acc, ago(1), today(), [], 'BRL'));
    expect((await row()).last_full_sync_at).toEqual(full);

    // passou 1 hora da completa: a próxima é completa de novo
    await asService(db, (tx) => tx.query("update public.ad_accounts set last_synced_at = now() - interval '61 seconds', last_full_sync_at = now() - interval '61 minutes' where id = $1", [acc]));
    expect(await mine()).toEqual([{ organizationId: org, accountId: acc, full: true }]);

    // ninguém de fora chama a reserva
    await expect(asUser(db, owner.id, (tx) => adSyncClaim(tx, 5))).rejects.toThrow();
  });

  it('painel inicial: status, cliques no link e métricas das campanhas só do período; atendimentos do período', async () => {
    await asService(db, (tx) => storeAdSync(tx, org, acc, ago(29), today(), [
      { day: today(), campaignId: 'C1', campaignName: 'Uro ativa', spendCents: 5000, impressions: 2000, clicks: 80, linkClicks: 50, conversations: 10, adId: 'A1', adName: 'Vídeo' },
      { day: ago(3), campaignId: 'C1', campaignName: 'Uro ativa', spendCents: 9999, impressions: 1, clicks: 1, linkClicks: 1, conversations: 1, adId: 'A1', adName: 'Vídeo' },
      { day: today(), campaignId: 'C2', campaignName: 'Pausada com gasto', spendCents: 1000, impressions: 500, clicks: 9, linkClicks: 7, conversations: 2 },
    ], 'BRL'));
    await asUser(db, owner.id, (tx) => storeAdCampaignStatus(tx, org, acc, [
      { id: 'C1', name: 'Uro ativa', status: 'ACTIVE' }, { id: 'C2', name: 'Pausada com gasto', status: 'PAUSED' },
      { id: 'C3', name: 'Ativa sem gasto', status: 'ACTIVE' }, { id: 'C4', name: 'Pausada sem gasto', status: 'PAUSED' }, { id: 'bad id', name: 'x', status: 'ACTIVE' },
    ]));
    const rows = await asUser(db, owner.id, (tx) => adCampaignsPanel(tx, org, { from: today(), to: today() }));
    // só o dia escolhido; ativa sem gasto aparece; pausada sem gasto e id inválido não
    expect(rows.map((r) => [r.name, r.status, r.spendCents, r.linkClicks, r.conversations, r.impressions])).toEqual([
      ['Uro ativa', 'ACTIVE', 5000, 50, 10, 2000], ['Pausada com gasto', 'PAUSED', 1000, 7, 2, 500], ['Ativa sem gasto', 'ACTIVE', 0, 0, 0, 0],
    ]);
    const week = await asUser(db, owner.id, (tx) => adCampaignsPanel(tx, org, { from: ago(6), to: today() }));
    expect(week.find((r) => r.name === 'Uro ativa')).toMatchObject({ spendCents: 14999, linkClicks: 51 });
    // status inválido vira nulo; ninguém de fora grava status
    await asUser(db, owner.id, (tx) => storeAdCampaignStatus(tx, org, acc, [{ id: 'C4', name: 'Pausada sem gasto', status: 'pausada; drop' }]));
    // quem saiu da lista da Meta (excluída ou arquivada) deixa de aparecer como ativa; se voltar, o status volta
    const gone = await asUser(db, owner.id, (tx) => adCampaignsPanel(tx, org, { from: today(), to: today() }));
    expect(gone.map((r) => [r.name, r.status])).toEqual([['Uro ativa', 'NOT_LISTED'], ['Pausada com gasto', 'NOT_LISTED']]);
    await asUser(db, owner.id, (tx) => storeAdCampaignStatus(tx, org, acc, [{ id: 'C1', name: 'Uro ativa', status: 'ACTIVE' }]));
    const st = () => asUser(db, owner.id, (tx) => adCampaignsPanel(tx, org, { from: today(), to: today() })).then((x) => x.filter((r) => r.status === 'ACTIVE').map((r) => r.name));
    expect(await st()).toEqual(['Uro ativa']);
    await asUser(db, owner.id, (tx) => storeAdCampaignStatus(tx, org, acc, []));
    expect(await st()).toEqual([]);
    const outsider = await createUser(db, 'tick-fora');
    await expect(asUser(db, outsider.id, (tx) => storeAdCampaignStatus(tx, org, acc, [{ id: 'C9', name: 'x', status: 'ACTIVE' }]))).rejects.toThrow();
    await expect(asUser(db, outsider.id, (tx) => adCampaignsPanel(tx, org, { from: today(), to: today() }))).rejects.toThrow();

    // atendimentos: conversa com mensagem do cliente hoje conta; a de 3 dias atrás só na semana
    await asService(db, async (tx) => {
      const c1 = (await tx.query("insert into public.conversations (organization_id, contact_wa_id, contact_name) values ($1, '5591900000001', 'A') returning id", [org])).rows[0]!.id;
      const c2 = (await tx.query("insert into public.conversations (organization_id, contact_wa_id, contact_name, created_at) values ($1, '5591900000002', 'B', now() - interval '3 days') returning id", [org])).rows[0]!.id;
      await tx.query("insert into public.conversation_messages (organization_id, conversation_id, direction, body) values ($1, $2, 'in', 'oi'), ($1, $2, 'out', 'olá')", [org, c1]);
      await tx.query("insert into public.conversation_messages (organization_id, conversation_id, direction, body, occurred_at) values ($1, $2, 'in', 'oi', now() - interval '3 days')", [org, c2]);
    });
    expect(await asUser(db, owner.id, (tx) => servicePeriod(tx, org, today(), today()))).toEqual({ attended: 1, started: 1, closed: 0, replied: 1 });
    expect(await asUser(db, owner.id, (tx) => servicePeriod(tx, org, ago(6), today()))).toMatchObject({ attended: 2, started: 2 });
    await expect(asUser(db, owner.id, (tx) => servicePeriod(tx, org, 'ontem', today()))).rejects.toThrow();
  });
});
