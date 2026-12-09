import type { Tx } from '@nutra/database';
import { formatBRL, GOAL_METRICS, PAYABLE_CATEGORIES, PAYABLE_CATEGORY, PAYMENT_METHOD, type GoalMetric } from '@nutra/shared';
import {
  ninaAward, ninaCustomer, ninaCustomerUpdate, ninaDeal, ninaExpense, ninaExpenseRef, ninaMoveDeal, ninaOrder, ninaPayExpense, ninaProducts,
  ninaSellerTargets, ninaTask, ninaTaskStatus, ninaTasks, ninaTeamTargets,
} from '@nutra/validation';
import {
  createCustomer, createDeal, createOrder, getBoard, getCustomer, getOrder, listActiveMembers, listKits, listProducts, moveDeal, transitionOrder, updateCustomer,
} from './commercial';
import { cancelPayable, createExpense, payPayable } from './finance';
import { createTask, grantAward, listTasks, saveTeamTargets, setTaskStatus } from './team';
import { saveSellerTargets } from './seller-panel';
import { DomainError } from './errors';

/**
 * Nina: ações além de pedidos e estoque — financeiro (despesas), tarefas e CRM, clientes e pedidos, equipe e metas.
 * Mesmo contrato de claudia.ts: leituras rodam na hora; escritas passam pelo cartão de confirmação e rodam
 * na transação da pessoa (RLS + requirePermission dos serviços de cada módulo).
 */
type Tool = { name: string; description: string; input_schema: Record<string, unknown>; write: boolean };
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const METHODS = { type: 'string', enum: ['pix', 'boleto', 'card', 'cash', 'transfer', 'other'] };
const DATE = { type: 'string', description: 'AAAA-MM-DD' };
const METRIC = { type: 'string', enum: Object.keys(GOAL_METRICS), description: 'orders_confirmed_count = pedidos confirmados (quantidade); orders_confirmed_cents = valor em pedidos confirmados; orders_delivered_count = entregues; orders_received_cents = valor recebido' };
const cents = (reais: number) => Math.round(reais * 100);
const money = (reais: number) => formatBRL(cents(reais));
const br = (d: string) => d.slice(0, 10).split('-').reverse().join('/');
const VIA = 'via Nina';
const brMoney = (c: number) => (c / 100).toFixed(2).replace('.', ',');
const target = (m: GoalMetric, v: number | undefined) => (v === undefined || v === 0 ? '' : GOAL_METRICS[m].money ? brMoney(cents(v)) : String(Math.round(v)));
const targetText = (m: GoalMetric, v: number) => (GOAL_METRICS[m].money ? money(v) : `${Math.round(v)} pedido(s)`);

