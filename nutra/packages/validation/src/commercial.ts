/** Clientes, produtos e kits, pedidos, CRM, tarefas, metas, premiações, comissões e relatórios (fases 2, 8 e 9). */
import { z } from 'zod';
import { GOAL_METRICS, PAYMENT_METHODS, parseBRL, type GoalMetric } from '@nutra/shared';
import { creativeKey, datetimeLocal, day, digits, empty, opt } from './common';
import { uuid } from './organizations';

/** Valor em reais digitado ("1.234,56") → centavos inteiros. */
export const brl = z.preprocess((v) => (v === null || v === undefined || v === '' ? 0 : v), z.union([z.number(), z.string()]))
  .transform((v, ctx) => {
    try { return typeof v === 'number' ? (Number.isSafeInteger(v) ? v : (() => { throw new Error(); })()) : parseBRL(v); }
    catch { ctx.addIssue({ code: 'custom', message: 'valor inválido' }); return z.NEVER; }
  })
  .refine((v) => v >= 0, 'não pode ser negativo');

export const phoneBR = z.preprocess(digits, z.string().regex(/^[0-9]{10,13}$/, 'telefone com DDD (10 a 13 dígitos)'))
  .transform((v) => (v.length <= 11 ? `+55${v}` : `+${v}`));
export const cpf = z.preprocess(digits, z.string().length(11, 'CPF com 11 dígitos')).refine(isValidCpf, 'CPF inválido');

export function isValidCpf(v: string): boolean {
  if (!/^\d{11}$/.test(v) || /^(\d)\1{10}$/.test(v)) return false;
  const d = v.split('').map(Number);
  const dv = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += d[i]! * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === d[9] && dv(10) === d[10];
}

export const customerInput = z.object({
  name: z.string().trim().min(2).max(160),
  phone: opt(phoneBR),
  email: opt(z.string().trim().toLowerCase().email().max(254)),
  notes: opt(z.string().trim().max(4000)),
  tags: z.preprocess((v) => (typeof v === 'string' ? v.split(',').map((t) => t.trim()).filter(Boolean) : v ?? []), z.array(z.string().max(40)).max(20)),
});
export const customerPrivateInput = z.object({
  cpf: opt(cpf),
  birthDate: opt(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
});
export const addressInput = z.object({
  label: z.preprocess(empty, z.string().trim().max(40).default('Principal')),
  zip: z.preprocess(digits, z.string().length(8, 'CEP com 8 dígitos')),
  street: z.string().trim().min(2).max(200),
  number: z.string().trim().min(1).max(20),
  complement: opt(z.string().trim().max(120)),
  district: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(120),
  state: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'UF com 2 letras'),
});
export const customerFilter = z.object({ q: opt(z.string().trim().max(100)), limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) });

const sku = z.string().trim().regex(/^[A-Za-z0-9._-]{1,40}$/, 'SKU: letras, números, ponto, hífen ou sublinhado');
export const productInput = z.object({
  sku, name: z.string().trim().min(2).max(160), description: opt(z.string().trim().max(4000)),
  priceCents: brl, costCents: brl,
  weightGrams: opt(z.coerce.number().int().min(0).max(100000)),
  active: z.preprocess((v) => v === true || v === 'on' || v === 'true', z.boolean()),
});
export const kitInput = z.object({
  sku, name: z.string().trim().min(2).max(160), description: opt(z.string().trim().max(4000)), priceCents: brl,
  active: z.preprocess((v) => v === true || v === 'on' || v === 'true', z.boolean()),
  items: z.array(z.object({ productId: uuid, quantity: z.coerce.number().int().min(1).max(1000) })).min(1, 'o kit precisa de ao menos um produto').max(50),
});

export const orderInput = z.object({
  customerId: uuid,
  items: z.array(z.object({ productId: opt(uuid), kitId: opt(uuid), quantity: z.coerce.number().int().min(1).max(1000) })
    .refine((i) => Boolean(i.productId) !== Boolean(i.kitId), 'escolha um produto ou um kit')).min(1, 'adicione ao menos um item').max(100),
  discountCents: brl, shippingCents: brl,
  notes: opt(z.string().trim().max(4000)),
  addressId: opt(uuid), dealId: opt(uuid), sellerId: opt(uuid), conversationId: opt(uuid),
});
export const orderTransitionInput = z.object({
  orderId: uuid, axis: z.enum(['commercial', 'logistics', 'financial']), to: z.string().min(2).max(40), note: opt(z.string().trim().max(1000)),
});
export const orderReceiveInput = z.object({
  orderId: uuid, amountCents: brl.refine((v) => v > 0, 'informe um valor'), note: opt(z.string().trim().max(1000)),
  method: z.preprocess(empty, z.enum(PAYMENT_METHODS).default('pix')),
  paidAt: opt(z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, 'data inválida')),
});
/** Custo do frete pago pela empresa; vazio = ainda não informado. */
export const orderFreightInput = z.object({
  orderId: uuid, freightCents: z.preprocess((v) => (v === undefined || v === null || String(v).trim() === '' ? null : v), z.union([z.null(), brl])),
});
export const orderFilter = z.object({
  q: opt(z.string().trim().max(60)),
  commercial: opt(z.enum(['draft', 'confirmed', 'canceled'])),
  logistics: opt(z.string().max(40)), financial: opt(z.string().max(40)),
  mine: z.preprocess((v) => v === '1' || v === true, z.boolean()).default(false),
  customerId: opt(uuid),
  limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0),
});

