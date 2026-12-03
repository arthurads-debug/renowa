import { z } from 'zod';
import { GOAL_METRICS, ROLE_KEYS, parseBRL, type GoalMetric, type RoleKey } from '@nutra/shared';

export const slug = z.string().trim().toLowerCase().min(2).max(60).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'use letras minúsculas, números e hífens');
export const uuid = z.string().uuid();
export const roleKey = z.enum(ROLE_KEYS as [RoleKey, ...RoleKey[]]);

export const createOrganizationInput = z.object({
  name: z.string().trim().min(2).max(120),
  slug,
});
export const updateOrganizationInput = z.object({
  name: z.string().trim().min(2).max(120),
  timezone: z.string().refine((tz) => { try { new Intl.DateTimeFormat('pt-BR', { timeZone: tz }); return true; } catch { return false; } }, 'fuso inválido'),
});
export const createOperationInput = z.object({ name: z.string().trim().min(2).max(120), slug });
export const addMemberInput = z.object({ email: z.string().trim().email().max(254), role: roleKey });
export const changeRoleInput = z.object({ membershipId: uuid, role: roleKey });
export const memberStatusInput = z.object({ membershipId: uuid, status: z.enum(['active', 'suspended']) });
export const auditFilter = z.object({
  entityType: z.string().max(60).optional(),
  action: z.string().max(80).optional(),
  actorUserId: uuid.optional(),
  before: z.coerce.number().int().positive().optional(),   // cursor = id
  limit: z.coerce.number().int().min(1).max(200).default(50),
});


// ---------------------------------------------------------------------
// Fases 2, 8 e 9
// ---------------------------------------------------------------------

const empty = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const opt = <T extends z.ZodTypeAny>(s: T) => z.preprocess(empty, s.optional());
const digits = (v: unknown) => (typeof v === 'string' ? v.replace(/\D/g, '') : v);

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
  addressId: opt(uuid), dealId: opt(uuid), sellerId: opt(uuid),
});
export const orderTransitionInput = z.object({
  orderId: uuid, axis: z.enum(['commercial', 'logistics', 'financial']), to: z.string().min(2).max(40), note: opt(z.string().trim().max(1000)),
});
export const orderReceiveInput = z.object({ orderId: uuid, amountCents: brl.refine((v) => v > 0, 'informe um valor'), note: opt(z.string().trim().max(1000)) });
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

const datetimeLocal = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, 'data inválida');
export const taskInput = z.object({
  title: z.string().trim().min(2).max(200), description: opt(z.string().trim().max(4000)),
  priority: z.enum(['low', 'normal', 'high']).default('normal'),
  dueAt: opt(datetimeLocal), assigneeId: opt(uuid),
  customerId: opt(uuid), orderId: opt(uuid), dealId: opt(uuid),
});
export const taskStatusInput = z.object({ taskId: uuid, status: z.enum(['open', 'done', 'canceled']) });

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data inválida');
export const periodInput = z.object({ from: day, to: day }).refine((p) => p.to >= p.from, 'o fim deve ser depois do início');
export const goalInput = z.object({
  name: z.string().trim().min(2).max(120),
  metric: z.enum(Object.keys(GOAL_METRICS) as [GoalMetric, ...GoalMetric[]]),
  userId: opt(uuid), periodStart: day, periodEnd: day,
  target: z.string().trim().min(1),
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
export const commissionPlanInput = z.object({ name: z.string().trim().min(2).max(120), userId: opt(uuid) });
export const commissionVersionInput = z.object({
  planId: uuid, effectiveFrom: day,
  ratePercent: z.string().trim().regex(/^\d{1,3}([.,]\d{1,2})?$/, 'percentual inválido').transform((v) => Math.round(Number(v.replace(',', '.')) * 100))
    .refine((bp) => bp >= 0 && bp <= 10000, 'entre 0% e 100%'),
});
export const reportInput = z.object({ from: day, to: day, group: z.enum(['day', 'seller', 'product']).default('day') })
  .refine((p) => p.to >= p.from, 'o fim deve ser depois do início');

export { z };