export const NINA_TOOLS: readonly Tool[] = [
  // ---------- leituras ----------
  { name: 'ver_tarefas', write: false, description: 'Tarefas (minhas ou de todos) com prazo, prioridade, responsável e tarefa_id.',
    input_schema: obj({ escopo: { type: 'string', enum: ['minhas', 'todas'] }, situacao: { type: 'string', enum: ['open', 'done', 'canceled'] } }) },
  { name: 'ver_funil', write: false, description: 'Funil de vendas (CRM): funil_id, etapas (etapa_id, nome) e negócios de cada etapa (negocio_id, título, valor, cliente).',
    input_schema: obj({}) },
  { name: 'ver_produtos', write: false, description: 'Produtos e kits ativos com produto_id / kit_id, SKU e preço, para montar um pedido.',
    input_schema: obj({ busca: { type: 'string', description: 'nome ou SKU (opcional)' } }) },
  // ---------- financeiro ----------
  { name: 'lancar_despesa', write: true,
    description: `Lança uma despesa da empresa. valor em reais (150.5 = R$ 150,50). categoria: ${PAYABLE_CATEGORIES.map((c) => `${c} (${PAYABLE_CATEGORY[c]})`).join(', ')}. `
      + 'Se já foi paga, ja_paga=true com forma e pago_em; senão fica em aberto até o vencimento (padrão: hoje).',
    input_schema: obj({ descricao: { type: 'string' }, categoria: { type: 'string', enum: [...PAYABLE_CATEGORIES] }, valor: { type: 'number' }, vencimento: DATE,
      ja_paga: { type: 'boolean' }, forma: METHODS, pago_em: DATE, fornecedor: { type: 'string' }, observacao: { type: 'string' } }, ['descricao', 'categoria', 'valor']) },
  { name: 'pagar_despesa', write: true, description: 'Registra o pagamento de uma despesa em aberto (despesa_id de consultar_area contas_a_pagar). valor em reais; sem valor = valor da despesa.',
    input_schema: obj({ despesa_id: { type: 'string' }, valor: { type: 'number' }, forma: METHODS, pago_em: DATE }, ['despesa_id']) },
  { name: 'cancelar_despesa', write: true, description: 'Cancela uma despesa em aberto lançada por engano (deixa de contar na DRE).',
    input_schema: obj({ despesa_id: { type: 'string' } }, ['despesa_id']) },
  // ---------- tarefas e CRM ----------
  { name: 'criar_tarefa', write: true,
    description: 'Cria uma tarefa. prazo AAAA-MM-DD ou AAAA-MM-DDTHH:MM (horário de Belém). Sem responsavel_id fica para quem pediu. Pode ligar a um cliente ou pedido.',
    input_schema: obj({ titulo: { type: 'string' }, descricao: { type: 'string' }, prioridade: { type: 'string', enum: ['low', 'normal', 'high'] }, prazo: { type: 'string' },
      responsavel_id: { type: 'string', description: 'usuario_id de ver_equipe' }, cliente_id: { type: 'string' }, pedido_id: { type: 'string' } }, ['titulo']) },
  { name: 'concluir_tarefa', write: true, description: 'Conclui (done), cancela (canceled) ou reabre (open) uma tarefa (tarefa_id de ver_tarefas).',
    input_schema: obj({ tarefa_id: { type: 'string' }, situacao: { type: 'string', enum: ['done', 'canceled', 'open'] } }, ['tarefa_id']) },
  { name: 'mover_negocio', write: true, description: 'Move um negócio do CRM para outra etapa do funil (ids de ver_funil).',
    input_schema: obj({ negocio_id: { type: 'string' }, etapa_id: { type: 'string' } }, ['negocio_id', 'etapa_id']) },
  { name: 'criar_negocio', write: true, description: 'Cria um negócio no CRM numa etapa do funil (ids de ver_funil). valor em reais.',
    input_schema: obj({ funil_id: { type: 'string' }, etapa_id: { type: 'string' }, titulo: { type: 'string' }, valor: { type: 'number' }, cliente_id: { type: 'string' }, responsavel_id: { type: 'string' } },
      ['funil_id', 'etapa_id', 'titulo']) },
  // ---------- clientes e pedidos ----------
  { name: 'cadastrar_cliente', write: true, description: 'Cadastra um cliente. Antes, confira com buscar_clientes se ele já existe (pelo telefone).',
    input_schema: obj({ nome: { type: 'string' }, telefone: { type: 'string', description: 'com DDD' }, email: { type: 'string' }, observacoes: { type: 'string' } }, ['nome']) },
  { name: 'atualizar_cliente', write: true,
    description: 'Atualiza nome, telefone, e-mail ou observações de um cliente (cliente_id de buscar_clientes). Para só anotar algo, use acrescentar_observacao (fica junto das observações, com a data).',
    input_schema: obj({ cliente_id: { type: 'string' }, nome: { type: 'string' }, telefone: { type: 'string' }, email: { type: 'string' }, observacoes: { type: 'string' }, acrescentar_observacao: { type: 'string' } }, ['cliente_id']) },
  { name: 'criar_pedido', write: true,
    description: 'Cria um pedido para um cliente (cliente_id de buscar_clientes; itens com produto_id ou kit_id de ver_produtos). desconto e frete em reais. '
      + 'confirmar=true já confirma a venda (baixa o estoque); senão fica como rascunho.',
    input_schema: obj({ cliente_id: { type: 'string' },
      itens: { type: 'array', items: obj({ produto_id: { type: 'string' }, kit_id: { type: 'string' }, quantidade: { type: 'integer' } }, ['quantidade']) },
      desconto: { type: 'number' }, frete: { type: 'number' }, observacao: { type: 'string' }, confirmar: { type: 'boolean' } }, ['cliente_id', 'itens']) },
  // ---------- equipe e metas ----------
  { name: 'metas_equipe', write: true,
    description: 'Define as metas da equipe que se repetem e aparecem no modo TV: do dia, da semana e do mês, cada uma com indicador. '
      + 'Valores: quantidade de pedidos ou reais. Informe só as que vão mudar; 0 tira a meta. Veja antes com ver_metas.',
    input_schema: obj({ meta_do_dia: { type: 'number' }, indicador_dia: METRIC, meta_da_semana: { type: 'number' }, indicador_semana: METRIC, meta_do_mes: { type: 'number' }, indicador_mes: METRIC }) },
  { name: 'metas_vendedor', write: true,
    description: 'Define as metas diária, semanal e mensal de uma vendedora (vendedor_id de ver_equipe), no mesmo indicador. Valores em pedidos ou reais. Informe só as que vão mudar; 0 tira a meta.',
    input_schema: obj({ vendedor_id: { type: 'string' }, indicador: METRIC, diaria: { type: 'number' }, semanal: { type: 'number' }, mensal: { type: 'number' } }, ['vendedor_id']) },
  { name: 'conceder_premiacao', write: true, description: 'Concede uma premiação a alguém da equipe (vendedor_id de ver_equipe). valor em reais, opcional.',
    input_schema: obj({ vendedor_id: { type: 'string' }, titulo: { type: 'string' }, descricao: { type: 'string' }, valor: { type: 'number' } }, ['vendedor_id', 'titulo']) },
];

