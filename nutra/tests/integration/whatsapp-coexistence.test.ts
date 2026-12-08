import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addMember, connectWhatsappNumber, createDemoOrganization, createOrganization, disconnectWhatsapp, disconnectWhatsappNumber, ingestEcho,
  ingestHistory, ingestInbound, markWhatsappSync, orgForPhoneNumber, sendBegin, setWhatsappNumberAssignee, syncContact, whatsappConnection,
  whatsappNumberToken, whatsappNumbers,
} from '@nutra/domain';
import { whatsapp } from '@nutra/integrations';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const digits = (n: number) => Array.from({ length: n }, (_, i) => (i === 0 ? 1 + Math.floor(Math.random() * 9) : Math.floor(Math.random() * 10))).join('');

function fakeMeta(handler: (url: string, init: RequestInit) => { status: number; body: unknown }) {
  const calls: { url: string; method: string; body: string | null }[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', body: init.body ? String(init.body) : null });
    const r = handler(String(url), init);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const wrap = (field: string, value: Record<string, unknown>) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'WABA', changes: [{ field, value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '5531972288230', phone_number_id: '1112223334' }, ...value } }] }],
});

describe('Coexistência: chamadas e webhooks da Meta (sem banco)', () => {
  it('pede contatos e histórico pelo smb_app_data', async () => {
    const m = fakeMeta(() => ({ status: 200, body: { success: true } }));
    await whatsapp.waSmbAppData({ token: 'EAAGtoken', version: 'v27.0' }, '1112223334', 'smb_app_state_sync', m.f);
    await whatsapp.waSmbAppData({ token: 'EAAGtoken', version: 'v27.0' }, '1112223334', 'history', m.f);
    expect(m.calls.map((c) => [c.method, new URL(c.url).pathname, JSON.parse(c.body!)])).toEqual([
      ['POST', '/v27.0/1112223334/smb_app_data', { messaging_product: 'whatsapp', sync_type: 'smb_app_state_sync' }],
      ['POST', '/v27.0/1112223334/smb_app_data', { messaging_product: 'whatsapp', sync_type: 'history' }],
    ]);
    const bad = fakeMeta(() => ({ status: 400, body: { error: { code: 100, message: 'sync already requested' } } }));
    await expect(whatsapp.waSmbAppData({ token: 'x', version: 'v27.0' }, '1112223334', 'history', bad.f)).rejects.toThrow();
  });

  it('lê echoes (enviadas pelo celular), histórico com direção e progresso, recusa 2593109 e contatos', () => {
    const echoes = whatsapp.parseCoexistence(wrap('smb_message_echoes', {
      message_echoes: [{ from: '5531972288230', to: '5531988887777', id: 'wamid.E1', timestamp: '1765200000', type: 'text', text: { body: 'Oi, tudo bem?' } }],
    }));
    expect(echoes.echoes).toEqual([{ phoneNumberId: '1112223334', waId: '5531988887777', externalId: 'wamid.E1', kind: 'text', body: 'Oi, tudo bem?', at: new Date(1765200000 * 1000) }]);

    const hist = whatsapp.parseCoexistence(wrap('history', {
      history: [{ metadata: { phase: 1, chunk_order: 3, progress: 55 }, threads: [{ id: '5531988887777', messages: [
        { from: '5531988887777', id: 'wamid.H1', timestamp: '1760000000', type: 'text', text: { body: 'Quero comprar' }, history_context: { status: 'READ' } },
        { from: '5531972288230', id: 'wamid.H2', timestamp: '1760000060', type: 'text', text: { body: 'Claro!' }, history_context: { status: 'DELIVERED' } },
      ] }] }],
    }));
    expect(hist.progress).toEqual([{ phoneNumberId: '1112223334', phase: 1, progress: 55, declined: false, error: null }]);
    expect(hist.history.map((h) => [h.externalId, h.direction, h.body, h.status])).toEqual([['wamid.H1', 'in', 'Quero comprar', 'READ'], ['wamid.H2', 'out', 'Claro!', 'DELIVERED']]);

    const declined = whatsapp.parseCoexistence(wrap('history', { history: [{ errors: [{ code: 2593109, title: 'History sync is turned off' }] }] }));
    expect(declined.progress[0]).toMatchObject({ declined: true });
    expect(declined.history).toEqual([]);

    const contacts = whatsapp.parseCoexistence(wrap('smb_app_state_sync', { state_sync: [
      { type: 'contact', contact: { full_name: 'Maria Cliente', first_name: 'Maria', phone_number: '5531988887777' }, action: 'add', metadata: { timestamp: '1765200000' } },
      { type: 'contact', contact: { phone_number: '+55 31 97777-6666' }, action: 'remove' },
    ] }));
    expect(contacts.contacts).toEqual([
      { phoneNumberId: '1112223334', waId: '5531988887777', name: 'Maria Cliente', remove: false },
      { phoneNumberId: '1112223334', waId: '5531977776666', name: null, remove: true },
    ]);
    // o parser comum não confunde estes campos com mensagens recebidas
    expect(whatsapp.parseWebhook(wrap('smb_message_echoes', { message_echoes: [{ to: '5531988887777', id: 'x', type: 'text' }] })).inbound).toEqual([]);
  });
});

