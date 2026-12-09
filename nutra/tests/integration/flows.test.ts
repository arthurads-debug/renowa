import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db, Tx } from '@nutra/database';
import {
  addMember, connectWhatsapp, controlFlowSession, createFlow, createOrganization, flowDashboard, getFlow, getFlowSession, ingestInbound, listFlows, listFlowSessions,
  listFlowVersions, publishFlow, recordReplyId, restoreFlowVersion, saveAiAgent, saveFlowDraft, sendBegin, setFlowStatus,
} from '@nutra/domain';
import { drainOnce } from '@nutra/events/outbox';
import { flows } from '@nutra/automation-engine';
import { defaultConfig, defaultFlowSettings, type FlowGraph } from '@nutra/validation';
import { allowOrgCreation, asService, asUser, createUser, hasDb, testDb, uniqueSlug } from '../support/db';

const d = hasDb() ? describe : describe.skip;
let seq = 0;
const num = () => String(200000000000 + Math.floor(Math.random() * 1e9) + ++seq);
const CFG = { token: 'test-token-xyz', version: 'v27.0', appId: null, appSecret: null };

const graph = (nodes: [string, string, Record<string, unknown>?][], edges: [string, string, string][]): FlowGraph => ({
  nodes: nodes.map(([id, type, config], i) => ({ id, type: type as never, position: { x: 0, y: i * 120 }, label: '', config: { ...defaultConfig(type as never), ...(config ?? {}) } })),
  edges: edges.map(([source, sourceHandle, target]) => ({ id: `${source}-${sourceHandle}-${target}`, source, sourceHandle, target })),
});
const kw = (w: string) => ({ match: 'keywords', keywords: [w] });
const MENU = (text = 'Olá {{contact.first_name}}! Escolha:') => graph(
  [['t', 'trigger.message_received', kw('menu')], ['m', 'msg.menu', { text, options: [{ id: 'c', label: 'Comprar' }, { id: 'h', label: 'Falar com alguém' }] }],
    ['ok', 'msg.text', { text: 'Ótimo, {{contact.first_name}}!' }], ['fim', 'end.finish'], ['tr', 'svc.transfer', { target: 'auto', note: 'Pediu atendente' }]],
  [['t', 'next', 'm'], ['m', 'opt:c', 'ok'], ['ok', 'next', 'fim'], ['m', 'opt:h', 'tr']]);