export const isNinaTool = (name: string) => NINA_TOOLS.some((t) => t.name === name);

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());

async function memberName(tx: Tx, org: string, id: string) {
  const m = (await listActiveMembers(tx, org)).find((x) => x.userId === id);
  if (!m) throw new DomainError('not_found', 'Essa pessoa não está ativa na equipe. Use ver_equipe para achar o usuario_id certo.');
  return m.name;
}
async function payable(tx: Tx, org: string, id: string) {
  const r = (await tx.query('select description, amount_cents, status, due_date::text as due from public.payables where organization_id = $1 and id = $2', [org, id])).rows[0];
  if (!r) throw new DomainError('not_found', 'Despesa não encontrada. Use consultar_area contas_a_pagar para achar o id.');
  return r as { description: string; amount_cents: string; status: string; due: string };
}
async function catalog(tx: Tx, org: string) {
  const [products, kits] = await Promise.all([listProducts(tx, org, true), listKits(tx, org, true)]);
  return { products, kits };
}
/** Quem vai ver no cartão: "2× Urovix 4 frascos (R$ 688,00)". */
async function orderLines(tx: Tx, org: string, itens: { produto_id?: string; kit_id?: string; quantidade: number }[]) {
  const { products, kits } = await catalog(tx, org);
  let sum = 0;
  const lines = itens.map((i) => {
    const p = i.produto_id ? products.find((x) => x.id === i.produto_id) : kits.find((x) => x.id === i.kit_id);
    if (!p) throw new DomainError('not_found', `Item não encontrado entre os produtos e kits ativos (${i.produto_id ?? i.kit_id}). Use ver_produtos.`);
    sum += p.priceCents * i.quantidade;
    return `${i.quantidade}× ${p.name}`;
  });
  return { lines, sum };
}

