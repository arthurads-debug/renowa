/** Assistente de IA: entradas das ações que a IA propõe e executa. */
import { z } from 'zod';
import { GOAL_METRICS, PAYMENT_METHODS, type GoalMetric } from '@nutra/shared';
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
