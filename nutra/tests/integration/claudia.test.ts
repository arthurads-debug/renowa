import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import type { Db } from '@nutra/database';
import {
  addMember, claudiaArchive, claudiaSave, claudiaThread, createCustomer, createOrder, createOrganization, getOrder, saveProduct,
  CLAUDIA_AREAS, claudiaRead, goalProgress, stockCount, stockOverview, transitionOrder,
} from '@nutra/domain';
import { businessDate } from '@nutra/shared';
import { claudiaTurn, type ClaudiaDeps, type ClaudiaState } from '../../apps/web/lib/claudia-core';

const asThread = (s: ClaudiaState) => ({ ...s, id: s.id ?? '' });
import { asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;

let seq = 0;
const msg = (content: unknown[], stop: string = 'tool_use') => ({
  id: `msg_${++seq}`, type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content, stop_reason: stop, stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
}) as unknown as Anthropic.Message;
const use = (name: string, input: unknown) => ({ type: 'tool_use', id: `toolu_${++seq}`, name, input });
const say = (text: string) => ({ type: 'text', text });

/** IA de mentira: devolve as respostas na ordem e guarda o que recebeu. */
function fakeAi(script: ((p: Anthropic.MessageCreateParamsNonStreaming) => Anthropic.Message)[]) {
  const calls: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const create = async (p: Anthropic.MessageCreateParamsNonStreaming) => {
    calls.push(structuredClone(p));
    const next = script.shift();
    if (!next) throw new Error('roteiro acabou');
    return next(p);
  };
  return { create, calls };
}
const lastResults = (p: Anthropic.MessageCreateParamsNonStreaming) =>
  ((p.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[]).filter((b) => b.type === 'tool_result'));

d('Cláudia, assistente (Postgres real, IA simulada)', () => {
  let db: Db; let owner: { id: string }; let seller: { id: string; email: string }; let logi: { id: string; email: string };
  let org: string; let product: string; let maria: string; let fernando: string;

  const deps = (userId: string, create: ClaudiaDeps['create'], canAct = userId === owner.id): ClaudiaDeps => ({
    create, run: (fn) => asUser(db, userId, fn), org, model: 'claude-haiku-5-5',
    who: { name: 'Teste', role: 'Dono', orgName: 'Loja' }, now: new Date('2026-12-07T15:00:00Z'), canAct,
  });
  const sell = async (customerId: string, quantity: number) => {
    const id = await asUser(db, owner.id, (tx) => createOrder(tx, org, { customerId, items: [{ productId: product, quantity }], discountCents: '0', shippingCents: '0' }));
    await asUser(db, owner.id, (tx) => transitionOrder(tx, org, { orderId: id, axis: 'commercial', to: 'confirmed' }));
    return id;
  };
  const stock = async () => (await asUser(db, owner.id, (tx) => stockOverview(tx, org))).find((r) => r.productId === product)!.quantity;

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'cl-dono'); seller = await createUser(db, 'cl-vend'); logi = await createUser(db, 'cl-logi');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Loja Cláudia', slug: uniqueSlug('cl') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: logi.email, role: 'logistics' }));
    product = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'CL-COL', name: 'Colágeno', priceCents: '99,00', costCents: '30,00', active: 'on' }));
    await asUser(db, owner.id, (tx) => stockCount(tx, org, { productId: product, quantity: '50' }));
    maria = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Maria Sumida', tags: '' }));
    fernando = await asUser(db, owner.id, (tx) => createCustomer(tx, org, { name: 'Fernando Devolveu', tags: '' }));
  });
  afterAll(() => db.end());

  it('"a cliente sumiu": procura o pedido, propõe Frustrado e só altera depois de confirmar', async () => {
    const order = await sell(maria, 1);
    let found = '';
    const ai = fakeAi([
      () => msg([use('buscar_pedidos', { cliente: 'Maria' })]),
      (p) => { found = String(lastResults(p)[0]!.content); return msg([say('Vou marcar como frustrado.'), use('mudar_situacao_pedido', { pedido_id: order, eixo: 'financeiro', nova_situacao: 'frustrated', motivo: 'cliente sumiu' })]); },
      (p) => { expect(lastResults(p)[0]!.is_error).toBeFalsy(); return msg([say('Pronto, pedido frustrado.')], 'end_turn'); },
    ]);
    const s1 = await claudiaTurn(deps(owner.id, ai.create), null, { text: 'A Maria sumiu, pedido frustrado' });
    expect(found).toContain('Maria Sumida');
    expect(s1.pending).toHaveLength(1);
    expect(s1.pending![0]!.text).toMatch(/financeiro de "A receber" para "Frustrado"/);
    expect((await asUser(db, owner.id, (tx) => getOrder(tx, org, order))).order.financial).toBe('to_receive');   // ainda nada mudou
    // a IA recebeu as ferramentas, o sistema e o histórico
    expect(ai.calls[0]!.tools!.map((t) => (t as Anthropic.Tool).name)).toContain('registrar_devolucao');
    expect(String(ai.calls[0]!.system)).toContain('Cláudia');

    const id = await asUser(db, owner.id, (tx) => claudiaSave(tx, org, s1));
    const saved = await asUser(db, owner.id, (tx) => claudiaThread(tx, org));
    expect(saved!.id).toBe(id); expect(saved!.pending).toHaveLength(1);

    const s2 = await claudiaTurn(deps(owner.id, ai.create), saved, { confirm: true });
    const o = await asUser(db, owner.id, (tx) => getOrder(tx, org, order));
    expect(o.order.financial).toBe('frustrated');
    expect(o.history[0]!.note).toBe('cliente sumiu (via Cláudia)');
    expect(s2.pending).toBeNull();
    expect(s2.timeline.map((t) => t.role)).toEqual(['user', 'claudia', 'action', 'claudia']);
    expect(s2.timeline[2]!.ok).toBe(true);
    // histórico só cresce: a resposta da IA volta igual na próxima chamada
    expect(ai.calls[2]!.messages.slice(0, ai.calls[1]!.messages.length)).toEqual(ai.calls[1]!.messages);
  });

  it('"o cliente devolveu": devolução recebida volta ao estoque; quem não é proprietário só consulta', async () => {
    const order = await sell(fernando, 3);
    await asUser(db, logi.id, (tx) => transitionOrder(tx, org, { orderId: order, axis: 'logistics', to: 'posted' }));
    const before = await stock();
    const plan = () => msg([use('registrar_devolucao', { pedido_id: order, motivo: 'customer_request', destino: 'restocked', mercadoria_ja_voltou: true })]);

    // logística (não é proprietária): a IA nem recebe as ferramentas de alteração; se pedir mesmo assim, é barrada antes do cartão
    const ai1 = fakeAi([plan, (p) => { expect(String(lastResults(p)[0]!.content)).toMatch(/Só o proprietário ou um administrador/); return msg([say('Só o proprietário pode pedir isso.')], 'end_turn'); }]);
    const s1 = await claudiaTurn(deps(logi.id, ai1.create), null, { text: 'O Fernando devolveu' });
    expect(ai1.calls[0]!.tools!.map((t) => (t as Anthropic.Tool).name)).not.toContain('registrar_devolucao');
    expect(ai1.calls[0]!.tools!.map((t) => (t as Anthropic.Tool).name)).toContain('consultar_area');
    expect(String(ai1.calls[0]!.system)).toMatch(/NÃO pode pedir alterações/);
    expect(s1.pending).toBeNull();
    // proposta guardada de antes (ex.: cargo rebaixado) também não executa
    const forged = { ...asThread(s1), pending: [{ toolUseId: 'toolu_x', name: 'registrar_devolucao', input: plan().content[0] && (plan().content[0] as { input: unknown }).input, text: 'devolução' }] };
    const ai1b = fakeAi([() => msg([say('ok')], 'end_turn')]);
    const s1b = await claudiaTurn(deps(logi.id, ai1b.create), forged, { confirm: true });
    expect(s1b.timeline.find((t) => t.role === 'action' && t.text.includes('só proprietário'))!.ok).toBe(false);
    expect(await stock()).toBe(before);

    // proprietário: devolução aberta, recebida e encerrada com volta ao estoque
    const ai2 = fakeAi([plan, () => msg([say('Feito.')], 'end_turn')]);
    const s2 = await claudiaTurn(deps(owner.id, ai2.create), null, { text: 'O Fernando devolveu' });
    expect(s2.pending![0]!.text).toMatch(/soma ao estoque: 3× Colágeno/);
    await claudiaTurn(deps(owner.id, ai2.create), asThread(s2), { confirm: true });
    expect(await stock()).toBe(before + 3);
    expect((await asUser(db, owner.id, (tx) => getOrder(tx, org, order))).order.logistics).toBe('returned');
  });

  it('metas do dia: consulta e, sem meta, cria R$ 1.000 em pedidos agendados depois de confirmar; não duplica', async () => {
    const today = businessDate();
    let seen = '';
    const create = () => msg([use('criar_meta', { nome: 'Meta do dia', indicador: 'orders_confirmed_cents', alvo: 1000, inicio: today, fim: today })]);
    const ai = fakeAi([
      () => msg([use('ver_metas', { periodo: 'hoje' })]),
      (p) => { seen = String(lastResults(p)[0]!.content); return create(); },
      () => msg([say('Meta criada.')], 'end_turn'),
      create,
      (p) => { expect(String(lastResults(p)[0]!.content)).toMatch(/Já existe a meta "Meta do dia"/); return msg([say('Já existe.')], 'end_turn'); },
    ]);
    const s1 = await claudiaTurn(deps(owner.id, ai.create), null, { text: 'Quais as metas de hoje? Se não tiver, crie uma de R$ 1.000 em pedidos agendados' });
    expect(JSON.parse(seen).metas).toEqual([]);
    expect(s1.pending![0]!.text).toMatch(/Criar meta "Meta do dia": Valor em pedidos confirmados \(agendados\) de R\$\s?1\.000,00 · equipe toda · dia/);
    await claudiaTurn(deps(owner.id, ai.create), asThread(s1), { confirm: true });
    const goals = await asUser(db, owner.id, (tx) => goalProgress(tx, org));
    expect(goals.find((g) => g.name === 'Meta do dia')).toMatchObject({ metric: 'orders_confirmed_cents', target: 100000, userId: null });
    const again = await claudiaTurn(deps(owner.id, ai.create), null, { text: 'cria de novo' });
    expect(again.pending).toBeNull();
    expect((await asUser(db, owner.id, (tx) => goalProgress(tx, org))).filter((g) => g.name === 'Meta do dia')).toHaveLength(1);
  });

  it('consulta qualquer aba com as permissões da pessoa', async () => {
    const results: string[] = [];
    const ai = fakeAi([
      () => msg([use('consultar_area', { area: 'visao_geral' }), use('consultar_area', { area: 'auditoria' }), use('consultar_area', { area: 'inexistente' })]),
      (p) => { results.push(...lastResults(p).map((r) => `${r.is_error ? 'ERRO ' : ''}${String(r.content)}`)); return msg([say('Pronto.')], 'end_turn'); },
    ]);
    await claudiaTurn(deps(seller.id, ai.create), null, { text: 'como estão as coisas?' });
    expect(results[0]).toMatch(/"aba":"Visão geral"/);
    expect(results[1]).toMatch(/^ERRO /);          // vendedora não vê auditoria
    expect(results[2]).toMatch(/^ERRO Área desconhecida/);
  });

  it('proprietário consegue abrir todas as abas sem erro', async () => {
    for (const area of Object.keys(CLAUDIA_AREAS)) {
      const out = await asUser(db, owner.id, (tx) => claudiaRead(tx, org, 'consultar_area', { area }));
      expect(JSON.parse(out.endsWith(')') ? '{}' : out)).toBeTypeOf('object');
    }
  });

  it('pedido impossível volta para a IA corrigir; cancelar não altera nada; outra mensagem descarta a proposta', async () => {
    const order = await sell(maria, 1);
    const ai = fakeAi([
      () => msg([use('mudar_situacao_pedido', { pedido_id: order, eixo: 'logistica', nova_situacao: 'delivered' })]),   // aguardando envio → entregue não existe
      (p) => { expect(String(lastResults(p)[0]!.content)).toMatch(/não pode ir para "delivered"/); return msg([use('mudar_situacao_pedido', { pedido_id: order, eixo: 'comercial', nova_situacao: 'canceled' })]); },
      (p) => { expect(String(lastResults(p)[0]!.content)).toMatch(/cancelou/); return msg([say('Ok, não mexi.')], 'end_turn'); },
      () => msg([use('mudar_situacao_pedido', { pedido_id: order, eixo: 'comercial', nova_situacao: 'canceled' })]),
      (p) => {
        const c = p.messages.at(-1)!.content as Anthropic.ContentBlockParam[];
        expect(c[0]).toMatchObject({ type: 'tool_result', is_error: true }); expect(c.at(-1)).toMatchObject({ type: 'text', text: 'deixa pra lá' });
        return msg([say('Tudo bem.')], 'end_turn');
      },
    ]);
    const s1 = await claudiaTurn(deps(owner.id, ai.create), null, { text: 'marca como entregue' });
    expect(s1.pending![0]!.text).toMatch(/Cancelado/);
    const s2 = await claudiaTurn(deps(owner.id, ai.create), asThread(s1), { confirm: false });
    expect(s2.pending).toBeNull();
    const s3 = await claudiaTurn(deps(owner.id, ai.create), asThread(s2), { text: 'cancela o pedido' });
    expect(s3.pending).toHaveLength(1);
    await claudiaTurn(deps(owner.id, ai.create), asThread(s3), { text: 'deixa pra lá' });
    expect((await asUser(db, owner.id, (tx) => getOrder(tx, org, order))).order.commercial).toBe('confirmed');
  });

  it('falha da IA não perde o que já foi feito; conversa é só da própria pessoa', async () => {
    const ai = fakeAi([() => { throw new Error('fora do ar'); }]);
    const s = await claudiaTurn({ ...deps(owner.id, ai.create), apiError: () => 'IA fora do ar' }, null, { text: 'oi' });
    expect(s.timeline.at(-1)).toMatchObject({ role: 'claudia', text: 'IA fora do ar', ok: false });

    await asUser(db, owner.id, (tx) => claudiaArchive(tx, org));
    await asUser(db, owner.id, (tx) => claudiaSave(tx, org, { ...s, id: null }));
    expect(await asUser(db, owner.id, (tx) => claudiaThread(tx, org))).not.toBeNull();
    expect(await asUser(db, seller.id, (tx) => claudiaThread(tx, org))).toBeNull();
    const n = (await asUser(db, seller.id, (tx) => tx.query('select count(*)::int c from public.assistant_threads'))).rows[0]!.c;
    expect(n).toBe(0);
    const outsider = await createUser(db, 'cl-fora');
    await expect(asUser(db, outsider.id, (tx) => claudiaSave(tx, org, { ...s, id: null }))).rejects.toThrow();
  });
});
