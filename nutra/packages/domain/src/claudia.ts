import type { Tx } from '@nutra/database';
import { businessDate, formatBRL, GOAL_METRICS, STATUS_LABELS, type GoalMetric, type OrderAxis } from '@nutra/shared';
import {
  CLAUDIA_AXES, claudiaArea, claudiaCreateGoal, claudiaCustomerSearch, claudiaGoals, claudiaOrderRef, claudiaPayment, claudiaReturn, claudiaSearchOrders, claudiaStockEntry,
  claudiaStockSearch, claudiaTransition,
} from '@nutra/validation';
import { advanceReturn, openReturn } from './logistics';
import { getOrder, listActiveMembers, listCustomers, listOrders, receiveOrder, transitionOrder } from './commercial';
import { createGoal, goalProgress } from './team';
import { stockEntry, stockOverview } from './inventory';
import { DomainError } from './errors';
import { CLAUDIA_AREAS, claudiaDefaultPeriod } from './claudia-areas';
import { isNinaTool, NINA_TOOLS, ninaDescribe, ninaRead, ninaWrite } from './nina-actions';

/**
 * Nina: assistente da equipe. Aqui ficam as ações que a IA pode pedir e a execução delas.
 * Tudo roda na transação da pessoa logada (RLS + requirePermission): a Nina nunca faz o que a pessoa não poderia.
 * Ações de leitura rodam na hora; ações que alteram dados só depois de a pessoa confirmar na tela.
 */
export interface ClaudiaTool { name: string; description: string; input_schema: Record<string, unknown>; write: boolean }

const obj = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const ORDER_ID = { type: 'string', description: 'id (uuid) do pedido, obtido com buscar_pedidos ou ver_pedido' };

