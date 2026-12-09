import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addFunnelMedia, addMember, claimConversation, connectWhatsapp, createOrganization, deleteFunnelMedia, getFunnel, ingestInbound, listFunnelRuns, listFunnels,
  recordReplyId, saveFunnel, setFunnelEnabled, startFunnelManual, stopConversationFunnel,
} from '@nutra/domain';
import { drainOnce } from '@nutra/events/outbox';
import { funnelConsumer, matchOption, matchRoute, runFunnels } from '@nutra/automation-engine';
import type { FunnelFlow } from '@nutra/validation';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
let seq = 0;
const num = () => String(100000000000 + Math.floor(Math.random() * 1e9) + ++seq);
const CFG = { token: 'test-token-xyz', version: 'v27.0', appId: null, appSecret: null };

const FLOW: FunnelFlow = {
  start: 'a',
  nodes: [
    { id: 'a', type: 'text', text: 'Oi {primeiro_nome}! Que bom te ver por aqui.', typing: 3, next: 'b', x: 0, y: 0 },
    { id: 'b', type: 'question', text: 'Qual o seu objetivo?', options: [{ id: 'o1', label: 'Emagrecer', next: 'c' }, { id: 'o2', label: 'Ganhar massa', next: 'e' }],
      listButton: 'Ver opções', otherNext: null, timeout: { amount: 2, unit: 'h' }, timeoutNext: 'e', typing: 0, x: 0, y: 0 },
    { id: 'c', type: 'wait', amount: 3, unit: 's', next: 'd', x: 0, y: 0 },
    { id: 'd', type: 'handoff', note: 'Quer emagrecer', x: 0, y: 0 },
    { id: 'e', type: 'end', x: 0, y: 0 },
  ],
};

