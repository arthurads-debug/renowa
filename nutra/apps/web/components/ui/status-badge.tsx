import { STATUS_LABELS, statusTone, type OrderAxis } from '@nutra/shared';

const TONE = {
  ok: 'bg-lime-200 text-forest-800', warn: 'bg-amber-100 text-amber-800', bad: 'bg-red-100 text-red-700',
  muted: 'bg-forest-50 text-forest-400', info: 'bg-sky-100 text-sky-800',
} as const;
const DOT = { ok: 'bg-leaf-500', warn: 'bg-amber-500', bad: 'bg-red-500', muted: 'bg-forest-300', info: 'bg-sky-500' } as const;

export function StatusBadge({ axis, status }: { axis: OrderAxis; status: string }) {
  const t = statusTone(axis, status);
  return <span className={`badge ${TONE[t]}`}><span className={`h-1.5 w-1.5 rounded-full ${DOT[t]}`} />{STATUS_LABELS[axis][status] ?? status}</span>;
}

export function Tone({ tone, children }: { tone: keyof typeof TONE; children: React.ReactNode }) {
  return <span className={`badge ${TONE[tone]}`}><span className={`h-1.5 w-1.5 rounded-full ${DOT[tone]}`} />{children}</span>;
}