export async function ninaRead(tx: Tx, org: string, name: string, input: unknown): Promise<string> {
  switch (name) {
    case 'ver_tarefas': {
      const i = ninaTasks.parse(input ?? {});
      const rows = (await listTasks(tx, org, { scope: i.escopo === 'minhas' ? 'mine' : 'all', status: i.situacao })).slice(0, 40);
      return JSON.stringify(rows.map((t) => ({ tarefa_id: t.id, titulo: t.title, prioridade: t.priority, prazo: t.dueAt, responsavel: t.assigneeName, cliente: t.customerName, pedido: t.orderNumber, situacao: t.status })));
    }
    case 'ver_funil': {
      // todos os funis (normalmente 1 ou 2), cada um com as etapas e os negócios
      const { pipelines } = await getBoard(tx, org);
      const boards = await Promise.all(pipelines.slice(0, 5).map((p) => getBoard(tx, org, p.id)));
      return JSON.stringify(boards.map((b) => ({
        funil_id: b.current?.id, nome: b.current?.name,
        etapas: b.stages.map((s) => ({ etapa_id: s.id, nome: s.name, tipo: s.kind, negocios: s.deals.slice(0, 25).map((d) => ({ negocio_id: d.id, titulo: d.title, valor: formatBRL(d.valueCents), cliente: d.customerName, responsavel: d.ownerName })) })),
      })));
    }
    case 'ver_produtos': {
      const i = ninaProducts.parse(input ?? {});
      const q = i.busca?.toLowerCase();
      const { products, kits } = await catalog(tx, org);
      const hit = (x: { name: string; sku: string }) => !q || x.name.toLowerCase().includes(q) || x.sku.toLowerCase().includes(q);
      return JSON.stringify({
        produtos: products.filter(hit).slice(0, 40).map((p) => ({ produto_id: p.id, sku: p.sku, nome: p.name, preco: formatBRL(p.priceCents) })),
        kits: kits.filter(hit).slice(0, 40).map((k) => ({ kit_id: k.id, sku: k.sku, nome: k.name, preco: formatBRL(k.priceCents) })),
      });
    }
  }
  throw new DomainError('invalid', `Ação desconhecida: ${name}`);
}

