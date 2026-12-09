import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import {
  addMember, addStage, claudiaDescribe, claudiaRead, claudiaWrite, createOrganization, createPipeline, getCustomer, goalProgress, importantUnread,
  listTasks, ninaBriefFacts, dashboardSummary, ninaInsightFeed, ninaInsights, ninaMarkSeen, saveProduct, sellerTargetsOverview, CLAUDIA_TOOLS,
} from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;

d('Nina: ações novas e avisos (Postgres real)', () => {
  let db: Db; let owner: { id: string }; let seller: { id: string; email: string };
  let org: string; let product: string;
  const act = async (name: string, input: unknown, user = owner.id) => {
    const text = await asUser(db, user, (tx) => claudiaDescribe(tx, org, name, input));
    const done = await asUser(db, user, (tx) => claudiaWrite(tx, org, name, input));
    return { text, done };
  };
  const read = (name: string, input: unknown = {}, user = owner.id) => asUser(db, user, async (tx) => JSON.parse(await claudiaRead(tx, org, name, input)));

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'nina-dono'); seller = await createUser(db, 'nina-vend');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Loja Nina Ações', slug: uniqueSlug('nina') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    product = await asUser(db, owner.id, (tx) => saveProduct(tx, org, null, { sku: 'NA-1', name: 'Urovix', priceCents: '150,00', costCents: '40,00', active: 'on' }));
  });
  afterAll(() => db.end());

  it('todas as ferramentas têm nome único e as novas estão na lista', () => {
    const names = CLAUDIA_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining(['lancar_despesa', 'criar_tarefa', 'criar_pedido', 'metas_equipe', 'metas_vendedor', 'conceder_premiacao', 'ver_funil']));
  });

  it('financeiro: lança despesa paga e em aberto, paga e cancela', async () => {
    const paid = await act('lancar_despesa', { descricao: 'Frete Correios', categoria: 'shipping', valor: 89.9, ja_paga: true, forma: 'pix' });
    expect(paid.text).toContain('R$ 89,90');
    expect(paid.text).toContain('já paga');
    await act('lancar_despesa', { descricao: 'Anúncios Meta', categoria: 'marketing', valor: 500, vencimento: '2099-01-10' });
    await act('lancar_despesa', { descricao: 'Lançada errado', categoria: 'other', valor: 10, vencimento: '2099-01-10' });
    const rows = (await asService(db, (tx) => tx.query('select id, description, status, amount_cents from public.payables where organization_id = $1 order by created_at', [org]))).rows;
    expect(rows.map((r) => [r.description, r.status])).toEqual([['Frete Correios', 'paid'], ['Anúncios Meta', 'open'], ['Lançada errado', 'open']]);
    await act('pagar_despesa', { despesa_id: rows[1].id, forma: 'boleto' });
    await act('cancelar_despesa', { despesa_id: rows[2].id });
    const after = (await asService(db, (tx) => tx.query('select status from public.payables where organization_id = $1 order by created_at', [org]))).rows.map((r) => r.status);
    expect(after).toEqual(['paid', 'paid', 'canceled']);
    await expect(asUser(db, owner.id, (tx) => claudiaDescribe(tx, org, 'pagar_despesa', { despesa_id: rows[1].id }))).rejects.toThrow(/não está em aberto/);
  });

  it('tarefas: cria para a vendedora, lista e conclui', async () => {
    const r = await act('criar_tarefa', { titulo: 'Ligar para a Maria', prazo: '2099-01-02T10:30', prioridade: 'high', responsavel_id: seller.id });
    expect(r.text).toMatch(/Ligar para a Maria.*02\/01\/2099 às 10:30.*prioridade alta/);
    const tasks = await read('ver_tarefas', { escopo: 'todas' });
    expect(tasks).toHaveLength(1);
    await act('concluir_tarefa', { tarefa_id: tasks[0].tarefa_id });
    expect((await asUser(db, owner.id, (tx) => listTasks(tx, org, { scope: 'all' })))[0]!.status).toBe('done');
  });

  it('clientes e pedidos: cadastra, anota e cria pedido confirmado', async () => {
    const r = await act('cadastrar_cliente', { nome: 'Maria Souza', telefone: '(91) 98888-7777' });
    const customerId = /cliente_id ([0-9a-f-]{36})/.exec(r.done)![1]!;
    await act('atualizar_cliente', { cliente_id: customerId, acrescentar_observacao: 'Prefere entrega à tarde' });
    const c = await asUser(db, owner.id, (tx) => getCustomer(tx, org, customerId));
    expect(c.customer.notes).toMatch(/Prefere entrega à tarde \(via Nina\)/);
    expect(c.customer.phone).toBeTruthy();
    const prods = await read('ver_produtos', { busca: 'urov' });
    expect(prods.produtos[0]).toMatchObject({ produto_id: product, preco: 'R$ 150,00' });
    const o = await act('criar_pedido', { cliente_id: customerId, itens: [{ produto_id: product, quantidade: 2 }], frete: 20, desconto: 10, confirmar: true });
    expect(o.text).toContain('total R$ 310,00');
    expect(o.done).toMatch(/criado e confirmado/);
    const row = (await asService(db, (tx) => tx.query('select commercial_status, total_cents from public.orders where organization_id = $1', [org]))).rows[0];
    expect(row).toMatchObject({ commercial_status: 'confirmed' });
    expect(Number(row.total_cents)).toBe(31000);
  });

  it('CRM: cria negócio e move de etapa', async () => {
    const pipe = await asUser(db, owner.id, (tx) => createPipeline(tx, org, { name: 'Vendas Nina' }));
    const s1 = await asUser(db, owner.id, (tx) => addStage(tx, org, { pipelineId: pipe, name: 'Novo', kind: 'open' }));
    const s2 = await asUser(db, owner.id, (tx) => addStage(tx, org, { pipelineId: pipe, name: 'Fechado', kind: 'won' }));
    await act('criar_negocio', { funil_id: pipe, etapa_id: s1, titulo: 'Kit 3 meses', valor: 450 });
    const board = await read('ver_funil');
    const funil = board.find((f: { funil_id: string }) => f.funil_id === pipe);
    const deal = funil.etapas.flatMap((e: { negocios: { negocio_id: string }[] }) => e.negocios)[0];
    const m = await act('mover_negocio', { negocio_id: deal.negocio_id, etapa_id: s2 });
    expect(m.text).toBe('Mover o negócio "Kit 3 meses" para a etapa "Fechado"');
  });

  it('equipe: metas da equipe e da vendedora mantêm o que não foi informado; premiação', async () => {
    await act('metas_equipe', { meta_do_dia: 10 });
    await act('metas_equipe', { meta_do_mes: 50000, indicador_mes: 'orders_confirmed_cents' });
    const team = (await asUser(db, owner.id, (tx) => goalProgress(tx, org))).filter((g) => !g.userId && g.recurrence !== 'none');
    expect(team.find((g) => g.recurrence === 'daily')).toMatchObject({ target: 10, metric: 'orders_confirmed_count' });
    expect(team.find((g) => g.recurrence === 'monthly')).toMatchObject({ target: 5000000 });

    await act('metas_vendedor', { vendedor_id: seller.id, indicador: 'orders_confirmed_count', diaria: 3 });
    await act('metas_vendedor', { vendedor_id: seller.id, indicador: 'orders_confirmed_count', mensal: 60 });
    const st = (await asUser(db, owner.id, (tx) => sellerTargetsOverview(tx, org))).filter((t) => t.userId === seller.id);
    expect(st.map((t) => [t.period, t.target]).sort()).toEqual([['day', 3], ['month', 60]]);

    const a = await act('conceder_premiacao', { vendedor_id: seller.id, titulo: 'Vendedora da semana', valor: 100 });
    expect(a.text).toContain('R$ 100,00');
  });

  it('vendedora não executa ações de dono pela Nina', async () => {
    await expect(asUser(db, seller.id, (tx) => claudiaWrite(tx, org, 'lancar_despesa', { descricao: 'X despesa', categoria: 'other', valor: 1 })))
      .rejects.toMatchObject({ code: 'forbidden' });
  });

  it('avisos: pedido entregue há 10 dias sem pagamento; novidade só uma vez e com intervalo de 30 min; vendedora não vê o financeiro', async () => {
    await asService(db, (tx) => tx.query(`update public.orders set logistics_status = 'delivered', delivered_at = now() - interval '10 days' where organization_id = $1`, [org]));
    const feed = await asUser(db, owner.id, (tx) => ninaInsightFeed(tx, org));
    const late = feed.insights.find((i) => i.kind === 'late_payment');
    expect(late).toMatchObject({ n: 1, level: 'alert', href: '/financeiro/receber?bucket=overdue' });
    expect(late!.body).toContain('R$ 310,00');
    expect(feed.fresh?.kind).toBe('late_payment');

    await asUser(db, owner.id, (tx) => ninaMarkSeen(tx, org, [late!.key]));
    const again = await asUser(db, owner.id, (tx) => ninaInsightFeed(tx, org));
    expect(again).toMatchObject({ cooling: true, fresh: null });
    // 40 minutos depois: o mesmo número não é novidade
    const later = await asUser(db, owner.id, (tx) => ninaInsightFeed(tx, org, new Date(Date.now() + 40 * 60_000)));
    expect(later.fresh?.kind).not.toBe('late_payment');

    const sellerSees = await asUser(db, seller.id, (tx) => ninaInsights(tx, org));
    expect(sellerSees.find((i) => i.kind === 'late_payment')).toBeUndefined();
  });

  it('resumo do dia usa os mesmos números do painel e diz meta e realizado sem ambiguidade', async () => {
    const facts = await asUser(db, owner.id, (tx) => ninaBriefFacts(tx, org));
    const dash = await asUser(db, owner.id, (tx) => dashboardSummary(tx, org));
    expect((facts.vendas as { hoje: string }).hoje).toBe(`${dash.today.orders} pedidos confirmados, R$ ${(dash.today.cents / 100).toFixed(2).replace('.', ',')}`.replace(/(\d)(?=(\d{3})+,)/g, '$1.'));
    expect(dash.today.orders).toBe(1);
    expect(facts.metas_da_equipe).toEqual(expect.arrayContaining([expect.stringMatching(/^Meta do dia: meta 10 pedidos, realizado 1 pedidos$/)]));
    expect(String(facts.agora)).toMatch(/^\d{2}:\d{2} \(horário de Belém\)$/);
  });

  it('notificações: a Nina só conta as importantes', async () => {
    await asService(db, (tx) => tx.query(`insert into public.notifications (organization_id, user_id, kind, title) values
      ($1, $2, 'order.confirmed', 'Pedido confirmado'), ($1, $2, 'order.delivered', 'Entregue'), ($1, $2, 'order.incident', 'Ocorrência'), ($1, $2, 'task.assigned', 'Nova tarefa')`, [org, owner.id]));
    expect(await asUser(db, owner.id, (tx) => importantUnread(tx, org))).toBe(2);
  });
});