d('Funis de WhatsApp (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let seller: { id: string; email: string }; let org: string; let phoneId: string;
  const calls: { url: string; body: Record<string, unknown> | null }[] = [];
  const fakeFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null;
    calls.push({ url: u, body });
    if (u.endsWith('/media')) return new Response(JSON.stringify({ id: `MEDIA${++seq}` }), { status: 200 });
    if (body?.typing_indicator) return new Response(JSON.stringify({ success: true }), { status: 200 });
    return new Response(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: `wamid.OUT${++seq}` }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const sleeps: number[] = [];
  const deps = () => ({ run: <T,>(fn: (tx: import('@nutra/database').Tx) => Promise<T>) => asService(db, fn), whatsapp: CFG, fetch: fakeFetch,
    sleep: async (ms: number) => { sleeps.push(ms); } });
  const drain = async () => { for (let i = 0; i < 5; i++) { const r = await drainOnce(db, [funnelConsumer()], 200); if (!r.published && !r.failed) break; } };
  const inbound = async (wa: string, body: string, replyId?: string) => {
    const ext = `wamid.IN${num()}`;
    await asService(db, async (tx) => {
      await ingestInbound(tx, org, { waId: wa, name: 'Maria Souza', externalId: ext, kind: replyId ? 'interactive' : 'text', body, at: null });
      if (replyId) await recordReplyId(tx, org, ext, replyId);
    });
    return ext;
  };
  const runOf = async (wa: string) => (await asService(db, (tx) => tx.query(`
    select r.* from public.funnel_runs r join public.conversations c on c.id = r.conversation_id
     where c.organization_id = $1 and c.contact_wa_id = $2 order by r.started_at desc limit 1`, [org, wa]))).rows[0];
  const convOf = async (wa: string) => (await asService(db, (tx) => tx.query('select id from public.conversations where organization_id = $1 and contact_wa_id = $2', [org, wa]))).rows[0]!.id as string;

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'fu-dono'); seller = await createUser(db, 'fu-vend');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Funis', slug: uniqueSlug('fu') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    phoneId = num();
    await asUser(db, owner.id, (tx) => connectWhatsapp(tx, org, { phoneNumberId: phoneId, wabaId: '123456789', display: '+55 91 0000-0000' }));
  });
  afterAll(() => db.end());

  it('validação: botão com mais de 20 letras, passo inexistente e permissão de quem gerencia', async () => {
    const base = { name: 'Teste', trigger: 'new_conversation', keywords: [], campaignIds: [], adIds: [] };
    await expect(asUser(db, owner.id, (tx) => saveFunnel(tx, org, { ...base, flow: { start: 'a', nodes: [
      { id: 'a', type: 'question', text: 'Oi?', options: [{ id: 'o1', label: 'Um texto grande demais para botão', next: null }] }] } }))).rejects.toThrow(/20 letras/);
    await expect(asUser(db, owner.id, (tx) => saveFunnel(tx, org, { ...base, flow: { start: 'a', nodes: [{ id: 'a', type: 'text', text: 'Oi', next: 'zz' }] } }))).rejects.toThrow(/não existe/);
    await expect(asUser(db, seller.id, (tx) => saveFunnel(tx, org, { ...base, flow: { start: null, nodes: [] } }))).rejects.toThrow();
    // lista com 4+ opções aceita títulos de até 24 letras
    const long = await asUser(db, owner.id, (tx) => saveFunnel(tx, org, { ...base, name: 'Lista', trigger: 'manual', flow: { start: 'a', nodes: [
      { id: 'a', type: 'question', text: 'Escolha', options: ['Tratamento de 30 dias A', 'Tratamento de 60 dias B', 'Tratamento 90 dias C', 'Falar com alguém'].map((l, i) => ({ id: `o${i}`, label: l, next: null })) }] } }));
    expect(long).toMatch(/[0-9a-f-]{36}/);
    // funil vazio não liga
    const empty = await asUser(db, owner.id, (tx) => saveFunnel(tx, org, { ...base, name: 'Vazio', flow: { start: null, nodes: [] } }));
    await expect(asUser(db, owner.id, (tx) => setFunnelEnabled(tx, org, { funnelId: empty, enabled: 'true' }))).rejects.toThrow(/pelo menos um passo/);
  });

  it('primeira mensagem: boas-vindas com "digitando", pergunta com botões, resposta pelo botão e passagem para a atendente', async () => {
    const id = await asUser(db, owner.id, (tx) => saveFunnel(tx, org, { name: 'Boas-vindas', trigger: 'new_conversation', keywords: [], campaignIds: [], adIds: [], flow: FLOW }));
    await asUser(db, owner.id, (tx) => setFunnelEnabled(tx, org, { funnelId: id, enabled: 'true' }));
    const wa = '5591988880001';
    await inbound(wa, 'Oi, vi o anúncio');
    await drain();
    expect((await runOf(wa)).status).toBe('running');
    calls.length = 0; sleeps.length = 0;
    const r1 = await runFunnels(deps());
    expect(r1).toMatchObject({ runs: 1, sent: 2, failed: 0 });
    expect(calls[0]!.body).toMatchObject({ status: 'read', typing_indicator: { type: 'text' } });   // digitando antes do texto
    expect(sleeps).toContain(3000);
    expect(calls[1]!.body).toMatchObject({ type: 'text', text: { body: 'Oi Maria! Que bom te ver por aqui.' } });
    expect(calls[2]!.body).toMatchObject({ type: 'interactive', interactive: { type: 'button', action: { buttons: [{ reply: { id: 'b.o1', title: 'Emagrecer' } }, { reply: { id: 'b.o2' } }] } } });
    let run = await runOf(wa);
    expect(run).toMatchObject({ status: 'waiting_reply', node: 'b' });
    expect(new Date(run.wake_at).getTime()).toBeGreaterThan(Date.now() + 3600_000);   // prazo de 2 h para responder

    // nada a fazer até o cliente responder
    expect((await runFunnels(deps())).runs).toBe(0);

    await inbound(wa, 'Emagrecer', 'b.o1');
    await drain();
    calls.length = 0; sleeps.length = 0;
    await runFunnels(deps());
    expect(sleeps).toContain(3000);           // espera curta acontece na hora
    run = await runOf(wa);
    expect(run).toMatchObject({ status: 'handed_off', node: 'd' });
    const conv = await convOf(wa);
    const sys = (await asService(db, (tx) => tx.query(`select body from public.conversation_messages where conversation_id = $1 and kind = 'system'`, [conv]))).rows;
    expect(sys.map((x) => x.body).join()).toMatch(/Boas-vindas.*passou para a atendente/);
    const out = (await asService(db, (tx) => tx.query(`select kind, status from public.conversation_messages where conversation_id = $1 and direction = 'out' order by id`, [conv]))).rows;
    expect(out).toEqual([{ kind: 'text', status: 'sent' }, { kind: 'interactive', status: 'sent' }]);
    const steps = (await asService(db, (tx) => tx.query('select kind, status, detail from public.funnel_run_steps where run_id = $1 order by id', [run.id]))).rows;
    expect(steps.map((s) => s.kind)).toEqual(['start', 'text', 'question', 'answer', 'wait', 'handoff']);
    expect(steps.find((s) => s.kind === 'answer')!.detail).toBe('Emagrecer');

    // mensagens seguintes não reiniciam o funil de primeira mensagem
    await inbound(wa, 'Oi de novo');
    await drain();
    expect((await runOf(wa)).id).toBe(run.id);

    const list = await asUser(db, owner.id, (tx) => listFunnels(tx, org));
    expect(list.find((f) => f.id === id)!.stats).toMatchObject({ entered: 1, handedOff: 1, active: 0 });
    await asUser(db, owner.id, (tx) => setFunnelEnabled(tx, org, { funnelId: id, enabled: 'false' }));
  });

  it('resposta digitada, "não entendi" e sem resposta no prazo', async () => {
    const id = await asUser(db, owner.id, (tx) => saveFunnel(tx, org, { name: 'Palavra', trigger: 'keyword', keywords: 'preço, valor', campaignIds: [], adIds: [], flow: FLOW }));
    await asUser(db, owner.id, (tx) => setFunnelEnabled(tx, org, { funnelId: id, enabled: 'true' }));
    const wa = '5591988880002';
    await inbound(wa, 'Bom dia');                 // sem palavra-chave: nada
    await drain();
    expect(await runOf(wa)).toBeUndefined();
    await inbound(wa, 'Qual o VALOR do kit?');
    await drain();
    expect((await runOf(wa)).source).toBe('keyword');
    await runFunnels(deps());
    await inbound(wa, 'hmm sei lá');
    await drain(); calls.length = 0;
    await runFunnels(deps());
    expect(calls.at(-1)!.body).toMatchObject({ type: 'interactive' });                 // pergunta de novo
    expect(JSON.stringify(calls.at(-1)!.body)).toContain('Não entendi');
    await inbound(wa, '2');                         // número da opção
    await drain();
    await runFunnels(deps());
    expect(await runOf(wa)).toMatchObject({ status: 'done', node: 'e' });

    // outro contato não responde: prazo vencido segue para "sem resposta"
    const wa2 = '5591988880003';
    await inbound(wa2, 'preço');
    await drain();
    await runFunnels(deps());
    const r = await runOf(wa2);
    await asService(db, (tx) => tx.query(`update public.funnel_runs set wake_at = now() - interval '1 minute' where id = $1`, [r.id]));
    await runFunnels(deps());
    expect(await runOf(wa2)).toMatchObject({ status: 'done', node: 'e' });
    await asUser(db, owner.id, (tx) => setFunnelEnabled(tx, org, { funnelId: id, enabled: 'false' }));
  });

  it('espera longa volta depois; atendente que responde para o funil; colocar no funil pela conversa', async () => {
    const id = await asUser(db, owner.id, (tx) => saveFunnel(tx, org, { name: 'Manual', trigger: 'manual', keywords: [], campaignIds: [], adIds: [], flow: { start: 'a', nodes: [
      { id: 'a', type: 'wait', amount: 2, unit: 'h', next: 'b' }, { id: 'b', type: 'text', text: 'Conseguiu ver?', next: null }] } }));
    const wa = '5591988880004';
    await inbound(wa, 'Oi');
    await drain();
    const conv = await convOf(wa);
    await expect(asUser(db, seller.id, (tx) => startFunnelManual(tx, org, { funnelId: id, conversationId: conv }))).rejects.toThrow(/desligado/);
    await asUser(db, owner.id, (tx) => setFunnelEnabled(tx, org, { funnelId: id, enabled: 'true' }));
    await asUser(db, seller.id, (tx) => claimConversation(tx, org, conv));
    await asUser(db, seller.id, (tx) => startFunnelManual(tx, org, { funnelId: id, conversationId: conv }));
    await runFunnels(deps());
    let r = await runOf(wa);
    expect(r).toMatchObject({ status: 'waiting_time', node: 'a', source: 'manual' });
    await asService(db, (tx) => tx.query(`update public.funnel_runs set wake_at = now() - interval '1 second' where id = $1`, [r.id]));
    calls.length = 0;
    await runFunnels(deps());
    expect(calls.at(-1)!.body).toMatchObject({ text: { body: 'Conseguiu ver?' } });
    expect(await runOf(wa)).toMatchObject({ status: 'done' });

    await asUser(db, seller.id, (tx) => startFunnelManual(tx, org, { funnelId: id, conversationId: conv }));
    expect(await asUser(db, seller.id, (tx) => stopConversationFunnel(tx, org, conv, 'A atendente respondeu'))).toBe(true);
    r = await runOf(wa);
    expect(r).toMatchObject({ status: 'stopped', detail: 'A atendente respondeu' });
    const runs = await asUser(db, owner.id, (tx) => listFunnelRuns(tx, org, { funnelId: id }));
    expect(runs[0]).toMatchObject({ status: 'stopped', contact: 'Maria Souza' });
  });

  it('anúncio: funil escolhido pelo criativo; mídia sobe uma vez ao WhatsApp e é reaproveitada', async () => {
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    const mediaId = await asUser(db, owner.id, (tx) => addFunnelMedia(tx, org, { name: 'kit.png', mime: 'image/png', data: png }));
    await expect(asUser(db, owner.id, (tx) => addFunnelMedia(tx, org, { name: 'x.exe', mime: 'application/x-msdownload', data: png }))).rejects.toThrow(/Formato/);
    const voice = await asUser(db, owner.id, (tx) => addFunnelMedia(tx, org, { name: 'audio.opus', mime: '', data: png }));
    const v = (await asService(db, (tx) => tx.query('select kind, mime, voice from public.funnel_media where id = $1', [voice]))).rows[0];
    expect(v).toEqual({ kind: 'audio', mime: 'audio/ogg', voice: true });
    const id = await asUser(db, owner.id, (tx) => saveFunnel(tx, org, { name: 'Anúncio kit', trigger: 'ad', keywords: [], campaignIds: [], adIds: ['120200000000001'], flow: { start: 'a', nodes: [
      { id: 'a', type: 'media', mediaId, caption: 'Olha o kit, {nome}', next: 'b' }, { id: 'b', type: 'media', mediaId: voice, next: null }] } }));
    await asUser(db, owner.id, (tx) => setFunnelEnabled(tx, org, { funnelId: id, enabled: 'true' }));
    await expect(asUser(db, owner.id, (tx) => deleteFunnelMedia(tx, org, mediaId))).rejects.toThrow(/em uso/);

    for (const wa of ['5591988880005', '5591988880006']) {
      await asService(db, async (tx) => {
        await ingestInbound(tx, org, { waId: wa, name: 'Ana', externalId: `wamid.IN${num()}`, kind: 'text', body: 'Quero saber mais', at: null });
        await tx.query(`update public.conversations set ad_source_id = '120200000000001' where organization_id = $1 and contact_wa_id = $2`, [org, wa]);
      });
      await drain();
      expect((await runOf(wa)).source).toBe('ad');
    }
    calls.length = 0;
    await runFunnels(deps());
    expect(calls.filter((c) => c.url.endsWith('/media'))).toHaveLength(2);           // uma vez por arquivo, não por contato
    const imgs = calls.filter((c) => c.body?.type === 'image');
    expect(imgs).toHaveLength(2);
    expect(imgs[0]!.body).toMatchObject({ image: { caption: 'Olha o kit, Ana' } });
    expect(calls.find((c) => c.body?.type === 'audio')!.body).toMatchObject({ audio: { voice: true } });
  });

  /** Coloca o contato no funil pela conversa (gatilho manual), como a atendente faz. */
  const enter = async (funnelId: string, wa: string) => {
    await inbound(wa, 'Oi'); await drain();
    const conv = await convOf(wa);
    await asUser(db, owner.id, (tx) => claimConversation(tx, org, conv));
    await asUser(db, owner.id, (tx) => startFunnelManual(tx, org, { funnelId, conversationId: conv }));
    return conv;
  };
  const stepsOf = async (runId: string) => (await asService(db, (tx) => tx.query('select node, kind, status, detail from public.funnel_run_steps where run_id = $1 order by id', [runId]))).rows;

  it('a execução segue as ligações (não a ordem das caixas) e "Aguardar resposta" escolhe o caminho pela palavra, pela resposta ou pelo prazo', async () => {
    // caixas fora de ordem de propósito: o caminho é a → r → (p → h | h | z)
    const flow = { start: 'a', nodes: [
      { id: 'h', type: 'handoff', note: 'Respondeu ao funil', x: 700, y: 0 },
      { id: 'p', type: 'text', text: 'O tratamento de 60 dias custa R$ 199.', next: 'h', x: 500, y: 0 },
      { id: 'z', type: 'end', x: 500, y: 300 },
      { id: 'r', type: 'reply', routes: [{ id: 'k1', keywords: ['preço', 'quanto custa'], next: 'p' }], next: 'h', timeout: { amount: 30, unit: 'm' }, timeoutNext: 'z', x: 250, y: 0 },
      { id: 'a', type: 'text', text: 'Oi {primeiro_nome}! Me conta o que você procura.', next: 'r', x: 0, y: 0 },
    ] };
    const id = await asUser(db, owner.id, (tx) => saveFunnel(tx, org, { name: 'Ligações', trigger: 'manual', keywords: [], campaignIds: [], adIds: [], flow }));
    // o desenho volta igual do banco (caminhos por palavra e prazo)
    const saved = await asUser(db, owner.id, (tx) => getFunnel(tx, org, id));
    expect(saved!.flow.nodes.find((n) => n.id === 'r')).toMatchObject({ type: 'reply', routes: [{ id: 'k1', keywords: ['preço', 'quanto custa'], next: 'p' }], next: 'h', timeoutNext: 'z' });
    await expect(asUser(db, owner.id, (tx) => saveFunnel(tx, org, { name: 'Ruim', trigger: 'manual', keywords: [], campaignIds: [], adIds: [], flow: { start: 'r', nodes: [
      { id: 'r', type: 'reply', routes: [{ id: 'k1', keywords: [], next: null }], next: null }] } }))).rejects.toThrow(/pelo menos uma palavra/);
    await asUser(db, owner.id, (tx) => setFunnelEnabled(tx, org, { funnelId: id, enabled: 'true' }));

    // 1) perguntou o preço: caminho da palavra
    const wa = '5591988880011';
    await enter(id, wa);
    calls.length = 0;
    await runFunnels(deps());
    expect(calls.map((c) => c.body?.type)).toEqual(['text']);
    expect(calls[0]!.body).toMatchObject({ text: { body: 'Oi Maria! Me conta o que você procura.' } });
    let run = await runOf(wa);
    expect(run).toMatchObject({ status: 'waiting_reply', node: 'r' });
    expect(new Date(run.wake_at).getTime()).toBeGreaterThan(Date.now() + 25 * 60_000);
    expect((await runFunnels(deps())).runs).toBe(0);                 // parado até o cliente escrever
    await inbound(wa, 'Quanto CUSTA o kit?');
    await drain(); calls.length = 0;
    await runFunnels(deps());
    expect(calls.map((c) => (c.body?.text as { body: string } | undefined)?.body)).toEqual(['O tratamento de 60 dias custa R$ 199.']);
    run = await runOf(wa);
    expect(run).toMatchObject({ status: 'handed_off', node: 'h' });
    expect((await stepsOf(run.id)).map((x) => `${x.node}:${x.kind}`)).toEqual(['a:start', 'a:text', 'r:wait', 'r:answer', 'p:text', 'h:handoff']);
    expect((await stepsOf(run.id)).find((x) => x.kind === 'answer')!.detail).toBe('Quanto CUSTA o kit?');

    // 2) respondeu outra coisa: segue pela ligação "qualquer outra resposta", sem passar pelo preço
    const wa2 = '5591988880012';
    await enter(id, wa2);
    await runFunnels(deps());
    await inbound(wa2, 'ok, obrigada');
    await drain(); calls.length = 0;
    await runFunnels(deps());
    expect(calls).toHaveLength(0);
    run = await runOf(wa2);
    expect(run).toMatchObject({ status: 'handed_off', node: 'h' });
    expect((await stepsOf(run.id)).map((x) => `${x.node}:${x.kind}`)).toEqual(['a:start', 'a:text', 'r:wait', 'r:answer', 'h:handoff']);

    // 3) não respondeu no prazo: segue pela ligação "sem resposta"
    const wa3 = '5591988880013';
    await enter(id, wa3);
    await runFunnels(deps());
    run = await runOf(wa3);
    await asService(db, (tx) => tx.query(`update public.funnel_runs set wake_at = now() - interval '1 minute' where id = $1`, [run.id]));
    await runFunnels(deps());
    expect(await runOf(wa3)).toMatchObject({ status: 'done', node: 'z' });
    expect((await stepsOf(run.id)).at(-2)).toMatchObject({ node: 'r', kind: 'answer', status: 'skipped' });
    await asUser(db, owner.id, (tx) => setFunnelEnabled(tx, org, { funnelId: id, enabled: 'false' }));
  });

  it('áudio depois da resposta: arquivo sobe antes, "digitando…" pela duração escolhida na mensagem do cliente e o áudio logo em seguida', async () => {
    const ogg = new Uint8Array([79, 103, 103, 83, 0, 2, 9, 9, 9, 7]);
    const audio = await asUser(db, owner.id, (tx) => addFunnelMedia(tx, org, { name: 'resposta.ogg', mime: 'audio/ogg', data: ogg }));
    const base = { name: 'Áudio', trigger: 'manual', keywords: [], campaignIds: [], adIds: [] };
    // a Meta apaga o indicador em 25 s: mais que isso não é aceito
    await expect(asUser(db, owner.id, (tx) => saveFunnel(tx, org, { ...base, flow: { start: 'a', nodes: [{ id: 'a', type: 'media', mediaId: audio, typing: 26, next: null }] } }))).rejects.toThrow();
    const id = await asUser(db, owner.id, (tx) => saveFunnel(tx, org, { ...base, flow: { start: 'r', nodes: [
      { id: 'r', type: 'reply', next: 'au' },
      { id: 'au', type: 'media', mediaId: audio, typing: 8, next: 'au2' },          // indicador ligado, 8 s
      { id: 'au2', type: 'media', mediaId: audio, typing: 0, next: null },          // indicador desligado
    ] } }));
    await asUser(db, owner.id, (tx) => setFunnelEnabled(tx, org, { funnelId: id, enabled: 'true' }));
    const wa = '5591988880014';
    await enter(id, wa);
    calls.length = 0;
    await runFunnels(deps());
    expect(calls).toHaveLength(0);                                    // só espera a resposta
    expect(await runOf(wa)).toMatchObject({ status: 'waiting_reply', node: 'r' });

    const reply = await inbound(wa, 'Pode mandar o áudio');
    await drain(); calls.length = 0; sleeps.length = 0;
    await runFunnels(deps());
    expect(calls.map((c) => (c.url.endsWith('/media') ? 'upload' : c.body?.typing_indicator ? 'digitando' : c.body?.type))).toEqual(['upload', 'digitando', 'audio', 'audio']);
    expect(calls[1]!.body).toEqual({ messaging_product: 'whatsapp', status: 'read', message_id: reply, typing_indicator: { type: 'text' } });
    expect(sleeps).toEqual([8000]);
    expect(calls[2]!.body).toMatchObject({ type: 'audio', audio: { voice: true } });
    expect((calls[2]!.body!.audio as { id: string }).id).toBe((calls[3]!.body!.audio as { id: string }).id);   // subiu uma vez só
    expect(await runOf(wa)).toMatchObject({ status: 'done' });
    await asUser(db, owner.id, (tx) => setFunnelEnabled(tx, org, { funnelId: id, enabled: 'false' }));
  });

  it('sem WhatsApp configurado no servidor: registra a falha em vez de fingir envio', async () => {
    const id = await asUser(db, owner.id, (tx) => saveFunnel(tx, org, { name: 'Sem token', trigger: 'manual', keywords: [], campaignIds: [], adIds: [],
      flow: { start: 'a', nodes: [{ id: 'a', type: 'text', text: 'Oi', next: null }] } }));
    await asUser(db, owner.id, (tx) => setFunnelEnabled(tx, org, { funnelId: id, enabled: 'true' }));
    const wa = '5591988880007';
    await inbound(wa, 'Oi'); await drain();
    const conv = await convOf(wa);
    await asUser(db, owner.id, (tx) => claimConversation(tx, org, conv));
    await asUser(db, owner.id, (tx) => startFunnelManual(tx, org, { funnelId: id, conversationId: conv }));
    const r = await runFunnels({ ...deps(), whatsapp: null });
    expect(r.failed).toBe(1);
    expect(await runOf(wa)).toMatchObject({ status: 'failed', detail: expect.stringMatching(/WhatsApp não conectado/) });
  });
});