export async function ninaDescribe(tx: Tx, org: string, name: string, input: unknown): Promise<string> {
  switch (name) {
    case 'lancar_despesa': {
      const i = ninaExpense.parse(input);
      const due = i.vencimento ?? today();
      return `Lançar despesa "${i.descricao}" (${PAYABLE_CATEGORY[i.categoria]}) de ${money(i.valor)}${i.fornecedor ? ` · ${i.fornecedor}` : ''} · `
        + (i.ja_paga ? `já paga por ${PAYMENT_METHOD[i.forma] ?? i.forma} em ${br(i.pago_em ?? today())}` : `em aberto, vence ${br(due)}`);
    }
    case 'pagar_despesa': {
      const i = ninaPayExpense.parse(input); const p = await payable(tx, org, i.despesa_id);
      if (p.status !== 'open') throw new DomainError('invalid', `A despesa "${p.description}" não está em aberto.`);
      return `Pagar a despesa "${p.description}": ${i.valor ? money(i.valor) : formatBRL(Number(p.amount_cents))} por ${PAYMENT_METHOD[i.forma] ?? i.forma} em ${br(i.pago_em ?? today())}`;
    }
    case 'cancelar_despesa': {
      const i = ninaExpenseRef.parse(input); const p = await payable(tx, org, i.despesa_id);
      return `Cancelar a despesa "${p.description}" (${formatBRL(Number(p.amount_cents))}, vence ${br(p.due)})`;
    }
    case 'criar_tarefa': {
      const i = ninaTask.parse(input);
      const who = i.responsavel_id ? await memberName(tx, org, i.responsavel_id) : 'você';
      return `Criar tarefa "${i.titulo}" para ${who}${i.prazo ? ` · prazo ${br(i.prazo)}${i.prazo.length > 10 ? ` às ${i.prazo.slice(11, 16)}` : ''}` : ''}${i.prioridade === 'high' ? ' · prioridade alta' : ''}`;
    }
    case 'concluir_tarefa': {
      const i = ninaTaskStatus.parse(input);
      const t = (await tx.query('select title from public.tasks where organization_id = $1 and id = $2', [org, i.tarefa_id])).rows[0];
      if (!t) throw new DomainError('not_found', 'Tarefa não encontrada. Use ver_tarefas.');
      return `${i.situacao === 'done' ? 'Concluir' : i.situacao === 'canceled' ? 'Cancelar' : 'Reabrir'} a tarefa "${t.title}"`;
    }
    case 'mover_negocio': {
      const i = ninaMoveDeal.parse(input);
      const r = (await tx.query(`select d.title, s.name as stage from public.deals d, public.pipeline_stages s
         where d.organization_id = $1 and d.id = $2 and s.id = $3 and s.pipeline_id = d.pipeline_id`, [org, i.negocio_id, i.etapa_id])).rows[0];
      if (!r) throw new DomainError('not_found', 'Negócio ou etapa não encontrados no mesmo funil. Use ver_funil.');
      return `Mover o negócio "${r.title}" para a etapa "${r.stage}"`;
    }
    case 'criar_negocio': {
      const i = ninaDeal.parse(input);
      const s = (await tx.query('select name from public.pipeline_stages where id = $1 and pipeline_id = $2', [i.etapa_id, i.funil_id])).rows[0];
      if (!s) throw new DomainError('not_found', 'Etapa não encontrada nesse funil. Use ver_funil.');
      return `Criar o negócio "${i.titulo}" (${money(i.valor)}) na etapa "${s.name}"`;
    }
    case 'cadastrar_cliente': {
      const i = ninaCustomer.parse(input);
      return `Cadastrar o cliente ${i.nome}${i.telefone ? ` · ${i.telefone}` : ''}${i.email ? ` · ${i.email}` : ''}`;
    }
    case 'atualizar_cliente': {
      const i = ninaCustomerUpdate.parse(input);
      const { customer: c } = await getCustomer(tx, org, i.cliente_id);
      const what = [i.nome && `nome para "${i.nome}"`, i.telefone && `telefone para ${i.telefone}`, i.email && `e-mail para ${i.email}`,
        i.observacoes && 'observações', i.acrescentar_observacao && `anotar "${i.acrescentar_observacao}"`].filter(Boolean);
      if (!what.length) throw new DomainError('invalid', 'Diga o que mudar no cliente.');
      return `Cliente ${c.name}: ${what.join(', ')}`;
    }
    case 'criar_pedido': {
      const i = ninaOrder.parse(input);
      const { customer: c } = await getCustomer(tx, org, i.cliente_id);
      const { lines, sum } = await orderLines(tx, org, i.itens);
      const total = sum - cents(i.desconto) + cents(i.frete);
      return `Pedido para ${c.name}: ${lines.join(', ')}${i.desconto ? ` · desconto ${money(i.desconto)}` : ''}${i.frete ? ` · frete ${money(i.frete)}` : ''} · total ${formatBRL(total)} · ${i.confirmar ? 'já confirmado' : 'como rascunho'}`;
    }
    case 'metas_equipe': {
      const i = ninaTeamTargets.parse(input ?? {});
      const parts = ([['dia', i.meta_do_dia, i.indicador_dia ?? 'orders_confirmed_count'], ['semana', i.meta_da_semana, i.indicador_semana ?? 'orders_confirmed_count'],
        ['mês', i.meta_do_mes, i.indicador_mes ?? 'orders_confirmed_cents']] as const)
        .filter(([, v]) => v !== undefined).map(([k, v, m]) => (v === 0 ? `sem meta do ${k}` : `meta do ${k}: ${targetText(m, v!)}`));
      if (!parts.length) throw new DomainError('invalid', 'Informe pelo menos uma meta (dia, semana ou mês).');
      return `Metas da equipe · ${parts.join(' · ')}`;
    }
    case 'metas_vendedor': {
      const i = ninaSellerTargets.parse(input);
      const who = await memberName(tx, org, i.vendedor_id);
      const parts = ([['diária', i.diaria], ['semanal', i.semanal], ['mensal', i.mensal]] as const).filter(([, v]) => v !== undefined)
        .map(([k, v]) => (v === 0 ? `sem meta ${k}` : `${k} ${targetText(i.indicador, v!)}`));
      if (!parts.length) throw new DomainError('invalid', 'Informe pelo menos uma meta (diária, semanal ou mensal).');
      return `Metas de ${who}: ${parts.join(' · ')}`;
    }
    case 'conceder_premiacao': {
      const i = ninaAward.parse(input);
      return `Conceder a premiação "${i.titulo}" para ${await memberName(tx, org, i.vendedor_id)}${i.valor ? ` (${money(i.valor)})` : ''}`;
    }
  }
  throw new DomainError('invalid', `Ação desconhecida: ${name}`);
}