export const CLAUDIA_TOOLS: readonly ClaudiaTool[] = [
  { name: 'buscar_pedidos', write: false,
    description: 'Procura pedidos pelo nome (ou parte do nome) do cliente ou pelo número do pedido. Devolve os 10 mais recentes com situação e valores.',
    input_schema: obj({ cliente: { type: 'string', description: 'nome ou parte do nome do cliente' }, numero: { type: 'integer', description: 'número do pedido, sem #' } }) },
  { name: 'ver_pedido', write: false,
    description: 'Detalhes de um pedido: itens, valores, situação nos três eixos (comercial, logística, financeiro), devolução em andamento e as próximas situações permitidas em cada eixo.',
    input_schema: obj({ pedido_id: ORDER_ID }, ['pedido_id']) },
  { name: 'buscar_clientes', write: false,
    description: 'Procura clientes pelo nome, telefone ou e-mail. Devolve até 10, com quantidade de pedidos.',
    input_schema: obj({ busca: { type: 'string' } }, ['busca']) },
  { name: 'ver_estoque', write: false,
    description: 'Estoque atual dos produtos (quantidade, mínimo, vendas recentes). Pode filtrar pelo nome ou SKU.',
    input_schema: obj({ produto: { type: 'string', description: 'nome ou SKU (opcional)' } }) },
  { name: 'consultar_area', write: false,
    description: 'Consulta os dados de uma aba do Nutra, com a mesma informação (e as mesmas permissões) da tela. Áreas: '
      + Object.entries(CLAUDIA_AREAS).map(([k, v]) => `${k} (${v.tab})`).join(', ')
      + '. Para relatorio_vendas, trafego, tracking e comissoes informe o período (de/ate AAAA-MM-DD; padrão: do dia 1º do mês até hoje); '
      + 'relatorio_vendas pode agrupar por day, seller ou product. Campos terminados em Cents estão em centavos (29700 = R$ 297,00).',
    input_schema: obj({
      area: { type: 'string', enum: Object.keys(CLAUDIA_AREAS) },
      de: { type: 'string', description: 'AAAA-MM-DD (opcional)' }, ate: { type: 'string', description: 'AAAA-MM-DD (opcional)' },
      agrupar: { type: 'string', enum: ['day', 'seller', 'product'] },
    }, ['area']) },
  { name: 'ver_metas', write: false,
    description: 'Metas da empresa e de cada vendedora com o realizado até agora. periodo: "hoje" (metas que valem hoje, padrão), "atuais" (de hoje em diante) ou "todas". '
      + 'Indicadores: orders_confirmed_cents = valor em pedidos confirmados (pedidos agendados, vendas fechadas); orders_confirmed_count = quantidade de pedidos confirmados; '
      + 'orders_delivered_count = pedidos entregues; orders_received_cents = valor recebido.',
    input_schema: obj({ periodo: { type: 'string', enum: ['hoje', 'atuais', 'todas'] } }) },
  { name: 'ver_equipe', write: false,
    description: 'Pessoas ativas da equipe (nome, cargo e usuario_id), para criar meta de uma vendedora específica.',
    input_schema: obj({}) },
  { name: 'criar_meta', write: true,
    description: 'Cria uma meta. "Pedidos agendados" são pedidos confirmados: meta em reais de pedidos agendados = indicador orders_confirmed_cents. '
      + 'alvo: para indicadores em dinheiro, em reais (1000 = R$ 1.000,00); para quantidade, número de pedidos. '
      + 'Meta do dia: inicio e fim = data de hoje (AAAA-MM-DD). Sem vendedor_id = meta da equipe toda. Confira antes com ver_metas para não duplicar.',
    input_schema: obj({
      nome: { type: 'string', description: 'nome curto, ex.: "Meta do dia 08/12"' },
      indicador: { type: 'string', enum: Object.keys(GOAL_METRICS) },
      alvo: { type: 'number' }, inicio: { type: 'string', description: 'AAAA-MM-DD' }, fim: { type: 'string', description: 'AAAA-MM-DD' },
      vendedor_id: { type: 'string', description: 'usuario_id de ver_equipe (opcional)' },
    }, ['nome', 'indicador', 'alvo', 'inicio', 'fim']) },
  { name: 'mudar_situacao_pedido', write: true,
    description: 'Muda a situação de um pedido em um eixo. Só use uma das "próximas situações permitidas" mostradas por ver_pedido. '
      + 'Exemplos: cliente sumiu/não pagou → eixo financeiro, nova_situacao "frustrated"; pedido cancelado antes de sair → eixo comercial "canceled"; '
      + 'entregue → eixo logistica "delivered". Use os códigos em inglês.',
    input_schema: obj({
      pedido_id: ORDER_ID, eixo: { type: 'string', enum: ['comercial', 'logistica', 'financeiro'] },
      nova_situacao: { type: 'string', description: 'código da situação (ex.: frustrated, canceled, delivered, returning)' },
      motivo: { type: 'string', description: 'motivo curto, fica no histórico do pedido' },
    }, ['pedido_id', 'eixo', 'nova_situacao']) },
  { name: 'registrar_pagamento', write: true,
    description: 'Registra dinheiro recebido de um pedido (total ou parcial). Valor em centavos (R$ 297,00 = 29700).',
    input_schema: obj({
      pedido_id: ORDER_ID, valor_centavos: { type: 'integer' },
      forma: { type: 'string', enum: ['pix', 'boleto', 'card', 'cash', 'transfer', 'other'] }, observacao: { type: 'string' },
    }, ['pedido_id', 'valor_centavos']) },
  { name: 'registrar_devolucao', write: true,
    description: 'Registra a devolução de um pedido. Se a mercadoria já voltou, informe mercadoria_ja_voltou=true e o destino: '
      + '"restocked" volta para o estoque (soma as quantidades dos itens), "discarded" descartada, "resent" reenviada, "refunded" dinheiro devolvido. '
      + 'Motivos: refused (cliente recusou), not_found (não encontrado/sumiu), customer_request (pedido do cliente), damaged (avariado), wrong_item (item errado), other.',
    input_schema: obj({
      pedido_id: ORDER_ID, motivo: { type: 'string', enum: ['refused', 'not_found', 'customer_request', 'damaged', 'wrong_item', 'other'] },
      destino: { type: 'string', enum: ['restocked', 'discarded', 'resent', 'refunded'] },
      mercadoria_ja_voltou: { type: 'boolean' }, observacao: { type: 'string' },
    }, ['pedido_id', 'motivo']) },
  { name: 'entrada_estoque', write: true,
    description: 'Lança movimento de estoque avulso (não ligado a pedido): purchase = compra/entrada (quantidade positiva), loss = perda (positiva), '
      + 'adjustment = ajuste (positivo soma, negativo tira). Para devolução de pedido use registrar_devolucao.',
    input_schema: obj({
      produto_id: { type: 'string', description: 'id do produto, obtido com ver_estoque' }, tipo: { type: 'string', enum: ['purchase', 'loss', 'adjustment'] },
      quantidade: { type: 'integer' }, observacao: { type: 'string' },
    }, ['produto_id', 'tipo', 'quantidade']) },
  ...NINA_TOOLS,
];

