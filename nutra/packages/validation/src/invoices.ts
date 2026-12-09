/** Notas fiscais e dados fiscais da empresa para a Focus NFe. */
import { z } from 'zod';
import { day, digits, empty, opt } from './common';
import { uuid } from './organizations';
import { brl } from './commercial';

export const invoiceInput = z.object({
  orderId: uuid,
  number: z.coerce.number().int().min(1, 'número inválido').max(999_999_999),
  series: z.preprocess(empty, z.coerce.number().int().min(0).max(999).default(1)),
  accessKey: opt(z.preprocess(digits, z.string().length(44, 'a chave de acesso tem 44 números'))),
  issuedOn: day,
  amountCents: opt(brl.refine((v) => v > 0, 'valor inválido')),
  pdfUrl: opt(z.string().trim().url('link inválido').max(500).refine((v) => v.startsWith('https://'), 'use um link https://')),
});
export const invoiceCancelInput = z.object({ invoiceId: uuid, reason: z.string().trim().min(15, 'explique o motivo (mínimo de 15 caracteres)').max(255) });

// Notas fiscais pela Focus NFe: dados fiscais da empresa (definidos com o contador)
export const fiscalSettingsInput = z.object({
  cnpj: z.preprocess(digits, z.string().length(14, 'o CNPJ tem 14 números')),
  state: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'UF inválida'),
  operation_nature: z.string().trim().min(2, 'informe a natureza da operação').max(60),
  ncm: z.preprocess(digits, z.string().length(8, 'o NCM tem 8 números')),
  cfop_internal: z.preprocess(digits, z.string().regex(/^5\d{3}$/, 'CFOP dentro do estado começa com 5 (ex.: 5102)')),
  cfop_interstate: z.preprocess(digits, z.string().regex(/^6\d{3}$/, 'CFOP para outro estado começa com 6 (ex.: 6102)')),
  icms_csosn: z.enum(['102', '103', '300', '400'], { message: 'CSOSN inválido' }),
  icms_origin: z.coerce.number().int().min(0).max(8),
  pis_cst: z.preprocess(digits, z.string().regex(/^\d{2}$/, 'CST do PIS tem 2 números')),
  cofins_cst: z.preprocess(digits, z.string().regex(/^\d{2}$/, 'CST da COFINS tem 2 números')),
  unit: z.string().trim().toUpperCase().regex(/^[A-Z]{1,6}$/, 'unidade inválida (ex.: UN)'),
  buyer_presence: z.coerce.number().int().refine((v) => [1, 2, 3, 4, 9].includes(v), 'presença inválida'),
  payment_code: z.enum(['01', '03', '04', '15', '17', '20', '99']),
  send_email: z.preprocess((v) => v === 'on' || v === true || v === 'true', z.boolean()),
});
export type FiscalSettingsInput = z.infer<typeof fiscalSettingsInput>;
export const nfeCancelInput = z.object({ emissionId: uuid, reason: z.string().trim().min(15, 'explique o motivo (mínimo de 15 caracteres)').max(255) });
