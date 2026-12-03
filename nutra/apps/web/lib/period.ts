import { businessDate } from '@nutra/shared';

/** Período vindo da URL (?de=&ate=), com padrão "mês atual até hoje" no fuso do negócio. */
export function periodFrom(sp: { de?: string; ate?: string }) {
  const today = businessDate();
  const ok = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const to = ok(sp.ate) ?? today;
  const from = ok(sp.de) ?? `${today.slice(0, 8)}01`;
  return from <= to ? { from, to } : { from: to, to };
}
/** Colunas `date` chegam do driver como Date à meia-noite local; strings ISO são usadas como estão. */
export const isoDay = (d: string | Date) => typeof d === 'string' ? d.slice(0, 10)
  : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const brDate = (d: string | Date) => isoDay(d).split('-').reverse().join('/');