export const isClaudiaWrite = (name: string) => CLAUDIA_TOOLS.find((t) => t.name === name)?.write === true;

/** Quem pode pedir alterações à Nina: proprietário e administrador. Os demais só consultam. */
export const CLAUDIA_ACTING_ROLES = ['owner', 'admin'] as const;
export const claudiaCanAct = (role: string) => (CLAUDIA_ACTING_ROLES as readonly string[]).includes(role);

const label = (axis: OrderAxis, s: string) => STATUS_LABELS[axis][s] ?? s;
const iso = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));
const br = (d: string) => d.split('-').reverse().join('/');
const metricLabel = (m: string) => (m === 'orders_confirmed_cents' ? 'Valor em pedidos confirmados (agendados)' : GOAL_METRICS[m as GoalMetric]?.label ?? m);
const metricValue = (m: string, v: number) => (GOAL_METRICS[m as GoalMetric]?.money ? formatBRL(v) : `${v} pedido(s)`);
const goalTarget = (m: GoalMetric, alvo: number) => (GOAL_METRICS[m].money ? Math.round(alvo * 100) : alvo);
const VIA = 'via Nina';
const note = (s?: string) => (s ? `${s} (${VIA})` : `Pedido à Nina (${VIA})`);
const RETURN_REASON: Record<string, string> = { refused: 'recusou', not_found: 'não encontrado', customer_request: 'pedido do cliente', damaged: 'avariado', wrong_item: 'item errado', other: 'outro motivo' };
const RETURN_DEST: Record<string, string> = { restocked: 'volta para o estoque', discarded: 'descartada', resent: 'reenviada', refunded: 'dinheiro devolvido' };

async function orderHead(tx: Tx, org: string, id: string) {
  const { order } = await getOrder(tx, org, id);
  return order;
}

