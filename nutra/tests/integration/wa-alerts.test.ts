import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db, Tx } from '@nutra/database';
import { addMember, alertReceipt, createCustomer, createOrder, createOrganization, saveProduct, transitionOrder, waAlertConnect, waAlertDisconnect, waAlertRuleRemove, waAlertRuleSave, waAlertScreen, waAlertStatus } from '@nutra/domain';
import { WA_ALERTS, waParam, waRender } from '@nutra/shared';
import { runAlerts, submitTemplates } from '../../apps/web/lib/avisos-core';
import { allowOrgCreation, asService, asUser, createUser, hasDb, testDb, uniqueSlug } from '../support/db';

describe('Textos dos avisos (regras da Meta)', () => {
  it('lacunas em ordem, nunca no começo, no fim ou coladas, e um exemplo para cada', () => {
    for (const a of WA_ALERTS) {
      const g = [...a.text.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])); expect(g).toEqual(a.sample.map((_, i) => i + 1));
      expect(a.text).not.toMatch(/^\s*\{\{|\}\}\s*$|\}\}\s*\{\{/); expect(a.text.length).toBeLessThanOrEqual(1024); expect(waRender(a.text, a.sample)).not.toContain('{{');
      for (const s of a.sample) expect(waParam(s)).toBe(s);
    }
    expect(waParam(' a\n b\t ')).toBe('a b'); expect(waParam('')).toBe('-');
  });
});

