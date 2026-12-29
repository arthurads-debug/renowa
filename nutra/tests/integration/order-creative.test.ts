import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  adAccountsDiscovered, adCodesReport, addMember, attributeInbound, capiPrepare, capiResult, capiRetryTargets, capiSummary, chooseAdAccounts, chooseAdCampaigns, createAdCodes, createOrganization,
  ingestInbound, listAdAccounts, listOrderCreatives, listPlatformCampaigns, manualConversionPrepare, manualConversionResult, metaDatasetStatus, myDefaultCreative, orderAdOrigin, orderConversion, quickOrder,
  removeMetaDataset, saleConversionTargets, saveMetaDataset, saveProduct, setCampaignSeller, setOrderCreative, startManualConversion, storeAdLogin, storeAdSync, trafficDashboard, transitionOrder,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());

d('Criativo no pedido e envio manual da venda ao Facebook (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let seller: { id: string; email: string }; let other: { id: string; email: string }; let org: string; let product: string; let n = 0;
  const TOKEN = 'token-de-teste-do-gerenciador-de-eventos';
  const sale = (as: string, extra: Record<string, unknown> = {}) => asUser(db, as, (tx) => quickOrder(tx, org, {
    name: 'Cliente Teste', phone: `9199${String(1000000 + n++)}`, zip: '66000000', street: 'Rua A', number: '1', district: 'Centro', city: 'Belém', state: 'PA',
    items: [{ productId: product, quantity: 1 }], discountCents: 0, shippingCents: 0, agreedCents: 20000, paymentMethod: 'pix', ...extra }));

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'cri-dono'); seller = await createUser(db, 'cri-vend'); other = await createUser(db, 'cri-vend2');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Criativos', slug: uniqueSlug('criativos') }));
    for (const s of [seller, other]) await asUser(db, owner.id, (tx) => addMember(tx, org, { email: s.email, role: 'seller' }));
    product = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { name: 'Frasco Teste', sku: 'CRI-1', priceCents: 20000, costCents: 700, active: true }));
    const l = await asUser(db, owner.id, (tx) => storeAdLogin(tx, org, { provider: 'meta', externalUserId: '9', label: 'Dono', token: 'token-cri-teste', expiresAt: null }));
    await asUser(db, owner.id, (tx) => adAccountsDiscovered(tx, org, l, [{ id: 'act_5', name: 'Conta', currency: 'BRL', status: 'Ativa' }]));
    const acc = (await asUser(db, owner.id, (tx) => listAdAccounts(tx, org)))[0]!.id;
    await asUser(db, owner.id, (tx) => chooseAdAccounts(tx, org, { loginId: l, accountIds: [acc] }));
    const row = (campaignId: string, adId: string, adName: string) => ({ day: today(), campaignId, campaignName: `Camp ${campaignId}`, spendCents: 1000, impressions: 10, clicks: 1, adId, adName, adsetId: `s${campaignId}`, adsetName: 'Conjunto A' });
    await asService(db, (tx) => storeAdSync(tx, org, acc, today(), today(), [row('c1', '801', 'Vídeo'), row('c1', '802', 'Vídeo'), row('c2', '901', 'Fora')], 'BRL'));
    const c1 = (await asUser(db, owner.id, (tx) => listPlatformCampaigns(tx, org))).find((c) => c.externalId === 'c1')!;
    await asUser(db, owner.id, (tx) => chooseAdCampaigns(tx, org, { accountId: acc, scope: 'chosen', campaignIds: [c1.id] }));
    await asUser(db, owner.id, (tx) => createAdCodes(tx, org, { campaignName: 'Camp c1', lines: 'Conjunto B / Imagem' }));
  });
  afterAll(() => db.end());

  it('a lista traz só o que conta; a vendedora escolhe ao lançar e a venda aparece no criativo', async () => {
    const list = await asUser(db, seller.id, (tx) => listOrderCreatives(tx, org));
    expect(list.map((c) => c.ad).sort()).toEqual(['Imagem', 'Vídeo', 'Vídeo']);
    const o1 = await sale(seller.id, { creative: 'ad:801' });
    const o2 = await sale(seller.id, { creative: 'ad:802' });
    await sale(seller.id, { creative: 'ad:801' });
    expect(await asUser(db, seller.id, (tx) => orderAdOrigin(tx, org, o1))).toMatchObject({ key: 'ad:801', ad: 'Vídeo', adset: 'Conjunto A', campaign: 'Camp c1' });
    expect((await asUser(db, seller.id, (tx) => orderAdOrigin(tx, org, o2)))!.key).toBe('ad:802'); // mesmo nome, anúncio diferente
    const rep = await asUser(db, owner.id, (tx) => adCodesReport(tx, org, { from: today(), to: today() }));
    expect(rep.find((r) => r.adId === '801')).toMatchObject({ orders: 2, revenueCents: 40000, spendCents: 1000 });
    const dash = await asUser(db, owner.id, (tx) => trafficDashboard(tx, org, { from: today(), to: today() }));
    expect(dash.ads.find((a) => a.adId === '801')).toMatchObject({ orders: 2, revenueCents: 40000 });
    expect(dash.ads.find((a) => a.adId === '802')).toMatchObject({ orders: 1 });
    expect((await asUser(db, seller.id, (tx) => listOrderCreatives(tx, org))).length).toBe(3); // código criado não duplica a lista

    // código próprio, tirar a escolha, e quem não pode
    const code = list.find((c) => c.ad === 'Imagem')!.key;
    await asUser(db, seller.id, (tx) => setOrderCreative(tx, org, { orderId: o2, creative: code }));
    expect((await asUser(db, owner.id, (tx) => orderAdOrigin(tx, org, o2)))!.key).toBe(code);
    await asUser(db, seller.id, (tx) => setOrderCreative(tx, org, { orderId: o2, creative: '' }));
    expect(await asUser(db, owner.id, (tx) => orderAdOrigin(tx, org, o2))).toBeNull();
    await expect(asUser(db, other.id, (tx) => setOrderCreative(tx, org, { orderId: o2, creative: 'ad:801' }))).rejects.toThrow();
    await expect(asUser(db, seller.id, (tx) => setOrderCreative(tx, org, { orderId: o2, creative: 'ad:901' }))).rejects.toThrow(/não encontrado/);
    const stranger = await createUser(db, 'cri-fora');
    await expect(asUser(db, stranger.id, (tx) => listOrderCreatives(tx, org))).rejects.toThrow();
  });

  it('rascunho guarda o criativo, e editar sem criativo tira', async () => {
    const base = { phone: '91988887777', confirm: '0' };
    const id = await sale(seller.id, { ...base, creative: 'ad:801' });
    expect((await asUser(db, seller.id, (tx) => orderAdOrigin(tx, org, id)))!.key).toBe('ad:801');
    await sale(seller.id, { ...base, orderId: id, creative: '' });
    expect(await asUser(db, seller.id, (tx) => orderAdOrigin(tx, org, id))).toBeNull();
  });

  it('envio manual: conexão, valor escolhido, uma vez só, falha tenta de novo', async () => {
    const o = await sale(seller.id);
    const start = (as: string, valueCents: unknown, id = o) => asUser(db, as, (tx) => startManualConversion(tx, org, { orderId: id, valueCents }));
    await expect(start(owner.id, '150,00')).rejects.toThrow(/Falta conectar/);
    await expect(asUser(db, seller.id, (tx) => saveMetaDataset(tx, org, { datasetId: '123456', token: TOKEN, name: null }))).rejects.toThrow();
    await asUser(db, owner.id, (tx) => saveMetaDataset(tx, org, { datasetId: '123456', token: TOKEN, name: 'Pixel Teste' }));
    const st = await asUser(db, owner.id, (tx) => metaDatasetStatus(tx, org));
    expect(st).toMatchObject({ datasetId: '123456', name: 'Pixel Teste', lastOkAt: null, sent: 0 });
    expect(JSON.stringify(st)).not.toContain(TOKEN);

    await expect(start(seller.id, '150,00')).rejects.toThrow();
    await expect(start(owner.id, '0')).rejects.toThrow();
    expect(await asUser(db, owner.id, (tx) => orderConversion(tx, org, o))).toMatchObject({ configured: true, block: null, status: null });
    await start(owner.id, '150,00');
    await expect(start(owner.id, '150,00')).rejects.toThrow(/em andamento/);
    await expect(asUser(db, owner.id, (tx) => manualConversionPrepare(tx, org, o))).rejects.toThrow(); // código de acesso só para o servidor
    const p = (await asService(db, (tx) => manualConversionPrepare(tx, org, o)))!;
    expect(p).toMatchObject({ datasetId: '123456', token: TOKEN, valueCents: 15000 });
    expect(p.phone).toMatch(/^\+5591/);
    expect((await asService(db, (tx) => capiRetryTargets(tx, 200))).map((t) => t.orderId)).not.toContain(o); // a rotina automática não pega

    await asService(db, (tx) => manualConversionResult(tx, org, o, false, 'recusado'));
    expect(await asUser(db, owner.id, (tx) => orderConversion(tx, org, o))).toMatchObject({ status: 'failed', reason: 'recusado', block: null, manual: true });
    await start(owner.id, '180,00');
    await asService(db, (tx) => manualConversionResult(tx, org, o, true, null));
    expect(await asUser(db, owner.id, (tx) => orderConversion(tx, org, o))).toMatchObject({ status: 'sent', valueCents: 18000 });
    await expect(start(owner.id, '180,00')).rejects.toThrow(/já foi enviada/);
    const after = await asUser(db, owner.id, (tx) => metaDatasetStatus(tx, org));
    expect(after).toMatchObject({ sent: 1, sentValueCents: 18000, lastError: null }); expect(after!.lastOkAt).not.toBeNull();
    expect((await asUser(db, owner.id, (tx) => capiSummary(tx, org))).sent).toBe(0); // o resumo automático não mistura

    const draft = await sale(seller.id, { confirm: '0' });
    await expect(start(owner.id, '100', draft)).rejects.toThrow(/confirmada/);
    const old = await sale(seller.id);
    await asService(db, (tx) => tx.query("update public.orders set confirmed_at = now() - interval '7 days' where id = $1", [old]));
    await expect(start(owner.id, '100', old)).rejects.toThrow(/7 dias/);
  });

  it('venda confirmada vai sozinha: uma vez só, sem telefone ou antiga fica fora, falha espera e tenta de novo', async () => {
    const take = async () => (await asService(db, (tx) => saleConversionTargets(tx, 50))).filter((t) => t.org === org).map((t) => t.orderId);
    const sql = (q: string, id: string) => asService(db, (tx) => tx.query(q, [id]));
    await take(); // vendas dos testes anteriores
    const o = await sale(seller.id); const draft = await sale(seller.id, { confirm: '0' }); const old = await sale(seller.id); const noPhone = await sale(seller.id);
    await sql("update public.orders set confirmed_at = now() - interval '7 days' where id = $1", old);
    await sql('update public.customers set phone = null where id = (select customer_id from public.orders where id = $1)', noPhone);
    await expect(asUser(db, owner.id, (tx) => saleConversionTargets(tx, 50))).rejects.toThrow();
    expect(await take()).toEqual([o]);
    expect(await take()).toEqual([]); // já reservada
    expect(await asService(db, (tx) => manualConversionPrepare(tx, org, draft))).toBeNull();
    expect((await asService(db, (tx) => manualConversionPrepare(tx, org, o)))!.valueCents).toBe(20000);

    await asService(db, (tx) => manualConversionResult(tx, org, o, false, 'recusado'));
    expect(await take()).toEqual([]); // espera antes de repetir
    await asUser(db, owner.id, (tx) => saveMetaDataset(tx, org, { datasetId: '123456', token: `${TOKEN}-novo`, name: 'Pixel Teste' }));
    expect(await take()).toEqual([o]); // código trocado: tenta logo
    await asService(db, (tx) => manualConversionResult(tx, org, o, true, null));
    expect(await take()).toEqual([]);
    expect(await asUser(db, owner.id, (tx) => orderConversion(tx, org, o))).toMatchObject({ status: 'sent', valueCents: 20000 });
  });

  it('venda de clique de anúncio: o automático e o manual nunca enviam a mesma', async () => {
    await asService(db, async (tx) => {
      await ingestInbound(tx, org, { waId: '5591973000001', name: 'Contato', externalId: 'wamid.CRI1', kind: 'text', body: 'Oi', at: null });
      await attributeInbound(tx, org, '5591973000001', 'Oi', { sourceId: '801', sourceType: 'ad', ctwaClid: 'clid-cri', headline: null });
    });
    const o = await sale(seller.id, { confirm: '0' });
    await asService(db, (tx) => tx.query("update public.orders set conversation_id = (select id from public.conversations where organization_id = $1 and ad_ctwa_clid = 'clid-cri') where id = $2", [org, o]));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: o, axis: 'commercial', to: 'confirmed' }));
    expect((await asService(db, (tx) => capiPrepare(tx, org, o))).ctwaClid).toBe('clid-cri');
    const wa = (status: string) => asService(db, (tx) => tx.query(`insert into public.integration_connections (organization_id, provider, status, last_tested_at) values ($1, 'whatsapp_cloud', $2, now())
      on conflict (organization_id, provider) do update set status = excluded.status, last_tested_at = now()`, [org, status]));
    await wa('connected');
    await expect(asUser(db, owner.id, (tx) => startManualConversion(tx, org, { orderId: o, valueCents: '200' }))).rejects.toThrow(/sozinha/);
    await wa('awaiting_credentials');
    await asUser(db, owner.id, (tx) => startManualConversion(tx, org, { orderId: o, valueCents: '200' }));
    await wa('connected');
    expect((await asService(db, (tx) => capiPrepare(tx, org, o))).skip).toBe('já enviado');
    await asService(db, (tx) => capiResult(tx, org, o, 'skipped', 'não pode mexer'));
    expect((await asUser(db, owner.id, (tx) => orderConversion(tx, org, o))).status).toBe('pending');

    await asUser(db, owner.id, (tx) => removeMetaDataset(tx, org));
    expect(await asUser(db, owner.id, (tx) => metaDatasetStatus(tx, org))).toBeNull();
    expect((await db.pool.query("select count(*)::int n from vault.secrets where name like 'nutra_meta_dataset_%'")).rows[0].n).toBe(0);
  });

  it('vendedora com um criativo só: a venda nasce nele; com dois, ela escolhe; quem tirou fica sem', async () => {
    const o2 = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Criativo automático', slug: uniqueSlug('auto') }));
    await asUser(db, owner.id, (tx) => addMember(tx, o2, { email: seller.email, role: 'seller' }));
    const p = await asUser(db, owner.id, (tx) => saveProduct(tx, o2, null, { name: 'Frasco', sku: 'AUTO', priceCents: 20000, costCents: 700, active: true }));
    const l = await asUser(db, owner.id, (tx) => storeAdLogin(tx, o2, { provider: 'meta', externalUserId: '77', label: 'Dono', token: 'token-auto-teste', expiresAt: null }));
    await asUser(db, owner.id, (tx) => adAccountsDiscovered(tx, o2, l, [{ id: 'act_77', name: 'Conta', currency: 'BRL', status: 'Ativa' }]));
    const acc = (await asUser(db, owner.id, (tx) => listAdAccounts(tx, o2)))[0]!.id;
    await asUser(db, owner.id, (tx) => chooseAdAccounts(tx, o2, { loginId: l, accountIds: [acc] }));
    const row = (adId: string) => ({ day: today(), campaignId: 'k1', campaignName: 'Campanha dela', spendCents: 1000, impressions: 10, clicks: 1, adId, adName: `Anúncio ${adId}`, adsetId: 's', adsetName: 'Conjunto' });
    const sync = (...ads: string[]) => asService(db, (tx) => storeAdSync(tx, o2, acc, today(), today(), ads.map(row), 'BRL'));
    const lancar = async (extra: Record<string, unknown> = {}) => {
      const id = await asUser(db, seller.id, (tx) => quickOrder(tx, o2, { name: 'Cliente', phone: `9198${String(1000000 + n++)}`, zip: '66000000', street: 'Rua A', number: '1', district: 'Centro', city: 'Belém', state: 'PA',
        items: [{ productId: p, quantity: 1 }], discountCents: 0, shippingCents: 0, agreedCents: 20000, paymentMethod: 'pix', ...extra }));
      return { id, ad: (await asUser(db, owner.id, (tx) => orderAdOrigin(tx, o2, id)))?.key ?? null };
    };
    await sync('501');
    expect((await lancar()).ad).toBeNull(); // campanha ainda sem vendedora
    const camp = (await asUser(db, owner.id, (tx) => listPlatformCampaigns(tx, o2)))[0]!.id;
    await asUser(db, owner.id, (tx) => setCampaignSeller(tx, o2, { campaignId: camp, userId: seller.id }));
    expect(await asUser(db, seller.id, (tx) => myDefaultCreative(tx, o2))).toBe('ad:501');
    expect(await asUser(db, owner.id, (tx) => myDefaultCreative(tx, o2))).toBeNull();
    expect((await lancar()).ad).toBe('ad:501');
    const none = await lancar({ creative: '', confirm: '0' }); expect(none.ad).toBeNull(); // escolheu "não veio de anúncio"
    // editar o rascunho não traz o criativo de volta
    expect((await lancar({ orderId: none.id, phone: '91981112222' })).ad).toBeNull();

    // pedido de fora: ao ganhar vendedora, entra no criativo dela; com origem própria, não muda
    const ext = async (campaign: string | null) => {
      const c = (await db.pool.query("insert into public.customers (organization_id, name) values ($1, 'Fora') returning id", [o2])).rows[0].id;
      const id = (await db.pool.query(`insert into public.orders (organization_id, number, customer_id, subtotal_cents, total_cents, external_source, external_code, campaign_id, attribution)
        values ($1, private.next_number($1, 'order'), $2, 100, 100, '123log', $3, $4, $5) returning id`, [o2, c, `FORA${n++}`, campaign, campaign ? 'manual' : null])).rows[0].id;
      await db.pool.query('update public.orders set seller_user_id = $2 where id = $1', [id, seller.id]);
      return (await db.pool.query('select ad_code_id is not null as ad, campaign_id, attribution from public.orders where id = $1', [id])).rows[0];
    };
    const auto = await ext(null); expect(auto).toMatchObject({ ad: true, attribution: 'seller' });
    expect(await ext(auto.campaign_id)).toMatchObject({ ad: false, attribution: 'manual' });

    await sync('501', '502'); // segundo criativo: nada automático
    expect(await asUser(db, seller.id, (tx) => myDefaultCreative(tx, o2))).toBeNull();
    expect((await lancar()).ad).toBeNull();
    expect(await ext(null)).toMatchObject({ ad: false, attribution: null });

    // troca de campanha: a antiga pausada e a nova no ar, as duas dela → vale o anúncio da que está ativa
    await asService(db, (tx) => storeAdSync(tx, o2, acc, today(), today(), [row('501'), { ...row('601'), campaignId: 'k2', campaignName: 'Campanha nova' }], 'BRL'));
    const nova = (await asUser(db, owner.id, (tx) => listPlatformCampaigns(tx, o2))).find((c) => c.externalId === 'k2')!.id;
    await asUser(db, owner.id, (tx) => setCampaignSeller(tx, o2, { campaignId: nova, userId: seller.id }));
    const status = (k1: string, k2: string) => db.pool.query("update public.ad_platform_campaigns set status = case external_id when 'k1' then $2 else $3 end where organization_id = $1", [o2, k1, k2]);
    const def = () => asUser(db, seller.id, (tx) => myDefaultCreative(tx, o2));
    await status('PAUSED', 'ACTIVE');
    expect(await def()).toBe('ad:601'); expect((await lancar()).ad).toBe('ad:601');
    expect(await ext(null)).toMatchObject({ ad: true, attribution: 'seller' });
    await status('ACTIVE', 'ACTIVE'); expect(await def()).toBeNull(); // as duas no ar: ela escolhe
    await status('PAUSED', 'PAUSED'); expect(await def()).toBeNull(); // nenhuma no ar e mais de um anúncio: ela escolhe
  });
});