/** Ações de leitura: devolvem texto (JSON compacto) para a IA. */
export async function claudiaRead(tx: Tx, org: string, name: string, input: unknown): Promise<string> {
  switch (name) {
    case 'buscar_pedidos': {
      const i = claudiaSearchOrders.parse(input ?? {});
      const { rows } = await listOrders(tx, org, { q: i.numero ? String(i.numero) : i.cliente, limit: 10 });
      return JSON.stringify(rows.map((o) => ({
        pedido_id: o.id, numero: o.number, cliente: o.customerName, vendedora: o.sellerName,
        comercial: label('commercial', o.commercial), logistica: label('logistics', o.logistics), financeiro: label('financial', o.financial),
        total: formatBRL(o.totalCents), recebido: formatBRL(o.receivedCents), criado_em: o.createdAt,
      })));
    }
    case 'ver_pedido': {
      const i = claudiaOrderRef.parse(input);
      const { order: o, items } = await getOrder(tx, org, i.pedido_id);
      const next = (await tx.query<{ axis: OrderAxis; to_status: string }>(
        `select axis, to_status from public.order_transitions where (axis, from_status) in (('commercial', $1), ('logistics', $2), ('financial', $3)) order by axis, to_status`,
        [o.commercial, o.logistics, o.financial])).rows;
      const ret = (await tx.query(`select status, reason, outcome from public.order_returns where order_id = $1 and organization_id = $2 order by created_at desc limit 1`, [o.id, org])).rows[0];
      const allowed = (axis: OrderAxis) => (axis !== 'commercial' && o.commercial !== 'confirmed' ? [] : next.filter((t) => t.axis === axis).map((t) => `${t.to_status} (${label(axis, t.to_status)})`));
      return JSON.stringify({
        pedido_id: o.id, numero: o.number, cliente: o.customerName, vendedora: o.sellerName,
        situacao: {
          comercial: `${o.commercial} (${label('commercial', o.commercial)})`, logistica: `${o.logistics} (${label('logistics', o.logistics)})`,
          financeiro: `${o.financial} (${label('financial', o.financial)})`,
        },
        proximas_situacoes_permitidas: { comercial: allowed('commercial'), logistica: allowed('logistics'), financeiro: allowed('financial') },
        total: formatBRL(o.totalCents), recebido: formatBRL(o.receivedCents), falta_receber: formatBRL(Math.max(0, o.totalCents - o.receivedCents)),
        itens: items.map((it) => `${it.quantity}× ${it.description}${it.isKit ? ' (kit)' : ''}`),
        devolucao: ret ? { situacao: ret.status, motivo: ret.reason, destino: ret.outcome } : null,
        criado_em: o.createdAt, confirmado_em: o.confirmedAt, entregue_em: o.deliveredAt,
      });
    }
    case 'buscar_clientes': {
      const i = claudiaCustomerSearch.parse(input);
      const { rows } = await listCustomers(tx, org, { q: i.busca, limit: 10 });
      return JSON.stringify(rows.map((c) => ({ cliente_id: c.id, nome: c.name, telefone: c.phone, pedidos: c.ordersCount, total_comprado: formatBRL(c.totalCents) })));
    }
    case 'ver_estoque': {
      const i = claudiaStockSearch.parse(input ?? {});
      const q = i.produto?.toLowerCase();
      const rows = (await stockOverview(tx, org)).filter((p) => !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)).slice(0, 25);
      return JSON.stringify(rows.map((p) => ({
        produto_id: p.productId, sku: p.sku, nome: p.name, controla_estoque: p.tracked, quantidade: p.quantity, minimo: p.minQuantity, vendidos_30d: p.sold30d,
      })));
    }
    case 'consultar_area': {
      const i = claudiaArea.parse(input ?? {});
      const area = CLAUDIA_AREAS[i.area];
      if (!area) throw new DomainError('invalid', `Área desconhecida: ${i.area}. Use uma de: ${Object.keys(CLAUDIA_AREAS).join(', ')}.`);
      const def = claudiaDefaultPeriod();
      const data = await area.run(tx, org, { de: i.de ?? def.de, ate: i.ate ?? def.ate, agrupar: i.agrupar });
      const text = JSON.stringify({ aba: area.tab, periodo: { de: i.de ?? def.de, ate: i.ate ?? def.ate }, dados: data });
      return text.length > 14000 ? `${text.slice(0, 14000)}… (resultado cortado; peça um período ou filtro menor)` : text;
    }
    case 'ver_metas': {
      const i = claudiaGoals.parse(input ?? {});
      const today = businessDate();
      const goals = (await goalProgress(tx, org)).filter((g) => {
        const a = iso(g.periodStart), b = iso(g.periodEnd);
        return i.periodo === 'todas' || (i.periodo === 'hoje' ? a <= today && b >= today : b >= today);
      }).slice(0, 30);
      return JSON.stringify({
        hoje: today,
        metas: goals.map((g) => ({
          meta_id: g.id, nome: g.name, indicador: `${g.metric} (${metricLabel(g.metric)})`, de: g.userName ?? 'Equipe toda',
          periodo: `${br(iso(g.periodStart))} a ${br(iso(g.periodEnd))}`, alvo: metricValue(g.metric, g.target), realizado: metricValue(g.metric, g.actual),
          atingido: `${g.target ? Math.round((g.actual / g.target) * 100) : 0}%`,
        })),
      });
    }
    case 'ver_equipe': {
      const rows = await listActiveMembers(tx, org);
      return JSON.stringify(rows.map((m) => ({ usuario_id: m.userId, nome: m.name, cargo: m.role })));
    }
  }
  if (isNinaTool(name)) return ninaRead(tx, org, name, input);
  throw new DomainError('invalid', `Ação desconhecida: ${name}`);
}

