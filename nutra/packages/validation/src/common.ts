/** Ajudantes internos usados por vários módulos (não são exportados pelo pacote). */
import { z } from 'zod';

export const empty = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
export const opt = <T extends z.ZodTypeAny>(s: T) => z.preprocess(empty, s.optional());
export const digits = (v: unknown) => (typeof v === 'string' ? v.replace(/\D/g, '') : v);
export const datetimeLocal = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, 'data inválida');
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data inválida');
/** Criativo escolhido na lista: 'ad:<id do anúncio>' ou 'code:<id do criativo>'; vazio = nenhum. */
export const creativeKey = z.preprocess((v) => (v === '' || v === null ? undefined : v), z.string().regex(/^(ad:[A-Za-z0-9_.:-]{1,80}|code:[0-9a-f-]{36})$/, 'criativo inválido').optional());
