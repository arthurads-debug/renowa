/** Duração curta: "40 s", "12 min", "3 h 05 min", "2 dias". Com `exact`, os minutos levam segundos ("12 min 08 s"). */
export function span(seconds: number, exact = false): string {
  const s = Math.max(0, Math.floor(seconds)); const two = (v: number) => String(v).padStart(2, '0');
  if (s < 60) return `${s} s`;
  if (s < 3600) return exact ? `${Math.floor(s / 60)} min ${two(s % 60)} s` : `${Math.floor(s / 60)} min`;
  if (s < 172_800) { const m = Math.floor((s % 3600) / 60); return `${Math.floor(s / 3600)} h${m || exact ? ` ${two(m)} min` : ''}`; }
  return `${Math.floor(s / 86_400)} dias`;
}