export const pipelineInput = z.object({ name: z.string().trim().min(2).max(80) });
export const stageInput = z.object({ pipelineId: uuid, name: z.string().trim().min(1).max(60), kind: z.enum(['open', 'won', 'lost']).default('open') });
export const dealInput = z.object({
  pipelineId: uuid, stageId: uuid, title: z.string().trim().min(2).max(160), valueCents: brl,
  customerId: opt(uuid), ownerId: opt(uuid),
});
export const moveDealInput = z.object({ dealId: uuid, stageId: uuid });

export const taskInput = z.object({
  title: z.string().trim().min(2).max(200), description: opt(z.string().trim().max(4000)),
  priority: z.enum(['low', 'normal', 'high']).default('normal'),
  dueAt: opt(datetimeLocal), assigneeId: opt(uuid),
  customerId: opt(uuid), orderId: opt(uuid), dealId: opt(uuid),
});
export const taskStatusInput = z.object({ taskId: uuid, status: z.enum(['open', 'done', 'canceled']) });

export const periodInput = z.object({ from: day, to: day }).refine((p) => p.to >= p.from, 'o fim deve ser depois do início');
export const goalInput = z.object({
  name: z.string().trim().min(2).max(120),
  metric: z.enum(Object.keys(GOAL_METRICS) as [GoalMetric, ...GoalMetric[]]),
  userId: opt(uuid), periodStart: day, periodEnd: day,
  target: z.string().trim().min(1),
  recurrence: z.enum(['none', 'daily']).default('none'),
}).refine((g) => g.periodEnd >= g.periodStart, { message: 'o fim deve ser depois do início', path: ['periodEnd'] })
  .transform((g, ctx) => {
    let target: number;
    try { target = GOAL_METRICS[g.metric].money ? parseBRL(g.target) : Number(g.target.replace(/\D/g, '')); } catch { target = NaN; }
    if (!Number.isSafeInteger(target) || target <= 0) { ctx.addIssue({ code: 'custom', message: 'alvo inválido', path: ['target'] }); return z.NEVER; }
    return { ...g, target };
  });
export const awardInput = z.object({
  userId: uuid, goalId: opt(uuid), title: z.string().trim().min(2).max(160), description: opt(z.string().trim().max(2000)),
  valueCents: opt(brl),
});
/** Metas do vendedor: diária, semanal e mensal no mesmo indicador. Campo vazio = sem meta naquele período. */
export const sellerTargetsInput = z.object({
  userId: uuid,
  metric: z.enum(Object.keys(GOAL_METRICS) as [GoalMetric, ...GoalMetric[]]).default('orders_confirmed_cents'),
  day: z.string().trim().max(30).optional(), week: z.string().trim().max(30).optional(), month: z.string().trim().max(30).optional(),
}).transform((g, ctx) => {
  const parse = (v: string | undefined, path: string): number | null => {
    if (!v) return null;
    let t: number;
    try { t = GOAL_METRICS[g.metric].money ? parseBRL(v) : Number(v.replace(/\D/g, '')); } catch { t = NaN; }
    if (!Number.isSafeInteger(t) || t < 0) { ctx.addIssue({ code: 'custom', message: 'valor inválido', path: [path] }); return null; }
    return t === 0 ? null : t;
  };
  return { userId: g.userId, metric: g.metric, day: parse(g.day, 'day'), week: parse(g.week, 'week'), month: parse(g.month, 'month') };
});
/**
 * Metas da equipe que se repetem (aparecem no modo TV): do dia, da semana e do mês, cada uma com o seu indicador.
 * Campo vazio = sem meta naquele ritmo.
 */
