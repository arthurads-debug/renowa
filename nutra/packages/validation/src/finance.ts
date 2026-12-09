/** Contas a receber, recebimentos, conciliação e contas a pagar (fase 7). */
import { z } from 'zod';
import { PAYABLE_CATEGORIES, PAYMENT_METHODS } from '@nutra/shared';
import { day, empty, opt } from './common';
import { uuid } from './organizations';
import { brl } from './commercial';

const page = { limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) };
export const receivableFilter = z.object({
  q: opt(z.string().trim().max(60)),
  bucket: z.enum(['all', 'delivered', 'in_route', 'overdue', 'partial', 'returning']).default('all'),
  ...page,
});
export const paymentFilter = z.object({
  from: opt(day), to: opt(day), method: opt(z.enum(PAYMENT_METHODS)),
  reconciled: z.enum(['all', 'yes', 'no']).default('all'),
  ...page,
});
export const reconcileInput = z.object({
  paymentId: uuid, reconciled: z.preprocess((v) => v === '1' || v === 'true' || v === true, z.boolean()), note: opt(z.string().trim().max(500)),
});
export const payableInput = z.object({
  description: z.string().trim().min(2).max(200), category: z.enum(PAYABLE_CATEGORIES), supplier: opt(z.string().trim().max(120)),
  amountCents: brl.refine((v) => v > 0, 'informe um valor'), dueDate: day, competenceDate: opt(day), notes: opt(z.string().trim().max(2000)),
});
/** Despesa lançada de uma vez: a conta e, se "já está paga", o pagamento (forma e data). */
export const expenseInput = payableInput.extend({
  paidNow: z.preprocess((v) => v === 'on' || v === '1' || v === 'true' || v === true, z.boolean()).default(false),
  method: z.preprocess(empty, z.enum(PAYMENT_METHODS).default('pix')), paidAt: opt(day),
});
export const payablePayInput = z.object({
  payableId: uuid, paidCents: opt(brl.refine((v) => v > 0, 'valor inválido')),
  method: z.preprocess(empty, z.enum(PAYMENT_METHODS).default('pix')), paidAt: opt(day),
});
export const payableFilter = z.object({
  status: z.enum(['open', 'overdue', 'paid', 'canceled', 'all']).default('open'),
  category: opt(z.enum(PAYABLE_CATEGORIES)), ...page,
});
