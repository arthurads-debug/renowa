'use client';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { PERIOD_PRESETS, brDate, type PeriodKey, type PeriodPreset } from '@/lib/period';
import { Icon } from './icons';

const QUICK: PeriodPreset[] = ['hoje', 'ontem', 'semana', 'mes'];
const CUSTOM: PeriodPreset[] = ['3m', '6m', 'ano'];
const OWN = new Set(['p', 'de', 'ate']);

/**
 * Filtro de período dos painéis: Hoje, Ontem, Esta semana, Este mês e Personalizado
 * (últimos 3 meses, últimos 6 meses, este ano ou datas escolhidas). Vai pela URL (?p= ou ?de=&ate=),
 * mantendo os outros filtros da tela. `children` (ex.: "Agrupar") troca na hora, sem botão.
 */
export function PeriodForm({ from, to, preset = 'custom', children }: { from: string; to: string; preset?: PeriodKey; children?: React.ReactNode }) {
  const path = usePathname();
  const sp = useSearchParams();
  const [open, setOpen] = useState(preset === 'custom' || CUSTOM.includes(preset as PeriodPreset));
  const router = useRouter();
  const extra = useRef<HTMLFormElement>(null);
  const keep = [...sp.entries()].filter(([k]) => !OWN.has(k));
  const href = (p: PeriodPreset) => `${path}?${new URLSearchParams([...keep, ['p', p]])}`;
  const own = preset === 'custom' ? [['de', from], ['ate', to]] : [['p', preset]];
  const chip = (active: boolean) =>
    `rounded-full px-3.5 py-1.5 text-sm font-medium transition ${active ? 'bg-forest-900 text-white shadow-sm' : 'bg-forest-50 text-forest-600 hover:bg-forest-100'}`;
  const customActive = preset === 'custom' || CUSTOM.includes(preset as PeriodPreset);
  return (
    <div className="card period-form space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Período" className="period-chips flex flex-wrap gap-1.5">
          {QUICK.map((p) => <Link key={p} href={href(p)} scroll={false} className={chip(preset === p)} aria-current={preset === p ? 'true' : undefined}>{PERIOD_PRESETS[p]}</Link>)}
          <button type="button" onClick={() => setOpen((v) => !v)} className={chip(customActive)} aria-expanded={open}>
            Personalizado <Icon name="back" className={`-mt-0.5 inline-block h-3 w-3 transition ${open ? 'rotate-90' : '-rotate-90'}`} />
          </button>
        </nav>
        <span className="text-sm text-forest-400">{from === to ? brDate(from) : `${brDate(from)} a ${brDate(to)}`}</span>
        {children && (
          // muda "Agrupar" etc. mantendo o período
          <form ref={extra} className="ml-auto flex flex-wrap items-end gap-3" onSubmit={(e) => e.preventDefault()} onChange={() => {
            const q = new URLSearchParams([...keep, ...own]);
            for (const [k, v] of new FormData(extra.current!)) q.set(k, String(v));
            router.push(`${path}?${q}`, { scroll: false });
          }}>
            {children}
          </form>
        )}
      </div>
      {open && (
        <div className="flex flex-wrap items-end gap-3 border-t border-forest-100 pt-3">
          <div className="flex flex-wrap gap-1.5">
            {CUSTOM.map((p) => <Link key={p} href={href(p)} scroll={false} className={chip(preset === p)}>{PERIOD_PRESETS[p]}</Link>)}
          </div>
          <form className="flex flex-wrap items-end gap-3">
            {keep.map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
            <label className="label">De<input type="date" name="de" defaultValue={from} max={to} className="input mt-1" required /></label>
            <label className="label">Até<input type="date" name="ate" defaultValue={to} className="input mt-1" required /></label>
            <button className="btn-secondary">Aplicar</button>
          </form>
        </div>
      )}
    </div>
  );
}