const d = hasDb() ? describe : describe.skip;
d('Avisos no WhatsApp da equipe (Postgres real, Meta de imitação)', () => {
  let db: Db; let org: string; let owner: { id: string; email: string }; let seller: { id: string; email: string }; let mkt: { id: string; email: string }; let order: string;
  const run = <R,>(fn: (tx: Tx) => Promise<R>) => asService(db, fn); const as = <R,>(u: string, fn: (tx: Tx) => Promise<R>) => asUser(db, u, fn);
  const meta = { templates: {} as Record<string, string>, sent: [] as { to: string; name: string; params: string[] }[], fail: null as null | [number, number], status: 'PENDING', auto: 'APPROVED', n: 0 };
  const fake = (async (u: RequestInfo | URL, init?: RequestInit) => {
    const p = new URL(String(u)); const b = init?.body ? JSON.parse(String(init.body)) : null; const json = (s: number, v: unknown) => new Response(JSON.stringify(v), { status: s });
    expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer chave-de-teste-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
    if (p.pathname.endsWith('/777001/message_templates')) { if (init?.method === 'POST') { expect(b).toMatchObject({ language: 'pt_BR', category: 'UTILITY' }); meta.templates[b.name] = meta.auto; return json(200, { id: '1', status: 'PENDING' }); }
      return json(200, { data: Object.entries(meta.templates).map(([name, status]) => ({ name, status, language: 'pt_BR', components: [] })) }); }
    if (p.pathname.endsWith('/888001')) return json(200, { display_phone_number: '+1 555', verified_name: 'Renowa Nutra', status: meta.status, name_status: 'APPROVED' });
    if (p.pathname.endsWith('/888001/messages')) { if (meta.fail) return json(meta.fail[0], { error: { code: meta.fail[1], message: 'x' } }); meta.sent.push({ to: b.to, name: b.template.name, params: b.template.components[0].parameters.map((x: { text: string }) => x.text) }); return json(200, { messages: [{ id: `wamid.${++meta.n}` }] }); }
    return json(404, {});
  }) as typeof fetch;
  const tick = () => runAlerts(run, as, { org, fetch: fake });
  // a hora do teste não pode depender do relógio: o fuso da empresa é escolhido para ser meio-dia agora
  const noon = () => { const h = new Date().getUTCHours(); const off = 12 - h; return off === 0 ? 'Etc/GMT' : `Etc/GMT${off > 0 ? '-' : '+'}${Math.abs(off)}`; };

  beforeAll(async () => {
    db = testDb(); owner = await createUser(db, 'av-dono'); seller = await createUser(db, 'av-clara'); mkt = await createUser(db, 'av-mkt'); await allowOrgCreation(db, owner.id);
    org = await as(owner.id, (tx) => createOrganization(tx, { name: 'Avisos', slug: uniqueSlug('av') })); await db.pool.query('update public.organizations set timezone = $2 where id = $1', [org, noon()]);
    await as(owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' })); await as(owner.id, (tx) => addMember(tx, org, { email: mkt.email, role: 'marketing' }));
    await db.pool.query("update public.memberships set whatsapp = '55919000' || right(regexp_replace(user_id::text, '[^0-9]', '', 'g') || '00000', 5) where organization_id = $1 and user_id = any($2)", [org, [owner.id, seller.id]]);
    const p = await as(owner.id, (tx) => saveProduct(tx, org, null, { sku: 'AV', name: 'Kit', priceCents: '688,00', costCents: '7,00', active: 'on' })); const c = await as(owner.id, (tx) => createCustomer(tx, org, { name: 'Antônio Silva', tags: '' }));
    order = await as(owner.id, (tx) => createOrder(tx, org, { customerId: c, items: [{ productId: p, quantity: 1 }], discountCents: '0', shippingCents: '0', sellerId: seller.id })); await as(owner.id, (tx) => transitionOrder(tx, org, { orderId: order, axis: 'commercial', to: 'confirmed' }));
  });
  afterAll(() => db.end());

  it('só quem administra integrações conecta e escolhe; a chave nunca volta; pede concordância e WhatsApp cadastrado', async () => {
    const c = { token: 'chave-de-teste-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', pin: '123456', wabaId: '777001', phoneId: '888001', display: '+1 555', name: 'Renowa Nutra' };
    await expect(as(seller.id, (tx) => waAlertConnect(tx, org, c))).rejects.toThrow(); await as(owner.id, (tx) => waAlertConnect(tx, org, c));
    expect(JSON.stringify(await as(owner.id, (tx) => waAlertStatus(tx, org)))).not.toMatch(/chave-de-teste|123456/); await expect(as(seller.id, (tx) => waAlertScreen(tx, org))).rejects.toThrow();
    const rule = (u: string, kind: string, x = {}) => as(owner.id, (tx) => waAlertRuleSave(tx, org, { userId: u, kind, agreed: 'on', ...x }));
    await expect(as(owner.id, (tx) => waAlertRuleSave(tx, org, { userId: seller.id, kind: 'arrived' }))).rejects.toThrow(); await expect(rule(mkt.id, 'summary', { hour: 12 })).rejects.toThrow(/WhatsApp/); await expect(rule(owner.id, 'summary')).rejects.toThrow();
    await rule(owner.id, 'summary', { hour: 12 }); await rule(owner.id, 'collect', { hour: 12 }); await rule(seller.id, 'collect', { hour: 13 }); await rule(seller.id, 'arrived');
    expect((await as(owner.id, (tx) => waAlertScreen(tx, org))).rules).toHaveLength(4);
  });

  it('sem texto aprovado nada sai; aprovado, sai uma vez só, na hora certa e com os números certos', async () => {
    expect(await tick()).toMatchObject({ queued: 0, sent: 0 }); meta.auto = 'PENDING'; expect(await submitTemplates(run, org, fake)).toEqual({ sent: 4, error: null }); expect(await submitTemplates(run, org, fake)).toMatchObject({ sent: 0 });
    expect(await tick()).toMatchObject({ sent: 0 });
    for (const k of Object.keys(meta.templates)) meta.templates[k] = 'APPROVED'; meta.status = 'CONNECTED'; await db.pool.query("update private.wa_alert_conn set checked_at = now() - interval '31 minutes'");
    expect(await tick()).toMatchObject({ queued: 1, sent: 1, failed: 0 }); // resumo; cobrança sem nada a cobrar não sai
    expect(meta.sent[0]!.name).toBe('nutra_resumo_dia_v1'); expect(meta.sent[0]!.params[1]).toMatch(/688,00/); expect(meta.sent[0]!.params[2]).toBe('1 pedido');
    expect(await tick()).toMatchObject({ queued: 0, sent: 0 }); expect((await as(owner.id, (tx) => waAlertStatus(tx, org)))!.phoneStatus).toBe('CONNECTED');
  });

  it('pedido entregue avisa a dona da venda uma vez; o que chegou antes de ligar o aviso não sai', async () => {
    const deliver = (ago: string) => db.pool.query("update public.orders set logistics_status = 'delivered', delivered_at = now() - $2::interval, payment_method = 'pix' where id = $1", [order, ago]);
    await deliver('2 hours'); expect(await tick()).toMatchObject({ queued: 0 }); await deliver('0 seconds'); meta.sent.length = 0;
    expect(await tick()).toMatchObject({ queued: 1, sent: 1 }); expect(meta.sent[0]).toMatchObject({ name: 'nutra_pedido_chegou_v1' }); expect(meta.sent[0]!.params.slice(1)).toEqual(['Antônio', expect.stringMatching(/688,00/), 'Pix']); expect(await tick()).toMatchObject({ queued: 0, sent: 0 });
  });

  it('cliente sem atendimento: só quem escreveu e passou do limite; não repete a mesma lista', async () => {
    await as(owner.id, (tx) => waAlertRuleSave(tx, org, { userId: seller.id, kind: 'waiting', minutes: 60, agreed: 'on' })); meta.sent.length = 0;
    const add = (i: number, end: number, wrote: boolean) => db.pool.query("insert into public.conversations (organization_id, contact_wa_id, contact_name, status, source, assignee_user_id, funnel_ended_at, last_inbound_at, last_message_at) values ($1, $2, $3, 'closed', 'zivechatz', $4, now() - make_interval(mins => $5), now() - make_interval(mins => $6), now() - make_interval(mins => 3))",
      [org, `55919700000${i}`, `Pedro${i} X`, seller.id, end, wrote ? 3 : end + 5]);
    await add(1, 20, true); await add(2, 200, false); expect(await tick()).toMatchObject({ queued: 0 });
    await add(3, 130, true); expect(await tick()).toMatchObject({ queued: 1, sent: 1 }); expect(meta.sent[0]!.params).toEqual(['1 cliente', '1 hora', 'Pedro3, há 2 h 10 min']);
    await db.pool.query("update public.wa_alert_log set dedupe = 'antes' where organization_id = $1 and kind = 'waiting'", [org]); expect(await tick()).toMatchObject({ queued: 0 }); // outra hora, mesma pessoa: não repete
    await add(4, 90, true); expect(await tick()).toMatchObject({ queued: 1 });
  });

  it('recusa passageira tenta de novo; definitiva ou sem resposta não duplica; recibo atualiza a situação', async () => {
    const again = async (kind: string) => { await db.pool.query('delete from public.wa_alert_log where organization_id = $1 and kind = $2', [org, kind]); };
    const st = async () => (await db.pool.query("select status, tries, error from public.wa_alert_log where organization_id = $1 and kind = 'summary'", [org])).rows[0];
    await again('summary'); meta.fail = [400, 130429]; expect(await tick()).toMatchObject({ failed: 1 }); expect(await st()).toMatchObject({ status: 'queued', tries: 1 }); expect(await tick()).toMatchObject({ sent: 0, failed: 0 });
    meta.fail = null; await db.pool.query("update public.wa_alert_log set updated_at = now() - interval '5 minutes' where organization_id = $1", [org]); expect(await tick()).toMatchObject({ sent: 1 });
    await again('summary'); meta.fail = [400, 131026]; await tick(); expect(await st()).toMatchObject({ status: 'failed' }); expect((await st()).error).toMatch(/não pode receber/); meta.fail = null; expect(await tick()).toMatchObject({ sent: 0 });
    const ext = (await db.pool.query("select external_id from public.wa_alert_log where organization_id = $1 and status = 'sent' limit 1", [org])).rows[0].external_id; await run((tx) => alertReceipt(tx, ext, 'read', null)); await run((tx) => alertReceipt(tx, ext, 'delivered', null));
    expect((await db.pool.query('select status from public.wa_alert_log where external_id = $1', [ext])).rows[0].status).toBe('read');
  });

  it('quem sai da equipe para de receber; remover e desconectar param tudo', async () => {
    await db.pool.query("delete from public.wa_alert_log where organization_id = $1", [org]); await db.pool.query("update public.memberships set status = 'suspended' where organization_id = $1 and user_id = $2", [org, seller.id]); meta.sent.length = 0; await tick();
    const phone = (await db.pool.query('select whatsapp from public.memberships where organization_id = $1 and user_id = $2', [org, owner.id])).rows[0].whatsapp; expect(meta.sent.length).toBeGreaterThan(0); expect(meta.sent.every((m) => m.to === phone)).toBe(true);
    const r = (await as(owner.id, (tx) => waAlertScreen(tx, org))).rules[0]!; await as(owner.id, (tx) => waAlertRuleRemove(tx, org, r.id)); await as(owner.id, (tx) => waAlertDisconnect(tx, org));
    expect(await as(owner.id, (tx) => waAlertStatus(tx, org))).toBeNull(); expect((await db.pool.query("select count(*)::int n from vault.secrets where name like 'nutra_wa_alert_%'")).rows[0].n).toBe(0); expect(await tick()).toMatchObject({ sent: 0 });
  });
});
