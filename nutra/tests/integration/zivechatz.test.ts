import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db, Tx } from '@nutra/database';
import { addMember, attendingNow, flowSnapshot, sellerPanel, transitionOrder, ziveFunnelEnd, conversationOrders, conversationSummary, createCustomer, createOrder, createOrganization, customerConversation, getConversation, listConversations, marketingReport, trackingSummary, saveProduct, ziveBegin, ziveChoose, ziveDisconnect, ziveStatus, ziveStore, ziveTake } from '@nutra/domain';
import { zivechatz } from '@nutra/integrations';
import { syncZive } from '../../apps/web/lib/zive-core';
import { allowOrgCreation, asService, asUser, createUser, hasDb, testDb, uniqueSlug } from '../support/db';
import { startZive, type FakeTicket } from '../support/zive-server';

const d = hasDb() ? describe : describe.skip;
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const T = (id: number, min: number, extra: Partial<FakeTicket> = {}): FakeTicket => ({ id, connectionId: 3616, number: `5591${String(80000000 + id)}`, name: `Contato ${id}`, updatedAt: ago(min),
  messages: [{ fromMe: false, body: 'Oi, quero saber o preço', createdAt: ago(min + 5) }, { fromMe: true, body: 'Oi! São R$ 488', createdAt: ago(min) }], ...extra });