d('WhatsApp: vários números e coexistência (Postgres real)', () => {
  let db: Db; let org: string; let other: string; let demo: string;
  let owner: { id: string; email: string }; let seller: { id: string; email: string }; let finance: { id: string; email: string };
  const coexPhone = digits(15); const cloudPhone = digits(15); const waba = digits(15);
  const tokCoex = 'EAAGtokenCoex' + digits(20); const tokCloud = 'EAAGtokenCloud' + digits(20);
  let coexId: string; let cloudId: string;
  const client = '55319' + digits(8);
  const conv = async (wa: string) => (await db.pool.query('select * from public.conversations where organization_id = $1 and contact_wa_id = $2', [org, wa])).rows[0];
  const secrets = async () => Number((await db.pool.query("select count(*) n from vault.secrets where name like 'nutra_wa_%'")).rows[0]!.n);

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'wac-dono'); seller = await createUser(db, 'wac-vend'); finance = await createUser(db, 'wac-fin');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Coexistência', slug: uniqueSlug('wac') }));
    other = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Outra', slug: uniqueSlug('wac2') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: finance.email, role: 'finance' }));
    demo = await asUser(db, owner.id, (tx) => createDemoOrganization(tx));
  });
  afterAll(() => db.end());

  it('liga dois números (coexistência e cloud), cada um com o próprio token no cofre; regras de acesso', async () => {
    const base = { pin: null, display: '+55 31 97228-8230', wabaId: waba, businessId: null };
    await expect(asUser(db, seller.id, (tx) => connectWhatsappNumber(tx, org, { ...base, token: tokCoex, phoneNumberId: coexPhone, mode: 'coexistence' }))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => connectWhatsappNumber(tx, demo, { ...base, token: tokCoex, phoneNumberId: digits(15), mode: 'coexistence' }))).rejects.toThrow(/demonstração/);
    const before = await secrets();
    coexId = await asUser(db, owner.id, (tx) => connectWhatsappNumber(tx, org, { ...base, token: tokCoex, phoneNumberId: coexPhone, mode: 'coexistence' }));
    cloudId = await asUser(db, owner.id, (tx) => connectWhatsappNumber(tx, org, { ...base, display: '+55 31 90000-0000', token: tokCloud, pin: '123456', phoneNumberId: cloudPhone, mode: 'cloud' }));
    // 2 tokens dos números + PIN do número cloud + token/PIN da conexão antiga (reserva)
    expect(await secrets()).toBeGreaterThanOrEqual(before + 3);
    await expect(asUser(db, owner.id, (tx) => connectWhatsappNumber(tx, other, { ...base, token: tokCoex, phoneNumberId: coexPhone, mode: 'cloud' }))).rejects.toThrow(/outra organização/);

    const list = await asUser(db, seller.id, (tx) => whatsappNumbers(tx, org));
    expect(list.map((n) => [n.phoneNumberId, n.mode, n.contactsSync, n.historySync])).toEqual([
      [coexPhone, 'coexistence', 'pending', 'pending'], [cloudPhone, 'cloud', 'not_applicable', 'not_applicable']]);
    expect(list[0]!.syncDeadline!.getTime() - list[0]!.onboardedAt.getTime()).toBe(24 * 3600_000);
    expect(JSON.stringify(list)).not.toContain(tokCoex);
    await expect(asUser(db, owner.id, (tx) => whatsappNumberToken(tx, coexPhone))).rejects.toThrow();
    expect(await asService(db, (tx) => whatsappNumberToken(tx, coexPhone))).toBe(tokCoex);
    expect(await asService(db, (tx) => whatsappNumberToken(tx, cloudPhone))).toBe(tokCloud);
    expect(await asService(db, (tx) => orgForPhoneNumber(tx, coexPhone))).toBe(org);
    expect(await asService(db, (tx) => orgForPhoneNumber(tx, cloudPhone))).toBe(org);
    expect((await asUser(db, owner.id, (tx) => whatsappConnection(tx, org))).phoneNumberId).toBe(cloudPhone);   // reserva aponta para o último
  });

  it('atendente responsável: só quem responde atendimentos; conversa nova do número vai para ela', async () => {
    await expect(asUser(db, seller.id, (tx) => setWhatsappNumberAssignee(tx, org, coexId, seller.id))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => setWhatsappNumberAssignee(tx, org, coexId, finance.id))).rejects.toThrow(/não pode responder/);
    await asUser(db, owner.id, (tx) => setWhatsappNumberAssignee(tx, org, coexId, seller.id));
    const id = await asService(db, (tx) => ingestInbound(tx, org, { waId: client, name: 'Cliente Novo', externalId: 'wamid.in-' + digits(8), kind: 'text', body: 'Olá', at: null }, coexPhone));
    expect(id).not.toBeNull();
    const c = await conv(client);
    expect(c).toMatchObject({ assignee_user_id: seller.id, whatsapp_number_id: coexId, status: 'open', unread_count: 1 });
    // a resposta sai pelo número da conversa
    const ticket = await asUser(db, seller.id, (tx) => sendBegin(tx, org, { conversationId: c.id, body: 'Oi!' }));
    expect(ticket.phoneNumberId).toBe(coexPhone);
  });

  it('echo do celular entra como mensagem enviada, zera não lidas e é idempotente', async () => {
    const ext = 'wamid.echo-' + digits(8);
    const e = { waId: client, externalId: ext, kind: 'text', body: 'Respondi pelo celular', at: new Date() };
    expect(await asService(db, (tx) => ingestEcho(tx, org, coexPhone, e))).not.toBeNull();
    expect(await asService(db, (tx) => ingestEcho(tx, org, coexPhone, e))).toBeNull();
    const c = await conv(client);
    expect(c).toMatchObject({ unread_count: 0, last_preview: 'Respondi pelo celular' });
    const m = (await db.pool.query('select direction, status from public.conversation_messages where organization_id = $1 and external_id = $2', [org, ext])).rows;
    expect(m).toEqual([{ direction: 'out', status: 'sent' }]);
    await expect(asUser(db, owner.id, (tx) => ingestEcho(tx, org, coexPhone, { ...e, externalId: 'x' + digits(6) }))).rejects.toThrow();
  });

  it('histórico: conversa antiga entra fechada, sem eventos nem notificação; fora de ordem não troca a prévia; idempotente', async () => {
    const old = '55319' + digits(8);
    const events = async () => Number((await db.pool.query('select count(*) n from public.outbox_events where organization_id = $1', [org])).rows[0]!.n);
    const ev0 = await events();
    const t1 = new Date('2026-09-01T12:00:00Z'); const t2 = new Date('2026-09-01T12:05:00Z');
    const later = { waId: old, name: null, externalId: 'wamid.h2-' + digits(8), direction: 'out' as const, kind: 'text', body: 'Pode sim', at: t2, status: 'READ' };
    const earlier = { waId: old, name: null, externalId: 'wamid.h1-' + digits(8), direction: 'in' as const, kind: 'text', body: 'Posso pagar na entrega?', at: t1, status: null };
    expect(await asService(db, (tx) => ingestHistory(tx, org, coexPhone, later))).not.toBeNull();
    expect(await asService(db, (tx) => ingestHistory(tx, org, coexPhone, earlier))).not.toBeNull();
    expect(await asService(db, (tx) => ingestHistory(tx, org, coexPhone, earlier))).toBeNull();
    expect(await events()).toBe(ev0);
    const c = await conv(old);
    expect(c).toMatchObject({ status: 'closed', unread_count: 0, last_preview: 'Pode sim', whatsapp_number_id: coexId, assignee_user_id: seller.id });
    expect(new Date(c.last_message_at).getTime()).toBe(t2.getTime());
    expect(new Date(c.last_inbound_at).getTime()).toBe(t1.getTime());
    const st = (await db.pool.query('select direction, status from public.conversation_messages where conversation_id = $1 order by occurred_at', [c.id])).rows;
    expect(st).toEqual([{ direction: 'in', status: 'received' }, { direction: 'out', status: 'read' }]);
    const notes = (await db.pool.query("select count(*) n from public.notifications where organization_id = $1 and link = $2", [org, '/atendimentos/' + c.id])).rows[0]!;
    expect(Number(notes.n)).toBe(0);
  });

  it('contatos do celular dão nome à conversa sem nome (sem criar cliente); andamento da sincronização', async () => {
    const wa = '55319' + digits(8);
    await asService(db, (tx) => ingestHistory(tx, org, coexPhone, { waId: wa, name: null, externalId: 'wamid.hc-' + digits(8), direction: 'in', kind: 'text', body: 'oi', at: new Date('2026-08-01T00:00:00Z'), status: null }));
    const customers0 = Number((await db.pool.query('select count(*) n from public.customers where organization_id = $1', [org])).rows[0]!.n);
    await asService(db, (tx) => syncContact(tx, org, { waId: wa, name: 'Joana do Celular', remove: false }));
    expect((await conv(wa)).contact_name).toBe('Joana do Celular');
    expect(Number((await db.pool.query('select count(*) n from public.customers where organization_id = $1', [org])).rows[0]!.n)).toBe(customers0);
    await asService(db, (tx) => syncContact(tx, org, { waId: wa, name: null, remove: true }));
    expect((await db.pool.query('select count(*) n from public.whatsapp_contacts where organization_id = $1 and wa_id = $2', [org, wa])).rows[0]!.n).toBe('0');

    await asUser(db, owner.id, (tx) => markWhatsappSync(tx, coexPhone, 'contacts', 'requested', null, null));
    await expect(asUser(db, seller.id, (tx) => markWhatsappSync(tx, coexPhone, 'history', 'requested', null, null))).rejects.toThrow();
    await asService(db, (tx) => markWhatsappSync(tx, coexPhone, 'history', 'running', 40, null));
    await asService(db, (tx) => markWhatsappSync(tx, coexPhone, 'history', 'running', 20, null));   // chunk atrasado não volta a barra
    let n = (await asUser(db, owner.id, (tx) => whatsappNumbers(tx, org)))[0]!;
    expect([n.contactsSync, n.historySync, n.historyProgress]).toEqual(['requested', 'running', 40]);
    await asService(db, (tx) => markWhatsappSync(tx, coexPhone, 'history', 'done', 100, null));
    await asService(db, (tx) => markWhatsappSync(tx, coexPhone, 'history', 'running', 90, null));
    n = (await asUser(db, owner.id, (tx) => whatsappNumbers(tx, org)))[0]!;
    expect([n.historySync, n.historyProgress]).toEqual(['done', 100]);
  });

  it('desconectar um número apaga o token dele e mantém o outro; desconectar tudo apaga todos', async () => {
    await expect(asUser(db, seller.id, (tx) => disconnectWhatsappNumber(tx, org, cloudId))).rejects.toThrow();
    await asUser(db, owner.id, (tx) => disconnectWhatsappNumber(tx, org, cloudId));
    expect(await asService(db, (tx) => whatsappNumberToken(tx, cloudPhone))).toBeNull();
    expect(await asService(db, (tx) => whatsappNumberToken(tx, coexPhone))).toBe(tokCoex);
    expect((await asUser(db, owner.id, (tx) => whatsappConnection(tx, org))).phoneNumberId).toBe(coexPhone);
    expect((await conv(client)).whatsapp_number_id).toBe(coexId);
    await asUser(db, owner.id, (tx) => disconnectWhatsapp(tx, org));
    expect(await asUser(db, owner.id, (tx) => whatsappNumbers(tx, org))).toEqual([]);
    expect(await asService(db, (tx) => whatsappNumberToken(tx, coexPhone))).toBeNull();
    expect((await conv(client)).whatsapp_number_id).toBeNull();
  });
});
