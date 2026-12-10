import { businessDate } from '@nutra/shared';

/**
 * Período dos painéis, vindo da URL: ?p=hoje|ontem|semana|mes|3m|6m|ano, ou ?de=&ate= (personalizado).
 * Datas AAAA-MM-DD no fuso do negócio. Sem nada na URL, abre em "Hoje".
 */
export const PERIOD_PRESETS = {
  hoje: 'Hoje', ontem: 'Ontem', semana: 'Esta semana', mes: 'Este mês',
  '3m': 'Últimos 3 meses', '6m': 'Últimos 6 meses', ano: 'Este ano',
} as const;
export type PeriodPreset = keyof typeof PERIOD_PRESETS;
export type PeriodKey = PeriodPreset | 'custom';
export interface Period { from: string; to: string; preset: PeriodKey }

const ok = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const parts = (d: string) => d.split('-').map(Number) as [number, number, number];
export const addDays = (d: string, n: number) => { const [y, m, dd] = parts(d); return iso(Date.UTC(y, m - 1, dd + n)); };
/** Mesmo dia N meses antes (dia limitado ao fim do mês: 31/05 - 3 meses = 28/02 ou 29/02). */
const minusMonths = (d: string, n: number) => {
  const [y, m, dd] = parts(d);
  const last = new Date(Date.UTC(y, m - 1 - n + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 - n, Math.min(dd, last)));
};

export function presetRange(p: PeriodPreset, today = businessDate()): { from: string; to: string } {
  switch (p) {
    case 'hoje': return { from: today, to: today };
    case 'ontem': { const y = addDays(today, -1); return { from: y, to: y }; }
    case 'semana': { const [y, m, d] = parts(today); const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; return { from: addDays(today, -dow), to: today }; }
    case 'mes': return { from: `${today.slice(0, 8)}01`, to: today };
    case '3m': return { from: addDays(minusMonths(today, 3), 1), to: today };
    case '6m': return { from: addDays(minusMonths(today, 6), 1), to: today };
    case 'ano': return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
}

/** Sem nada na URL, todas as telas abrem em "Hoje" (pedido do usuário em 10/12/2026). */
export function periodFrom(sp: { p?: string; de?: string; ate?: string }, fallback: PeriodPreset = 'hoje'): Period {
  if (sp.p && sp.p in PERIOD_PRESETS) return { ...presetRange(sp.p as PeriodPreset), preset: sp.p as PeriodPreset };
  const de = ok(sp.de), ate = ok(sp.ate);
  if (de || ate) {
    const to = ate ?? businessDate();
    const from = de ?? to;
    return from <= to ? { from, to, preset: 'custom' } : { from: to, to: from, preset: 'custom' };
  }
  return { ...presetRange(fallback), preset: fallback };
}

/** "Este mês", "Ontem"… ou "de 01/10 a 15/10" no personalizado. */
export const periodName = (p: Period) => (p.preset === 'custom' ? `de ${brDate(p.from)} a ${brDate(p.to)}` : PERIOD_PRESETS[p.preset]);

/**
 * Série diária agrupada para caber no gráfico: até 62 dias, por dia; até 186, por semana (começa na segunda);
 * acima disso, por mês. Soma os campos numéricos indicados.
 */
export function groupSeries<K extends string>(series: ({ day: string | Date } & Record<K, number>)[], keys: readonly K[]) {
  const days = series.map((s) => ({ ...s, day: isoDay(s.day) }));
  const mode = days.length <= 62 ? 'day' : days.length <= 186 ? 'week' : 'month';
  const out: ({ key: string; label: string } & Record<K, number>)[] = [];
  for (const s of days) {
    let key = s.day;
    if (mode === 'week') { const [y, m, d] = parts(s.day); key = addDays(s.day, -((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7)); }
    if (mode === 'month') key = s.day.slice(0, 7);
    let row = out.at(-1);
    if (!row || row.key !== key) {
      const label = mode === 'month'
        ? new Intl.DateTimeFormat('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${key}-01T12:00:00Z`)).replace('.', '')
        : brDate(key).slice(0, 5);
      row = { key, label, ...Object.fromEntries(keys.map((k) => [k, 0])) } as { key: string; label: string } & Record<K, number>;
      out.push(row);
    }
    for (const k of keys) (row as Record<K, number>)[k] += s[k];
  }
  return { mode, rows: out } as const;
}
export const SERIES_MODE = { day: 'por dia', week: 'por semana', month: 'por mês' } as const;

/** Colunas `date` chegam do driver como Date à meia-noite local; strings ISO são usadas como estão. */
export const isoDay = (d: string | Date) => typeof d === 'string' ? d.slice(0, 10)
  : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const brDate = (d: string | Date) => isoDay(d).split('-').reverse().join('/');
