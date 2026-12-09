/** Assistente de IA: entradas das ações que a IA propõe e executa. */
import { z } from 'zod';
import { GOAL_METRICS, PAYABLE_CATEGORIES, PAYMENT_METHODS, type GoalMetric } from '@nutra/shared';
import { day, empty, opt } from './common';
import { uuid } from './organizations';
import { RETURN_OUTCOMES, RETURN_REASONS } from './logistics';
import { STOCK_ENTRY_KINDS } from './inventory';

// Nina (assistente): entradas das ações que a IA pede (validadas antes de propor e de executar)
export const CLAUDIA_AXES = { comercial: 'commercial', logistica: 'logistics', financeiro: 'financial' } as const;
export const claudiaSearchOrders = z.object({
  cliente: opt(z.string().trim().max(60)), numero: z.coerce.number().int().min(1).max(99999999).optional(),
});
export const claudiaOrderRef = z.object({ pedido_id: uuid });
export const claudiaCustomerSearch = z.object({ busca: z.string().trim().min(2).max(100) });
export const claudiaStockSearch = z.object({ produto: opt(z.string().trim().max(80)) });
export const claudiaTransition = z.object({
  pedido_id: uuid, eixo: z.enum(['comercial', 'logistica', 'financeiro']), nova_situacao: z.string().trim().min(2).max(40),
  motivo: opt(z.string().trim().max(500)),
});
export const claudiaPayment = z.object({
  pedido_id: uuid, valor_centavos: z.coerce.number().int().min(1).max(100_000_000),
  forma: z.preprocess(empty, z.enum(PAYMENT_METHODS).default('pix')), observacao: opt(z.string().trim().max(500)),
});
export const claudiaReturn = z.object({
  pedido_id: uuid, motivo: z.enum(RETURN_REASONS), destino: z.enum(RETURN_OUTCOMES).optional(),
  mercadoria_ja_voltou: z.boolean().default(false), observacao: opt(z.string().trim().max(500)),
}).refine((r) => !r.mercadoria_ja_voltou || r.destino, { message: 'informe o destino da mercadoria', path: ['destino'] });
export const claudiaStockEntry = z.object({
  produto_id: uuid, tipo: z.enum(STOCK_ENTRY_KINDS), quantidade: z.coerce.number().int().min(-1000000).max(1000000),
  observacao: opt(z.string().trim().max(500)),
});
export const claudiaGoals = z.object({ periodo: z.enum(['hoje', 'atuais', 'todas']).default('hoje') });
export const claudiaCreateGoal = z.object({
  nome: z.string().trim().min(2).max(120),
  indicador: z.enum(Object.keys(GOAL_METRICS) as [GoalMetric, ...GoalMetric[]]),
  alvo: z.number().positive().max(1_000_000_000),
  inicio: day, fim: day,
  vendedor_id: opt(uuid),
}).refine((g) => g.fim >= g.inicio, { message: 'o fim deve ser depois do início', path: ['fim'] })
  .refine((g) => GOAL_METRICS[g.indicador].money || Number.isInteger(g.alvo), { message: 'quantidade de pedidos deve ser um número inteiro', path: ['alvo'] });
export const claudiaArea = z.object({
  area: z.string().trim().min(2).max(40),
  de: opt(day), ate: opt(day),
  agrupar: z.enum(['day', 'seller', 'product']).default('day'),
});
export const claudiaMessage = z.string().trim().min(1, 'escreva uma mensagem').max(4000);

// ---------------------------------------------------------------------
// Nina: ações novas (financeiro, tarefas e CRM, clientes e pedidos, equipe). Valores em reais vêm como número (150.5 = R$ 150,50).
// ---------------------------------------------------------------------
const reais = z.coerce.number().min(0).max(10_000_000);
const text = (max: number) => opt(z.string().trim().max(max));
const metric = z.enum(Object.keys(GOAL_METRICS) as [GoalMetric, ...GoalMetric[]]);
export const ninaTasks = z.object({ escopo: z.enum(['minhas', 'todas']).default('minhas'), situacao: z.enum(['open', 'done', 'canceled']).default('open') });
export const ninaProducts = z.object({ busca: text(80) });
export const ninaExpense = z.object({
  descricao: z.string().trim().min(2).max(200), categoria: z.enum(PAYABLE_CATEGORIES), valor: reais.refine((v) => v > 0, 'informe o valor'),
  vencimento: opt(day), ja_paga: z.boolean().default(false), forma: z.preprocess(empty, z.enum(PAYMENT_METHODS).default('pix')),
  pago_em: opt(day), fornecedor: text(120), observacao: text(2000),
});
export const ninaPayExpense = z.object({ despesa_id: uuid, valor: reais.optional(), forma: z.preprocess(empty, z.enum(PAYMENT_METHODS).default('pix')), pago_em: opt(day) });
export const ninaExpenseRef = z.object({ despesa_id: uuid });
export const ninaTask = z.object({
  titulo: z.string().trim().min(2).max(200), descricao: text(4000), prioridade: z.enum(['low', 'normal', 'high']).default('normal'),
  prazo: opt(z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, 'prazo no formato AAAA-MM-DD ou AAAA-MM-DDTHH:MM')),
  responsavel_id: opt(uuid), cliente_id: opt(uuid), pedido_id: opt(uuid),
});
export const ninaTaskStatus = z.object({ tarefa_id: uuid, situacao: z.enum(['done', 'canceled', 'open']).default('done') });
export const ninaMoveDeal = z.object({ negocio_id: uuid, etapa_id: uuid });
export const ninaDeal = z.object({
  funil_id: uuid, etapa_id: uuid, titulo: z.string().trim().min(2).max(160), valor: reais.default(0), cliente_id: opt(uuid), responsavel_id: opt(uuid),
});
export const ninaCustomer = z.object({
  nome: z.string().trim().min(2).max(160), telefone: text(30), email: text(254), observacoes: text(4000),
});
export const ninaCustomerUpdate = z.object({
  cliente_id: uuid, nome: opt(z.string().trim().min(2).max(160)), telefone: text(30), email: text(254),
  observacoes: text(4000), acrescentar_observacao: text(1000),
});
export const ninaOrder = z.object({
  cliente_id: uuid,
  itens: z.array(z.object({ produto_id: opt(uuid), kit_id: opt(uuid), quantidade: z.coerce.number().int().min(1).max(1000) })
    .refine((i) => Boolean(i.produto_id) !== Boolean(i.kit_id), 'cada item tem produto_id ou kit_id')).min(1).max(50),
  desconto: reais.default(0), frete: reais.default(0), observacao: text(4000), confirmar: z.boolean().default(false),
});
export const ninaTeamTargets = z.object({
  meta_do_dia: reais.optional(), indicador_dia: metric.optional(),
  meta_da_semana: reais.optional(), indicador_semana: metric.optional(),
  meta_do_mes: reais.optional(), indicador_mes: metric.optional(),
});
export const ninaSellerTargets = z.object({
  vendedor_id: uuid, indicador: metric.default('orders_confirmed_cents'),
  diaria: reais.optional(), semanal: reais.optional(), mensal: reais.optional(),
});
export const ninaAward = z.object({ vendedor_id: uuid, titulo: z.string().trim().min(2).max(160), descricao: text(2000), valor: reais.optional() });