d('ZiveChatz: conversas só para leitura (Postgres real, servidor de imitação)', () => {
  let db: Db; let org: string; let owner: { id: string }; let seller: { id: string; email: string }; let other: { id: string; email: string }; let z: Awaited<ReturnType<typeof startZive>>;
  const run = <R,>(fn: (tx: Tx) => Promise<R>) => asService(db, fn);
  // a trava é de 45 s entre rodadas: aqui o relógio anda
  const sync = async (o: Parameters<typeof syncZive>[1] = {}) => { await db.pool.query("update private.zive_links set last_ok_at = last_ok_at - interval '1 minute' where organization_id = $1", [org]); return syncZive(run, { base: z.base, org, ...o }); };
  const status = () => asUser(db, owner.id, (tx) => ziveStatus(tx, org));
  const list = (u: string, box = 'zivechatz') => asUser(db, u, (tx) => listConversations(tx, org, { box, limit: 200 }));
  const login = async () => {
    const { state, verifier } = zivechatz.newLogin(); const redirect = 'http://127.0.0.1/volta'; const clientId = await zivechatz.register(redirect, z.base);
    await asUser(db, owner.id, (tx) => ziveBegin(tx, org, { stateHash: zivechatz.sha256(state), verifier, clientId, redirect }));
    const r = await fetch(zivechatz.authUrl({ clientId, redirectUri: redirect, state, verifier }, z.base), { redirect: 'manual' }); const q = new URL(r.headers.get('location')!).searchParams;
    expect(await asUser(db, owner.id, (tx) => ziveTake(tx, org, zivechatz.sha256('outro')))).toBeNull();
    const l = (await asUser(db, owner.id, (tx) => ziveTake(tx, org, zivechatz.sha256(q.get('state')!))))!;
    expect(await asUser(db, owner.id, (tx) => ziveTake(tx, org, zivechatz.sha256(state)))).toBeNull(); // uma vez só
    const tokens = await zivechatz.exchangeCode({ clientId, redirectUri: redirect, code: q.get('code')!, verifier: l.verifier }, z.base);
    const connections = await (await new zivechatz.ZiveClient(tokens.access, z.base).start()).connections();
    await asUser(db, owner.id, (tx) => ziveStore(tx, org, { clientId, redirect, tokens, connections }));
  };

  beforeAll(async () => {
    db = testDb(); owner = await createUser(db, 'zv-dono'); seller = await createUser(db, 'zv-clara'); other = await createUser(db, 'zv-outra'); await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Zive', slug: uniqueSlug('zv') }));
    for (const s of [seller, other]) await asUser(db, owner.id, (tx) => addMember(tx, org, { email: s.email, role: 'seller' }));
    z = await startZive([...Array.from({ length: 50 }, (_, i) => T(100 + i, 30 + i * 60)), T(500, 10, { connectionId: 2969 }), T(501, 11, { isGroup: true }), T(502, 60 * 24 * 20), T(503, 12, { messages: [] })]);
  });
  afterAll(async () => { await z.stop(); await db.end(); });

  it('login, escolha e primeira carga: só a conexão escolhida, só desde a data, sem grupos', async () => {
    await login();
    expect((await status())!.connections.map((c) => c.name)).toEqual(['Clarissa', 'SAMY']);
    expect((await sync()).orgs).toBe(0); // sem escolha não lê nada
    await expect(asUser(db, seller.id, (tx) => ziveChoose(tx, org, { connectionId: 3616, sellerId: seller.id, since: day(14) }))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => ziveChoose(tx, org, { connectionId: 9, sellerId: seller.id, since: day(14) }))).rejects.toThrow(/não encontrada/);
    await asUser(db, owner.id, (tx) => ziveChoose(tx, org, { connectionId: 3616, sellerId: seller.id, since: day(14) }));
    const a = await sync({ calls: 20 }); expect(a.errors).toBe(0); expect(a.tickets).toBeGreaterThan(0); expect(a.tickets).toBeLessThan(51); // o limite por rodada segura
    for (let i = 0; i < 5; i++) await sync({ calls: 30 });
    expect(await status()).toMatchObject({ historyDone: true, pending: 0, conversations: 50, lastError: null, needsLogin: false });
    expect(new Set(z.st.calls)).toEqual(new Set(['list_connections', 'list_tickets', 'get_conversation'])); // nunca envia nem altera
    expect(JSON.stringify(await status())).not.toContain('acesso-');
  });

  it('conversa com os dois lados, sem mexer nas filas; cada vendedora vê só as dela', async () => {
    const l = await list(seller.id); expect(l.total).toBe(50); expect(l.rows[0]).toMatchObject({ status: 'closed', source: 'zivechatz', unread: 0, assigneeId: seller.id, preview: 'Oi! São R$ 488' });
    expect((await list(other.id)).total).toBe(0); expect((await list(owner.id)).total).toBe(50); expect((await list(owner.id, 'closed')).total).toBe(0);
    expect(await asUser(db, owner.id, (tx) => conversationSummary(tx, org))).toMatchObject({ queue: 0, open: 0, pending: 0, waitingReply: 0, closedToday: 0 });
    const c = await asUser(db, seller.id, (tx) => getConversation(tx, org, l.rows[0]!.id)); expect(c.messages.map((m) => m.direction)).toEqual(['in', 'out']);
    await expect(asUser(db, other.id, (tx) => getConversation(tx, org, l.rows[0]!.id))).rejects.toThrow(/não encontrado/);
  });

  it('não somam nas conversas dos anúncios, que a Meta já conta', async () => {
    const p = { from: day(20), to: day(0) };
    expect((await asUser(db, owner.id, (tx) => marketingReport(tx, org, { ...p, group: 'day' }))).totals.conversations).toBe(0);
    expect((await asUser(db, owner.id, (tx) => trackingSummary(tx, org, p))).conversations).toBe(0);
  });

  it('mensagem nova entra sem repetir as antigas; mídia vira indicação', async () => {
    const t = z.st.tickets[3]!; t.messages.push({ fromMe: false, body: '[audio]', createdAt: ago(1) }, { fromMe: false, body: 'Fechado!', createdAt: ago(0) }); t.updatedAt = ago(0); z.st.calls.length = 0;
    const r = await sync(); expect(r).toMatchObject({ tickets: 1, messages: 2, errors: 0 }); expect(z.st.calls.length).toBeLessThan(5);
    const top = (await list(seller.id)).rows[0]!; expect(top.preview).toBe('Fechado!');
    expect((await asUser(db, seller.id, (tx) => getConversation(tx, org, top.id))).messages.map((m) => m.kind)).toEqual(['text', 'text', 'audio', 'text']);
    expect((await sync()).tickets).toBe(0);
  });

  it('liga ao cliente e ao pedido pelo telefone, com ou sem 55 e nono dígito, mesmo cadastrado depois', async () => {
    const id = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Maria', phone: '(91) 98000-0105', tags: '' }));
    const p = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'ZV', name: 'Frasco', priceCents: '488,00', costCents: '7,00', active: 'on' }));
    await asUser(db, owner.id, (tx) => createOrder(tx, org, { customerId: id, items: [{ productId: p, quantity: 1 }], discountCents: '0', shippingCents: '0' }));
    await sync();
    const c = (await asUser(db, owner.id, (tx) => customerConversation(tx, org, id)))!; const g = await asUser(db, owner.id, (tx) => getConversation(tx, org, c));
    expect(g.conversation).toMatchObject({ customerId: id, waId: '559180000105' }); expect((await asUser(db, owner.id, (tx) => conversationOrders(tx, org, c, id))).length).toBe(1);
  });

  it('acesso vencido renova sozinho; fora do ar tenta de novo; cancelado pede login e para', async () => {
    const age = () => db.pool.query("select vault.update_secret(tokens_id, (jsonb_set(d.decrypted_secret::jsonb, '{expiresAt}', '1'))::text) from private.zive_links l join vault.decrypted_secrets d on d.id = l.tokens_id where l.organization_id = $1", [org]);
    const n = z.st.n; await age(); expect((await sync()).errors).toBe(0); expect(z.st.n).toBe(n + 1);
    z.st.down = true; expect((await sync()).errors).toBe(1); expect(await status()).toMatchObject({ needsLogin: false }); expect((await status())!.lastError).toMatch(/tenta de novo/);
    z.st.down = false; expect((await sync()).errors).toBe(0); expect((await status())!.lastError).toBeNull();
    z.st.refresh = 'cancelado'; await age(); await sync(); expect(await status()).toMatchObject({ needsLogin: true }); expect((await sync()).orgs).toBe(0);
    await login(); expect(await status()).toMatchObject({ needsLogin: false, connectionId: 3616, conversations: 50 }); expect((await sync()).errors).toBe(0); // entrar de novo mantém a escolha
  });

  it('chave manual: aceita a chave ou o comando inteiro, não renova e pede outra quando é removida lá', async () => {
    const k = z.st.access;
    expect(zivechatz.readKey(` ${k} `)).toBe(k);
    expect(zivechatz.readKey(`claude mcp add --transport http zivechatz https://x/mcp --header "Authorization: Bearer ${k}"`)).toBe(k);
    expect(zivechatz.readKey('https://backend2.zivechatz.com.br/mcp')).toBeNull(); expect(zivechatz.readKey('curta')).toBeNull(); expect(zivechatz.readKey('duas palavras soltas aqui')).toBeNull();
    const connections = await (await new zivechatz.ZiveClient(k, z.base).start()).connections();
    await asUser(db, owner.id, (tx) => ziveStore(tx, org, { clientId: zivechatz.MANUAL, redirect: zivechatz.MANUAL, tokens: zivechatz.manualTokens(k), connections }));
    const n = z.st.n; expect((await sync()).errors).toBe(0); expect(z.st.n).toBe(n); expect(await status()).toMatchObject({ connectionId: 3616, needsLogin: false });
    z.st.access = 'removida-xxxxxxxxxxxxxxxx'; await sync(); expect(await status()).toMatchObject({ needsLogin: true }); expect((await status())!.lastError).toMatch(/chave nova/);
    await zivechatz.revoke(zivechatz.MANUAL, zivechatz.manualTokens(k), z.base); expect(z.st.revoked).toEqual([]);
    z.st.access = k; await asUser(db, owner.id, (tx) => ziveStore(tx, org, { clientId: zivechatz.MANUAL, redirect: zivechatz.MANUAL, tokens: zivechatz.manualTokens(k), connections })); expect((await sync()).errors).toBe(0);
  });

  it('parada longa: volta a ler o que ficou no meio', async () => {
    await db.pool.query("update private.zive_links set cursor_at = now() - interval '3 days' where organization_id = $1", [org]);
    for (let i = 0; i < 130; i++) z.st.tickets.push(T(1000 + i, 1 + i));
    for (let i = 0; i < 14; i++) await sync({ calls: 25 });
    expect(await status()).toMatchObject({ conversations: 180, pending: 0, historyDone: true });
  });

  it('em atendimento: só depois do fim do funil e da primeira mensagem da atendente; sai quando compra', async () => {
    const END = 'Posso agendar a sua entrega? 🔥\n\nQual você vai querer?'; const now = () => asUser(db, owner.id, (tx) => attendingNow(tx, org));
    const say = async (i: number, ...m: [boolean, string, number][]) => { const t = z.st.tickets[i]!; for (const [fromMe, body, min] of m) t.messages.push({ fromMe, body, createdAt: ago(min) }); t.updatedAt = ago(0); await sync(); };
    await say(10, [true, END, 40]); expect(await now()).toMatchObject({ attending: 0, waiting: 0 }); // sem o texto configurado não marca
    await expect(asUser(db, seller.id, (tx) => ziveFunnelEnd(tx, org, 'Posso agendar'))).rejects.toThrow(); await expect(asUser(db, owner.id, (tx) => ziveFunnelEnd(tx, org, 'oi'))).rejects.toThrow(/última mensagem/);
    expect(await asUser(db, owner.id, (tx) => ziveFunnelEnd(tx, org, ' posso agendar  a sua entrega? '))).toBe(1); // vale para as que já vieram
    expect(await now()).toMatchObject({ attending: 0, waiting: 1 }); expect((await now()).rows[0]).toMatchObject({ stage: 'waiting', replied: false }); expect((await status())!.funnelLast).toBeInstanceOf(Date);
    await say(10, [false, 'Quero o de 4 meses', 30]); expect(await now()).toMatchObject({ attending: 0, waiting: 1, rows: [{ replied: true }] }); // terminou o funil e ninguém atendeu, tenha escrito ou não
    const flow = () => asUser(db, owner.id, (tx) => flowSnapshot(tx, org)); let fl = await flow(); expect(fl.stages).toMatchObject({ waiting: { value: 1, extra: 1 }, attending: { value: 0 } });
    expect(Math.round((Date.now() - Date.parse(fl.oldest!)) / 60_000)).toBe(40); expect(fl.speed).toMatchObject({ attended: 0, median: null }); // a espera conta do fim do funil, não da resposta
    expect((await list(seller.id, 'waiting')).total).toBe(1); expect((await list(seller.id, 'attending')).total).toBe(0);
    expect((await asUser(db, seller.id, (tx) => sellerPanel(tx, org))).urgent).toMatchObject({ count: 1, items: [{ mine: true, preview: 'Escreveu depois do funil' }] }); // a atendente vê no painel dela
    expect((await asUser(db, other.id, (tx) => sellerPanel(tx, org))).urgent?.count).toBe(0);
    await say(10, [true, END, 25]); expect((await now()).attending).toBe(0); // o robô repetir a mensagem não é atendimento
    await say(10, [true, '🎙️ 0:12', 20]); let a = await now(); expect(a).toMatchObject({ attending: 1, waiting: 0, clientWaits: 0 }); expect(a.rows[0]).toMatchObject({ stage: 'attending', name: 'Contato 110' });
    expect(a.events.map((e) => e.kind)).toEqual(['attendant', 'handoff']);
    await say(10, [false, 'Fechado', 10]); a = await now(); expect(a.clientWaits).toBe(1); fl = await flow(); expect(fl.stages).toMatchObject({ waiting: { value: 0 }, attending: { value: 1, extra: 1 } }); expect(fl.oldest).toBeNull();
    expect((await asUser(db, seller.id, (tx) => sellerPanel(tx, org))).urgent?.count).toBe(0);
    await say(11, [true, 'Oi, sou a Clara', 9]); expect((await now()).attending).toBe(1); // atendente escreveu antes do fim do funil: não conta
    expect((await list(seller.id, 'attending')).rows).toMatchObject([{ stage: 'attending' }]); expect((await list(other.id, 'attending')).total).toBe(0);
    expect(await asUser(db, seller.id, (tx) => attendingNow(tx, org))).toMatchObject({ attending: 1 }); expect(await asUser(db, other.id, (tx) => attendingNow(tx, org))).toMatchObject({ attending: 0, events: [] });
    const cu = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Dez', phone: '(91) 98000-0110', tags: '' })); const p = (await db.pool.query('select id from public.products where organization_id = $1 limit 1', [org])).rows[0].id;
    const o = await asUser(db, owner.id, (tx) => createOrder(tx, org, { customerId: cu, items: [{ productId: p, quantity: 1 }], discountCents: '0', shippingCents: '0' })); await sync(); expect((await now()).attending).toBe(1); // rascunho ainda não é venda
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: o, axis: 'commercial', to: 'confirmed' })); expect(await now()).toMatchObject({ attending: 0, waiting: 0 });
    await say(12, [true, END, 5], [true, 'Oi!', 4]); expect((await now()).attending).toBe(1);
    await db.pool.query("update public.conversations set last_message_at = now() - interval '25 hours' where organization_id = $1 and attended_at is not null", [org]); expect((await now()).attending).toBe(0); // 24 h sem mensagem
  });

  it('desconectar apaga o acesso; as conversas só saem se a pessoa pedir', async () => {
    await expect(asUser(db, seller.id, (tx) => ziveDisconnect(tx, org, true))).rejects.toThrow();
    await asUser(db, owner.id, (tx) => ziveDisconnect(tx, org, false)); expect(await status()).toBeNull(); expect((await list(owner.id)).total).toBe(180);
    expect((await db.pool.query("select count(*)::int n from vault.secrets where name like 'nutra_zive_%'")).rows[0].n).toBe(0);
    await login(); await asUser(db, owner.id, (tx) => ziveDisconnect(tx, org, true)); expect((await list(owner.id)).total).toBe(0);
  });
});
