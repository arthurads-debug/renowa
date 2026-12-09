/** Ajudantes internos usados por vários módulos (não são exportados pelo pacote). */
import { z } from 'zod';

export const empty = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
export const opt = <T extends z.ZodTypeAny>(s: T) => z.preprocess(empty, s.optional());
export const digits = (v: unknown) => (typeof v === 'string' ? v.replace(/\D/g, '') : v);
export const datetimeLocal = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, 'data inválida');
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data inválida');