describe('matchOption', () => {
  const q = { id: 'b', type: 'question' as const, text: 'Qual?', options: [{ id: 'o1', label: 'Emagrecer', next: null }, { id: 'o2', label: 'Ganhar massa', next: null }],
    listButton: 'Ver', otherNext: null, timeout: null, timeoutNext: null, typing: 0, x: 0, y: 0 };
  it('botão, texto igual, número, palavra na frase e acento', () => {
    expect(matchOption(q, 'b.o2', null)!.id).toBe('o2');
    expect(matchOption(q, null, ' emagrecer! ')!.id).toBe('o1');
    expect(matchOption(q, null, '1')!.id).toBe('o1');
    expect(matchOption(q, null, 'quero ganhar massa logo')!.id).toBe('o2');
    expect(matchOption(q, null, 'ÉMAGRECER')!.id).toBe('o1');
    expect(matchOption(q, null, 'talvez')).toBeNull();
    expect(matchOption(q, null, '9')).toBeNull();
  });
});

describe('matchRoute', () => {
  const r = { id: 'r', type: 'reply' as const, routes: [{ id: 'k1', keywords: ['preço', 'quanto custa'], next: null }, { id: 'k2', keywords: ['entrega'], next: null }],
    next: null, timeout: null, timeoutNext: null, x: 0, y: 0 };
  it('palavra inteira, frase, acento e maiúscula; o primeiro caminho vale', () => {
    expect(matchRoute(r, 'Qual o PRECO?')!.id).toBe('k1');
    expect(matchRoute(r, 'e quanto custa a entrega')!.id).toBe('k1');
    expect(matchRoute(r, 'como é a entrega?')!.id).toBe('k2');
    expect(matchRoute(r, 'entregador')).toBeNull();
    expect(matchRoute(r, '')).toBeNull();
  });
});