export async function ninaWrite(tx: Tx, org: string, name: string, input: unknown): Promise<string> {
  switch (name) {
    case 'lancar_despesa': {
      const i = ninaExpense.parse(input);
      await createExpense(tx, org, { description: i.descricao, category: i.categoria, supplier: i.fornecedor, amountCents: cents(i.valor), dueDate: i.vencimento ?? today(),
        notes: i.observacao ? `${i.observacao} (${VIA})` : `Lançada ${VIA}`, paidNow: i.ja_paga, method: i.forma, paidAt: i.pago_em });
      return i.ja_paga ? 'Feito: despesa lançada como paga (aparece em Financeiro › Despesas).' : 'Feito: despesa lançada em aberto.';
    }
    case 'pagar_despesa': {
      const i = ninaPayExpense.parse(input);
      await payPayable(tx, org, { payableId: i.despesa_id, paidCents: i.valor ? cents(i.valor) : undefined, method: i.forma, paidAt: i.pago_em });
      return 'Feito: pagamento da despesa registrado.';
    }
    case 'cancelar_despesa': {
      const i = ninaExpenseRef.parse(input);
      await cancelPayable(tx, org, i.despesa_id);
      return 'Feito: despesa cancelada.';
    }
    case 'criar_tarefa': {
      const i = ninaTask.parse(input);
      await createTask(tx, org, { title: i.titulo, description: i.descricao, priority: i.prioridade, dueAt: i.prazo, assigneeId: i.responsavel_id, customerId: i.cliente_id, orderId: i.pedido_id });
      return 'Feito: tarefa criada (aparece em Tarefas).';
    }
    case 'concluir_tarefa': {
      const i = ninaTaskStatus.parse(input);
      await setTaskStatus(tx, org, { taskId: i.tarefa_id, status: i.situacao });
      return 'Feito: tarefa atualizada.';
    }
    case 'mover_negocio': {
      const i = ninaMoveDeal.parse(input);
      await moveDeal(tx, org, { dealId: i.negocio_id, stageId: i.etapa_id });
      return 'Feito: negócio movido.';
    }
    case 'criar_negocio': {
      const i = ninaDeal.parse(input);
      await createDeal(tx, org, { pipelineId: i.funil_id, stageId: i.etapa_id, title: i.titulo, valueCents: cents(i.valor), customerId: i.cliente_id, ownerId: i.responsavel_id });
      return 'Feito: negócio criado no CRM.';
    }
    case 'cadastrar_cliente': {
      const i = ninaCustomer.parse(input);
      const id = await createCustomer(tx, org, { name: i.nome, phone: i.telefone, email: i.email, notes: i.observacoes, tags: '' });
      return `Feito: cliente cadastrado (cliente_id ${id}).`;
    }
    case 'atualizar_cliente': {
      const i = ninaCustomerUpdate.parse(input);
      const { customer: c } = await getCustomer(tx, org, i.cliente_id);
      const stamp = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Belem', dateStyle: 'short' }).format(new Date());
      const notes = i.acrescentar_observacao ? [i.observacoes ?? c.notes, `${stamp}: ${i.acrescentar_observacao} (${VIA})`].filter(Boolean).join('\n') : (i.observacoes ?? c.notes);
      await updateCustomer(tx, org, i.cliente_id, { name: i.nome ?? c.name, phone: i.telefone ?? c.phone ?? undefined, email: i.email ?? c.email ?? undefined, notes: notes ?? undefined, tags: c.tags });
      return 'Feito: cliente atualizado.';
    }
    case 'criar_pedido': {
      const i = ninaOrder.parse(input);
      const id = await createOrder(tx, org, {
        customerId: i.cliente_id, items: i.itens.map((x) => ({ productId: x.produto_id, kitId: x.kit_id, quantity: x.quantidade })),
        discountCents: cents(i.desconto), shippingCents: cents(i.frete), notes: i.observacao ? `${i.observacao} (${VIA})` : `Criado ${VIA}`,
      });
      if (i.confirmar) await transitionOrder(tx, org, { orderId: id, axis: 'commercial', to: 'confirmed', note: `Confirmado ${VIA}` });
      const { order } = await getOrder(tx, org, id);
      return `Feito: pedido #${order.number} criado${i.confirmar ? ' e confirmado' : ' como rascunho'} (pedido_id ${id}).`;
    }
    case 'metas_equipe': {
      const i = ninaTeamTargets.parse(input ?? {});
      // metas não informadas continuam como estão
      const cur = (await tx.query<{ recurrence: string; metric: GoalMetric; target: string }>(`select recurrence, metric, target from public.goals
         where organization_id = $1 and user_id is null and recurrence in ('daily', 'weekly', 'monthly')
           and (now() at time zone (select timezone from public.organizations where id = $1))::date between period_start and period_end
         order by created_at desc`, [org])).rows;
      const keep = (r: string) => { const g = cur.find((x) => x.recurrence === r); return g ? { metric: g.metric, value: GOAL_METRICS[g.metric].money ? Number(g.target) / 100 : Number(g.target) } : null; };
      const pick = (r: 'daily' | 'weekly' | 'monthly', v: number | undefined, m: GoalMetric | undefined, def: GoalMetric) => {
        const k = keep(r); const metric = m ?? k?.metric ?? def;
        return { metric, value: target(metric, v !== undefined ? v : k?.value) };
      };
      const d = pick('daily', i.meta_do_dia, i.indicador_dia, 'orders_confirmed_count');
      const w = pick('weekly', i.meta_da_semana, i.indicador_semana, 'orders_confirmed_count');
      const m = pick('monthly', i.meta_do_mes, i.indicador_mes, 'orders_confirmed_cents');
      await saveTeamTargets(tx, org, { dailyMetric: d.metric, daily: d.value, weeklyMetric: w.metric, weekly: w.value, monthlyMetric: m.metric, monthly: m.value });
      return 'Feito: metas da equipe salvas (aparecem no modo TV e em Equipe › Metas).';
    }
    case 'metas_vendedor': {
      const i = ninaSellerTargets.parse(input);
      // metas não informadas continuam como estão (no mesmo indicador)
      const cur = (await tx.query<{ period: string; metric: GoalMetric; target: string }>(
        'select period, metric, target from public.seller_targets where organization_id = $1 and user_id = $2', [org, i.vendedor_id])).rows;
      const keep = (p: string, v: number | undefined) => {
        if (v !== undefined) return target(i.indicador, v);
        const c = cur.find((x) => x.period === p && x.metric === i.indicador);
        return c ? (GOAL_METRICS[i.indicador].money ? brMoney(Number(c.target)) : c.target) : '';
      };
      await saveSellerTargets(tx, org, { userId: i.vendedor_id, metric: i.indicador, day: keep('day', i.diaria), week: keep('week', i.semanal), month: keep('month', i.mensal) });
      return 'Feito: metas da vendedora salvas.';
    }
    case 'conceder_premiacao': {
      const i = ninaAward.parse(input);
      await grantAward(tx, org, { userId: i.vendedor_id, title: i.titulo, description: i.descricao, valueCents: i.valor ? cents(i.valor) : undefined });
      return 'Feito: premiação concedida.';
    }
  }
  throw new DomainError('invalid', `Ação desconhecida: ${name}`);
}