d('Fluxos de automação (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let seller: { id: string; email: string }; let org: string; let phoneId: string;
  const sent: { to: string; body: Record<string, unknown> }[] = [];
  const fakeFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};
    if (body.typing_indicator) return new Response(JSON.stringify({ success: true }), { status: 200 });
    sent.push({ to: String(body.to ?? ''), body });
    void url;
    return new Response(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: `wamid.OUT${++seq}` }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const deps = (over: Partial<flows.FlowDeps> = {}): flows.FlowDeps => ({
    run: (fn) => asService(db, fn), runAs: (uid, fn) => asUser(db, uid, fn), whatsapp: async () => CFG, ai: null, fetch: fakeFetch, sleep: async () => undefined, ...over,
  });
  const drain = async () => { for (let i = 0; i < 6; i++) { const r = await drainOnce(db, [flows.flowConsumer()], 200); if (!r.published && !r.failed) break; } };
  const inbound = async (wa: string, body: string, replyId?: string) => {
    const ext = `wamid.IN${num()}`;
    await asService(db, async (tx) => {
      await ingestInbound(tx, org, { waId: wa, name: 'Maria Souza', externalId: ext, kind: replyId ? 'interactive' : 'text', body, at: null });
      if (replyId) await recordReplyId(tx, org, ext, replyId);
    });
    await drain();
  };
  const sessionOf = async (wa: string) => (await asService(db, (tx) => tx.query(`select s.* from public.flow_sessions s join public.conversations c on c.id = s.conversation_id
     where c.organization_id = $1 and c.contact_wa_id = $2 order by s.started_at desc limit 1`, [org, wa]))).rows[0];
  const sentTo = (wa: string) => sent.filter((s) => s.to === wa);
  const textOf = (b: Record<string, unknown>) => JSON.stringify(b);

  const publish = async (name: string, g: FlowGraph, settings: Record<string, unknown> = {}) => {
    const id = await asUser(db, owner.id, (tx) => createFlow(tx, org, { name }));
    const f = (await asUser(db, owner.id, (tx) => getFlow(tx, org, id)))!;
    const saved = await asUser(db, owner.id, (tx) => saveFlowDraft(tx, org, { flowId: id, rev: f.rev, graph: g, settings: { ...defaultFlowSettings(), ...settings } }));
    const r = await asUser(db, owner.id, (tx) => publishFlow(tx, org, { flowId: id, rev: saved.rev }));
    if (!r.ok) throw new Error(`publicação recusada: ${r.validation.issues.filter((i) => i.level === 'error').map((i) => i.message).join('; ')}`);
    return { id, versionId: r.versionId, rev: saved.rev };
  };

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'fl-dono'); seller = await createUser(db, 'fl-vend');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Fluxos', slug: uniqueSlug('fl') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    phoneId = num();
    await asUser(db, owner.id, (tx) => connectWhatsapp(tx, org, { phoneNumberId: phoneId, wabaId: '123456789', display: '+55 91 0000-0000' }));
  });
  afterAll(() => db.end());

  it('publicação: valida antes, cria versão imutável e respeita permissões', async () => {
    const id = await asUser(db, owner.id, (tx) => createFlow(tx, org, { name: 'Vazio' }));
    const f = (await asUser(db, owner.id, (tx) => getFlow(tx, org, id)))!;
    const bad = await asUser(db, owner.id, (tx) => publishFlow(tx, org, { flowId: id, rev: f.rev }));
    expect(bad.ok).toBe(false);
    // vendedor não publica nem edita
    await expect(asUser(db, seller.id, (tx) => publishFlow(tx, org, { flowId: id, rev: f.rev }))).rejects.toThrow();
    await expect(asUser(db, seller.id, (tx) => saveFlowDraft(tx, org, { flowId: id, rev: f.rev, graph: MENU(), settings: defaultFlowSettings() }))).rejects.toThrow();
    // duas abas: a segunda gravação com rev antigo é recusada
    await asUser(db, owner.id, (tx) => saveFlowDraft(tx, org, { flowId: id, rev: f.rev, graph: MENU(), settings: defaultFlowSettings() }));
    await expect(asUser(db, owner.id, (tx) => saveFlowDraft(tx, org, { flowId: id, rev: f.rev, graph: MENU(), settings: defaultFlowSettings() }))).rejects.toThrow(/outra aba/);
    // versão publicada não pode ser alterada
    const p = await publish('Imutável', graph([['t', 'trigger.manual'], ['f', 'end.finish']], [['t', 'next', 'f']]));
    await expect(asService(db, (tx) => tx.query(`update public.flow_versions set note = 'x' where id = $1`, [p.versionId]))).rejects.toThrow(/não pode ser alterada/);
  });

  it('mensagem recebida inicia o fluxo, menu por número segue a porta certa e fluxo termina', async () => {
    await publish('Menu', MENU());
    const wa = num();
    await inbound(wa, 'quero ver o menu');
    let s = await sessionOf(wa);
    expect(s.status).toBe('active');
    await flows.runFlows(deps());
    s = await sessionOf(wa);
    expect(s.status).toBe('waiting_reply');
    expect(textOf(sentTo(wa)[0]!.body)).toMatch(/Olá Maria! Escolha:.*1.*Comprar/s);
    await inbound(wa, '1');
    await flows.runFlows(deps());
    s = await sessionOf(wa);
    expect(s.status).toBe('completed');
    expect(textOf(sentTo(wa).at(-1)!.body)).toMatch(/Ótimo, Maria!/);
    const detail = await asUser(db, owner.id, (tx) => getFlowSession(tx, org, s.id));
    expect(detail!.steps.map((x) => x.nodeId)).toEqual(expect.arrayContaining(['t', 'm', 'ok', 'fim']));
  });

  it('a mesma mensagem não gera duas execuções e duas rodadas ao mesmo tempo não enviam duas vezes', async () => {
    const wa = num();
    await inbound(wa, 'menu');
    await drain(); await drain();
    const n = (await asService(db, (tx) => tx.query(`select count(*)::int as n from public.flow_sessions s join public.conversations c on c.id = s.conversation_id
      where c.organization_id = $1 and c.contact_wa_id = $2`, [org, wa]))).rows[0]!.n;
    expect(n).toBe(1);
    await Promise.all([flows.runFlows(deps()), flows.runFlows(deps()), flows.runFlows(deps())]);
    expect(sentTo(wa)).toHaveLength(1);
  });

  it('pedir atendente transfere: o robô para e a conversa vai para alguém da equipe', async () => {
    const wa = num();
    await inbound(wa, 'menu');
    await flows.runFlows(deps());
    await inbound(wa, 'Falar com alguém');
    await flows.runFlows(deps());
    const s = await sessionOf(wa);
    expect(s.status).toBe('transferred');
    // distribuição manual (padrão): fica na fila da equipe, sem responsável, com aviso interno na conversa
    const conv = (await asService(db, (tx) => tx.query(`select assignee_user_id, (select body from public.conversation_messages m where m.conversation_id = c.id and m.direction = 'internal'
      order by m.id desc limit 1) as note from public.conversations c where c.id = $1`, [s.conversation_id]))).rows[0]!;
    expect(conv.assignee_user_id).toBeNull();
    expect(conv.note).toMatch(/fila da equipe.*Pediu atendente/);
    // com distribuição automática e o vendedor ativo, a próxima vai para ele
    await asService(db, async (tx) => {
      await tx.query(`insert into public.conversation_settings (organization_id, assignment_mode) values ($1, 'round_robin')
        on conflict (organization_id) do update set assignment_mode = 'round_robin'`, [org]);
      await tx.query(`insert into public.conversation_agents (organization_id, user_id, active) values ($1, $2, true) on conflict (organization_id, user_id) do update set active = true`, [org, seller.id]);
    });
    const wa2 = num();
    await inbound(wa2, 'menu');
    await flows.runFlows(deps());
    await inbound(wa2, '2');
    await flows.runFlows(deps());
    const s2 = await sessionOf(wa2);
    expect(s2.status).toBe('transferred');
    const conv2 = (await asService(db, (tx) => tx.query('select assignee_user_id from public.conversations where id = $1', [s2.conversation_id]))).rows[0]!;
    expect(conv2.assignee_user_id).toBe(seller.id);
  });

  it('quando uma pessoa responde, o robô para (assumir a conversa)', async () => {
    const wa = num();
    await inbound(wa, 'menu');
    await flows.runFlows(deps());
    const s0 = await sessionOf(wa);
    expect(s0.status).toBe('waiting_reply');
    await asUser(db, owner.id, (tx) => sendBegin(tx, org, { conversationId: s0.conversation_id, body: 'Oi, aqui é a Ana!' }));
    const s = await sessionOf(wa);
    expect(s.status).toBe('transferred');
    expect(s.detail).toMatch(/robô parou/);
  });

  it('nova versão vale para execuções novas; as em andamento ficam na versão em que começaram; restaurar vira nova versão', async () => {
    const p = await publish('Versionado', graph([['t', 'trigger.message_received', kw('versao')], ['m', 'msg.menu', { text: 'Versão UM', options: [{ id: 'a', label: 'A' }] }], ['f', 'end.finish']],
      [['t', 'next', 'm'], ['m', 'opt:a', 'f']]));
    const wa1 = num();
    await inbound(wa1, 'versao');
    await flows.runFlows(deps());
    const f = (await asUser(db, owner.id, (tx) => getFlow(tx, org, p.id)))!;
    const g2 = graph([['t', 'trigger.message_received', kw('versao')], ['m', 'msg.menu', { text: 'Versão DOIS', options: [{ id: 'a', label: 'A' }] }], ['f', 'end.finish']],
      [['t', 'next', 'm'], ['m', 'opt:a', 'f']]);
    const saved = await asUser(db, owner.id, (tx) => saveFlowDraft(tx, org, { flowId: p.id, rev: f.rev, graph: g2, settings: defaultFlowSettings() }));
    const v2 = await asUser(db, owner.id, (tx) => publishFlow(tx, org, { flowId: p.id, rev: saved.rev }));
    expect(v2.ok).toBe(true);
    const wa2 = num();
    await inbound(wa2, 'versao');
    await flows.runFlows(deps());
    expect(textOf(sentTo(wa1)[0]!.body)).toMatch(/Versão UM/);
    expect(textOf(sentTo(wa2)[0]!.body)).toMatch(/Versão DOIS/);
    expect((await sessionOf(wa1)).version_id).toBe(p.versionId);
    const versions = await asUser(db, owner.id, (tx) => listFlowVersions(tx, org, p.id));
    expect(versions.map((v) => v.version)).toEqual([2, 1]);
    const r = await asUser(db, owner.id, (tx) => restoreFlowVersion(tx, org, { flowId: p.id, versionId: p.versionId }));
    expect(r.ok).toBe(true);
    const after = await asUser(db, owner.id, (tx) => listFlowVersions(tx, org, p.id));
    expect(after[0]).toMatchObject({ version: 3, restoredFrom: 1, current: true });
    expect(JSON.stringify((await asUser(db, owner.id, (tx) => getFlow(tx, org, p.id)))!.draft)).toMatch(/Versão UM/);
  });

  it('pausar e retomar uma execução mantém a espera; pausar o fluxo segura tudo', async () => {
    const wa = num();
    await inbound(wa, 'menu');
    await flows.runFlows(deps());
    const s = await sessionOf(wa);
    await expect(asUser(db, seller.id, (tx) => controlFlowSession(tx, org, s.id, 'pause'))).rejects.toThrow();
    await asUser(db, owner.id, (tx) => controlFlowSession(tx, org, s.id, 'pause'));
    expect((await sessionOf(wa)).status).toBe('paused');
    await inbound(wa, '1');
    await flows.runFlows(deps());
    expect((await sessionOf(wa)).status).toBe('paused');
    await asUser(db, owner.id, (tx) => controlFlowSession(tx, org, s.id, 'resume'));
    expect((await sessionOf(wa)).status).toBe('waiting_reply');
  });

  it('HTTP para rede interna é bloqueado e segue pela saída de erro', async () => {
    await publish('API', graph([['t', 'trigger.message_received', kw('api')], ['h', 'ext.http', { url: 'https://127.0.0.1/admin', method: 'GET' }],
      ['ok', 'msg.text', { text: 'deu certo' }], ['err', 'msg.text', { text: 'não consegui consultar agora' }]],
      [['t', 'next', 'h'], ['h', 'success', 'ok'], ['h', 'error', 'err']]));
    const wa = num();
    await inbound(wa, 'api');
    await flows.runFlows(deps());
    expect(textOf(sentTo(wa)[0]!.body)).toMatch(/não consegui consultar/);
    const s = await sessionOf(wa);
    const det = await asUser(db, owner.id, (tx) => getFlowSession(tx, org, s.id));
    expect(det!.steps.find((x) => x.nodeId === 'h')?.error).toMatch(/rede interna/);
  });

  it('IA sem credencial: o agente não inventa resposta e transfere para a equipe', async () => {
    const agentId = await asUser(db, owner.id, (tx) => saveAiAgent(tx, org, { name: 'Atendente IA', instructions: 'Responda dúvidas sobre pedidos com educação.' }));
    await publish('IA', graph([['t', 'trigger.message_received', kw('robo')], ['a', 'ai.agent', { agentId }], ['f', 'end.finish']],
      [['t', 'next', 'a'], ['a', 'resolved', 'f']]), { failure: { transfer: true } });
    const wa = num();
    await inbound(wa, 'robo, onde está meu pedido?');
    await flows.runFlows(deps());
    const s = await sessionOf(wa);
    expect(s.status).toBe('transferred');
    expect(`${s.detail} ${s.error}`).toMatch(/aguardando credenciais/i);
  });

  it('organização isolada: outra empresa não vê fluxos nem execuções', async () => {
    const other = await createUser(db, 'fl-outra');
    await allowOrgCreation(db, other.id);
    const org2 = await asUser(db, other.id, (tx) => createOrganization(tx, { name: 'Outra', slug: uniqueSlug('fl2') }));
    await expect(asUser(db, other.id, (tx) => listFlows(tx, org))).rejects.toThrow();
    expect(await asUser(db, other.id, (tx) => listFlows(tx, org2))).toEqual([]);
    const leak = await asUser(db, other.id, (tx: Tx) => tx.query('select count(*)::int as n from public.flow_sessions where organization_id = $1', [org]));
    expect(leak.rows[0]!.n).toBe(0);
  });

  it('painel e histórico com filtros', async () => {
    const dash = await asUser(db, owner.id, (tx) => flowDashboard(tx, org, { from: new Date(Date.now() - 3_600_000), to: new Date(Date.now() + 60_000) }));
    expect(dash.total).toBeGreaterThanOrEqual(5);
    expect(dash.completed).toBeGreaterThanOrEqual(1);
    expect(dash.transferred).toBeGreaterThanOrEqual(2);
    expect(dash.byFlow.length).toBeGreaterThanOrEqual(3);
    const list = await asUser(db, owner.id, (tx) => listFlowSessions(tx, org, { status: 'transferred' }));
    expect(list.every((x) => x.status === 'transferred')).toBe(true);
    const fl = await asUser(db, owner.id, (tx) => listFlows(tx, org, { q: 'Menu' }));
    expect(fl[0]!.stats.started30d).toBeGreaterThanOrEqual(3);
    // arquivar tira da lista padrão e encerra o que estava em andamento
    const wa = num();
    await inbound(wa, 'quero ver o menu');
    await flows.runFlows(deps());
    const live = await sessionOf(wa);
    expect(live.status).toBe('waiting_reply');
    await asUser(db, owner.id, (tx) => setFlowStatus(tx, org, live.flow_id, 'archived'));
    const after = await sessionOf(wa);
    expect(after.status).toBe('cancelled');
    expect(after.detail).toBe('Fluxo arquivado');
    expect((await asUser(db, owner.id, (tx) => listFlows(tx, org))).some((f) => f.id === live.flow_id)).toBe(false);
    expect((await asUser(db, owner.id, (tx) => listFlows(tx, org, { status: 'archived' }))).some((f) => f.id === live.flow_id)).toBe(true);
  });
});
