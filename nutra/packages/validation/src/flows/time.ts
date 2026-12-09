/**
 * Hora local no fuso da organização (sem biblioteca: Intl do próprio Node/navegador).
 * Usado pelo motor, pelo simulador (com relógio virtual) e pelo agendamento.
 */
export interface LocalParts { year: number; month: number; day: number; hour: number; minute: number; weekday: number; date: string; time: string }

const fmtCache = new Map<string, Intl.DateTimeFormat>();
const fmt = (tz: string) => {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
    fmtCache.set(tz, f);
  }
  return f;
};
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const pad = (n: number) => String(n).padStart(2, '0');

export function localParts(ms: number, tz = 'America/Belem'): LocalParts {
  let parts: Intl.DateTimeFormatPart[];
  try { parts = fmt(tz).formatToParts(new Date(ms)); } catch { parts = fmt('America/Belem').formatToParts(new Date(ms)); }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '0';
  const year = Number(get('year')); const month = Number(get('month')); const day = Number(get('day'));
  const hour = Number(get('hour')) % 24; const minute = Number(get('minute'));
  return { year, month, day, hour, minute, weekday: WD[get('weekday')] ?? 0, date: `${year}-${pad(month)}-${pad(day)}`, time: `${pad(hour)}:${pad(minute)}` };
}

/** Instante UTC de uma data/hora local no fuso. */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, tz = 'America/Belem'): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const p = localParts(guess, tz);
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - guess;
  const first = guess - offset;
  const q = localParts(first, tz);
  const offset2 = Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute) - first;
  return guess - offset2;
}

export const WEEKDAY_PT = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'] as const;
export const greetingFor = (hour: number) => (hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite');

/** Dentro do expediente? (`schedule` por dia da semana, feriados em AAAA-MM-DD) */
export function isOpen(ms: number, tz: string, schedule: { day: number; start: string; end: string }[], holidays: string[] = []): boolean {
  const p = localParts(ms, tz);
  if (holidays.includes(p.date)) return false;
  return schedule.some((s) => s.day === p.weekday && p.time >= s.start && p.time < s.end);
}

/** Próximo disparo do gatilho de agendamento depois de `fromMs`. */
export function nextScheduleRun(c: { every: 'hour' | 'day' | 'weekdays' | 'week'; time: string; weekday: number; timezone: string }, fromMs: number): number {
  if (c.every === 'hour') return (Math.floor(fromMs / 3_600_000) + 1) * 3_600_000;
  const [hh, mm] = c.time.split(':').map(Number) as [number, number];
  const base = localParts(fromMs, c.timezone);
  for (let i = 0; i < 9; i++) {
    const d = new Date(Date.UTC(base.year, base.month - 1, base.day + i));
    const at = zonedToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hh, mm, c.timezone);
    if (at <= fromMs) continue;
    const wd = d.getUTCDay();
    if (c.every === 'weekdays' && (wd === 0 || wd === 6)) continue;
    if (c.every === 'week' && wd !== c.weekday) continue;
    return at;
  }
  return fromMs + 86_400_000;
}

/** Fim do horário de silêncio (null = pode enviar agora). Janela pode atravessar a meia-noite (22:00–08:00). */
export function quietUntil(ms: number, tz: string, start: string | null, end: string | null): number | null {
  if (!start || !end || start === end) return null;
  const p = localParts(ms, tz);
  const inside = start < end ? p.time >= start && p.time < end : p.time >= start || p.time < end;
  if (!inside) return null;
  const [eh, em] = end.split(':').map(Number) as [number, number];
  const sameDay = zonedToUtc(p.year, p.month, p.day, eh, em, tz);
  return sameDay > ms ? sameDay : zonedToUtc(p.year, p.month, p.day + 1, eh, em, tz);
}