/** Texto do cartão de confirmação. Valida a entrada e confere o pedido; erro aqui volta para a IA corrigir. */
export async function claudiaDescribe(tx: Tx, org: string, name: string, input: unknown): Promise<string> {
  switch (name) {
    case 'mudar_situacao_pedido': {
      const i = claudiaTransition.parse(input);
      const axis = CLAUDIA_AXES[i.eixo]; const o = await orderHead(tx, org, i.pedido_id);
      const cur = axis === 'commercial' ? o.commercial : axis === 'logistics' ? o.logistics : o.financial;
      const ok = (await tx.query('select 1 from public.order_transitions where axis = $1 and from_status = $2 and to_status = $3', [axis, cur, i.nova_situacao])).rowCount;
      if (!ok) throw new DomainError('invalid', `No eixo ${i.eixo}, o pedido #${o.number} está "${label(axis, cur)}" e não pode ir para "${i.nova_situacao}". Veja as próximas situações permitidas em ver_pedido.`);
      return `Pedido #${o.number} (${o.customerName ?? 'cliente'}): ${i.eixo} de "${label(axis, cur)}" para "${label(axis, i.nova_situacao)}"${i.motivo ? ` · ${i.motivo}` : ''}`;
    }
    case 'registrar_pagamento': {
      const i = claudiaPayment.parse(input); const o = await orderHead(tx, org, i.pedido_id);
      return `Pedido #${o.number} (${o.customerName ?? 'cliente'}): registrar ${formatBRL(i.valor_centavos)} recebidos por ${i.forma} (já recebido ${formatBRL(o.receivedCents)} de ${formatBRL(o.totalCents)})`;
    }
    case 'registrar_devolucao': {
      const i = claudiaReturn.parse(input); const { order: o, items } = await getOrder(tx, org, i.pedido_id);
      const what = i.mercadoria_ja_voltou ? `mercadoria recebida, ${RETURN_DEST[i.destino!]}` : 'devolução aberta (mercadoria ainda a caminho)';
      const stock = i.mercadoria_ja_voltou && i.destino === 'restocked' ? ` · soma ao estoque: ${items.map((it) => `${it.quantity}× ${it.description}`).join(', ')}` : '';
      return `Pedido #${o.number} (${o.customerName ?? 'cliente'}): devolução (${RETURN_REASON[i.motivo]}), ${what}${stock}`;
    }
    case 'criar_meta': {
      const i = claudiaCreateGoal.parse(input);
      let who = 'equipe toda';
      if (i.vendedor_id) {
        const m = (await listActiveMembers(tx, org)).find((x) => x.userId === i.vendedor_id);
        if (!m) throw new DomainError('not_found', 'Essa pessoa não está ativa na equipe. Use ver_equipe para achar o usuario_id certo.');
        who = m.name;
      }
      const same = (await goalProgress(tx, org)).find((g) => g.metric === i.indicador && iso(g.periodStart) === i.inicio && iso(g.periodEnd) === i.fim && (g.userId ?? null) === (i.vendedor_id ?? null));
      if (same) throw new DomainError('invalid', `Já existe a meta "${same.name}" com esse indicador, período e responsável (alvo ${metricValue(same.metric, same.target)}). Não crie outra igual; pergunte se a pessoa quer outro valor.`);
      const period = i.inicio === i.fim ? `dia ${br(i.inicio)}` : `${br(i.inicio)} a ${br(i.fim)}`;
      return `Criar meta "${i.nome}": ${metricLabel(i.indicador)} de ${metricValue(i.indicador, goalTarget(i.indicador, i.alvo))} · ${who} · ${period}`;
    }
    case 'entrada_estoque': {
      const i = claudiaStockEntry.parse(input);
      const p = (await tx.query<{ name: string }>('select name from public.products where id = $1 and organization_id = $2', [i.produto_id, org])).rows[0];
      if (!p) throw new DomainError('not_found', 'Produto não encontrado.');
      const kind = { purchase: 'entrada', loss: 'perda', adjustment: 'ajuste' }[i.tipo];
      return `Estoque de ${p.name}: ${kind} de ${i.quantidade} unidade(s)${i.observacao ? ` · ${i.observacao}` : ''}`;
    }
  }
  if (isNinaTool(name)) return ninaDescribe(tx, org, name, input);
  throw new DomainError('invalid', `Ação desconhecida: ${name}`);
}

