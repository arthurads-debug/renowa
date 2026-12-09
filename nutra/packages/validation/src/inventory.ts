/** Estoque: entradas, perdas e ajustes. */
import { z } from 'zod';
import { day, opt } from './common';
import { uuid } from './organizations';
import { brl } from './commercial';

export const STOCK_ENTRY_KINDS = ['purchase', 'loss', 'adjustment'] as const;
const qtyInt = z.coerce.number().int();
export const stockCountInput = z.object({ productId: uuid, quantity: qtyInt.min(0).max(1000000), note: opt(z.string().trim().max(500)) });
export const stockEntryInput = z.object({
  productId: uuid, kind: z.enum(STOCK_ENTRY_KINDS), quantity: qtyInt.min(-1000000).max(1000000).refine((v) => v !== 0, 'informe uma quantidade'),
  unitCostCents: z.preprocess((v) => (v === '' || v === null || v === undefined ? undefined : v), brl.optional()),
  note: opt(z.string().trim().max(500)),
}).refine((e) => e.kind === 'adjustment' || e.quantity > 0, { message: 'a quantidade deve ser positiva', path: ['quantity'] });
export const stockSettingsInput = z.object({
  productId: uuid, minQuantity: opt(qtyInt.min(0).max(1000000)), leadDays: qtyInt.min(0).max(180),
});
export const stockReportInput = z.object({ from: day, to: day }).refine((p) => p.to >= p.from, 'o fim deve ser depois do início');