const goalMetric = z.enum(Object.keys(GOAL_METRICS) as [GoalMetric, ...GoalMetric[]]);
export const teamTargetsInput = z.object({
  dailyMetric: goalMetric.default('orders_confirmed_count'), daily: z.string().trim().max(30).optional(),
  weeklyMetric: goalMetric.default('orders_confirmed_count'), weekly: z.string().trim().max(30).optional(),
  monthlyMetric: goalMetric.default('orders_confirmed_cents'), monthly: z.string().trim().max(30).optional(),
}).transform((g, ctx) => {
  const parse = (metric: GoalMetric, v: string | undefined, path: string): number | null => {
    if (!v) return null;
    // texto sem número não pode virar "sem meta" (apagaria a meta)
    if (!/\d/.test(v)) { ctx.addIssue({ code: 'custom', message: 'valor inválido', path: [path] }); return null; }
    let t: number;
    try { t = GOAL_METRICS[metric].money ? parseBRL(v) : Number(v.replace(/\D/g, '')); } catch { t = NaN; }
    if (!Number.isSafeInteger(t) || t < 0) { ctx.addIssue({ code: 'custom', message: 'valor inválido', path: [path] }); return null; }
    return t === 0 ? null : t;
  };
  return (['daily', 'weekly', 'monthly'] as const).map((r) => ({ recurrence: r, metric: g[`${r}Metric`], target: parse(g[`${r}Metric`], g[r], r) }));
});
/** Faixa de faturamento (placa): ao atingir o valor, o vendedor conquista a faixa e o prêmio. */
export const revenueTierInput = z.object({
  name: z.string().trim().min(2).max(80),
  threshold: brl.refine((v) => v > 0, 'informe um valor maior que zero'),
  reward: opt(z.string().trim().max(300)),
  scope: z.enum(['month', 'all']).default('all'),
  metric: z.enum(['orders_confirmed_cents', 'orders_received_cents']).default('orders_received_cents'),
});
export const commissionPlanInput = z.object({ name: z.string().trim().min(2).max(120), userId: opt(uuid) });
export const commissionVersionInput = z.object({
  planId: uuid, effectiveFrom: day,
  ratePercent: z.string().trim().regex(/^\d{1,3}([.,]\d{1,2})?$/, 'percentual inválido').transform((v) => Math.round(Number(v.replace(',', '.')) * 100))
    .refine((bp) => bp >= 0 && bp <= 10000, 'entre 0% e 100%'),
});
export const reportInput = z.object({ from: day, to: day, group: z.enum(['day', 'seller', 'product']).default('day') })
  .refine((p) => p.to >= p.from, 'o fim deve ser depois do início');

export const orderCancelInput = z.object({ orderId: uuid, reason: z.string().trim().min(3, 'escreva o motivo').max(255) });
export const orderPaymentMethodInput = z.object({ orderId: uuid, method: opt(z.enum(PAYMENT_METHODS)) });

/** Alterar o valor de um pedido: venda (entra na conta), taxa do cartão (não entra) e motivo. */
export const orderValueInput = z.object({
  orderId: uuid, totalCents: brl.refine((v) => v > 0, 'informe o valor da venda'), cardFeeCents: brl,
  reason: z.string().trim().min(3, 'escreva o motivo').max(255),
});

/** Lançamento rápido de pedido pela vendedora: cliente, endereço e itens numa tela só. */
export const quickOrderInput = z.object({
  /** Preenchido = edita este rascunho em vez de criar outro pedido. */
  orderId: opt(uuid),
  name: z.string().trim().min(2, 'nome do cliente').max(160),
  phone: phoneBR,
  cpf: opt(cpf),
  zip: z.preprocess(digits, z.string().length(8, 'CEP com 8 dígitos')),
  street: z.string().trim().min(2, 'rua').max(200),
  number: z.string().trim().min(1, 'número').max(20),
  complement: opt(z.string().trim().max(120)),
  district: z.string().trim().min(2, 'bairro').max(120),
  city: z.string().trim().min(2, 'cidade').max(120),
  state: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'UF com 2 letras'),
  items: z.array(z.object({ productId: opt(uuid), kitId: opt(uuid), quantity: z.coerce.number().int().min(1).max(1000) })
    .refine((i) => Boolean(i.productId) !== Boolean(i.kitId), 'escolha um produto ou um kit')).min(1, 'adicione ao menos um item').max(30),
  discountCents: brl, shippingCents: brl,
  /** Valor fechado com o cliente: o servidor acha o desconto (ou acréscimo) sobre a tabela. */
  agreedCents: opt(brl),
  /** Quanto o cliente paga no cartão, já com a taxa do parcelamento (vazio = sem taxa). */
  cardTotalCents: opt(brl),
  /** Forma de pagamento combinada (controle; a recebida é escolhida no recebimento). */
  paymentMethod: opt(z.enum(PAYMENT_METHODS)),
  /** Criativo que trouxe o cliente. Vazio na edição do rascunho tira a escolha. */
  creative: creativeKey,
  notes: opt(z.string().trim().max(4000)),
  confirm: z.preprocess((v) => v === undefined || v === null || v === '' ? true : v === true || v === 'on' || v === 'true' || v === '1', z.boolean()),
});

/** Salário fixo e ferramentas em R$ por mês; impostos em % (guardado em pontos-base). Vazio = apagar o valor daquele mês. */
export const costSettingInput = z.object({ kind: z.enum(['salary', 'tools', 'tax']), value: z.preprocess((v) => (String(v ?? '').replace('%', '').trim() === '' ? null : String(v).replace('%', '').trim()), z.union([z.null(), brl])),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mês inválido') })
  .refine((v) => v.kind !== 'tax' || v.value === null || v.value <= 10000, { message: 'o imposto não pode passar de 100%', path: ['value'] });