/** Executa uma ação confirmada pela pessoa. Devolve o resultado em texto para a IA. */
export async function claudiaWrite(tx: Tx, org: string, name: string, input: unknown): Promise<string> {
  switch (name) {
    case 'mudar_situacao_pedido': {
      const i = claudiaTransition.parse(input);
      await transitionOrder(tx, org, { orderId: i.pedido_id, axis: CLAUDIA_AXES[i.eixo], to: i.nova_situacao, note: note(i.motivo) });
      return 'Feito: situação alterada.';
    }
    case 'registrar_pagamento': {
      const i = claudiaPayment.parse(input);
      await receiveOrder(tx, org, { orderId: i.pedido_id, amountCents: i.valor_centavos, method: i.forma, note: note(i.observacao) });
      return 'Feito: pagamento registrado.';
    }
    case 'registrar_devolucao': {
      const i = claudiaReturn.parse(input);
      const open = (await tx.query<{ id: string; status: string }>(
        `select id, status from public.order_returns where order_id = $1 and organization_id = $2 and status not in ('closed', 'canceled') limit 1`, [i.pedido_id, org])).rows[0];
      const id = open?.id ?? await openReturn(tx, org, { orderId: i.pedido_id, reason: i.motivo, notes: note(i.observacao) });
      if (!i.mercadoria_ja_voltou) return 'Feito: devolução aberta, aguardando a mercadoria voltar.';
      if (open?.status !== 'received') await advanceReturn(tx, org, { returnId: id, to: 'received', note: VIA });
      await advanceReturn(tx, org, { returnId: id, to: 'closed', outcome: i.destino, note: VIA });
      return i.destino === 'restocked' ? 'Feito: devolução recebida e mercadoria somada ao estoque.' : 'Feito: devolução recebida e encerrada.';
    }
    case 'criar_meta': {
      const i = claudiaCreateGoal.parse(input);
      const t = goalTarget(i.indicador, i.alvo);
      await createGoal(tx, org, {
        name: i.nome, metric: i.indicador, userId: i.vendedor_id ?? '', periodStart: i.inicio, periodEnd: i.fim,
        target: GOAL_METRICS[i.indicador].money ? (t / 100).toFixed(2).replace('.', ',') : String(t),
      });
      return 'Feito: meta criada (aparece em Equipe › Metas).';
    }
    case 'entrada_estoque': {
      const i = claudiaStockEntry.parse(input);
      await stockEntry(tx, org, { productId: i.produto_id, kind: i.tipo, quantity: i.quantidade, note: note(i.observacao) });
      return 'Feito: estoque atualizado.';
    }
  }
  if (isNinaTool(name)) return ninaWrite(tx, org, name, input);
  throw new DomainError('invalid', `Ação desconhecida: ${name}`);
}

// ---------------------------------------------------------------------
// Conversa guardada (uma ativa por pessoa e organização)
// ---------------------------------------------------------------------
export interface ClaudiaPendingAction { toolUseId: string; name: string; input: unknown; text: string | null }
export interface ClaudiaTimelineItem { role: 'user' | 'claudia' | 'action'; text: string; ok?: boolean; at: string }
export interface ClaudiaThread { id: string; messages: unknown[]; timeline: ClaudiaTimelineItem[]; pending: ClaudiaPendingAction[] | null }

export async function claudiaThread(tx: Tx, org: string): Promise<ClaudiaThread | null> {
  const r = (await tx.query(`select id, messages, timeline, pending from public.assistant_threads
     where organization_id = $1 and user_id = auth.uid() and archived_at is null order by updated_at desc limit 1`, [org])).rows[0];
  return r ? { id: r.id, messages: r.messages, timeline: r.timeline, pending: r.pending } : null;
}

export async function claudiaSave(tx: Tx, org: string, t: { id: string | null; messages: unknown[]; timeline: ClaudiaTimelineItem[]; pending: ClaudiaPendingAction[] | null }): Promise<string> {
  const args = [JSON.stringify(t.messages), JSON.stringify(t.timeline.slice(-200)), t.pending ? JSON.stringify(t.pending) : null];
  if (t.id) {
    const r = await tx.query(`update public.assistant_threads set messages = $1::jsonb, timeline = $2::jsonb, pending = $3::jsonb
       where id = $4 and organization_id = $5 and user_id = auth.uid()`, [...args, t.id, org]);
    if (r.rowCount) return t.id;
  }
  return (await tx.query<{ id: string }>(`insert into public.assistant_threads (organization_id, user_id, messages, timeline, pending)
     values ($4, auth.uid(), $1::jsonb, $2::jsonb, $3::jsonb) returning id`, [...args, org])).rows[0]!.id;
}

/** "Nova conversa": guarda a atual como arquivada. */
export async function claudiaArchive(tx: Tx, org: string): Promise<void> {
  await tx.query(`update public.assistant_threads set archived_at = now() where organization_id = $1 and user_id = auth.uid() and archived_at is null`, [org]);
}
