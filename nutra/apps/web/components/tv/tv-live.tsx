'use client';
import { useEffect, useRef, useState } from 'react';

/** Relógio da TV (fuso da operação). */
export function TvClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => { setNow(new Date()); const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  if (!now) return <span className="font-mono text-2xl font-semibold tabular-nums text-white/80 sm:text-4xl">--:--</span>;
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('pt-BR', { ...o, timeZone: 'America/Belem' }).format(now);
  return (
    <div className="leading-tight max-sm:flex max-sm:w-full max-sm:items-baseline max-sm:justify-between sm:text-right">
      <p className="font-mono text-2xl font-semibold tabular-nums text-white sm:text-4xl">{f({ hour: '2-digit', minute: '2-digit', hour12: false })}<span className="text-lime-300/60">:{f({ second: '2-digit' }).padStart(2, '0')}</span></p>
      <p className="text-xs capitalize text-white/50 sm:text-sm">{f({ weekday: 'long', day: '2-digit', month: 'long' })}</p>
    </div>
  );
}

/**
 * Número que conta até o valor novo (na primeira carga e a cada atualização).
 * Quando sobe, pisca em lima por um instante.
 */
export function CountUp({ value, money = false, className = '' }: { value: number; money?: boolean; className?: string }) {
  const [shown, setShown] = useState(value);
  const [bump, setBump] = useState(false);
  const from = useRef<number | null>(null);
  useEffect(() => {
    const start = from.current ?? 0;
    from.current = value;
    if (start === value) { setShown(value); return; }
    if (start < value && start !== 0) { setBump(true); setTimeout(() => setBump(false), 1600); }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(value); return; }
    const t0 = performance.now(); const dur = 1200;
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / dur); const e = 1 - Math.pow(1 - p, 3);
      setShown(Math.round(start + (value - start) * e));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  const text = money
    ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(shown / 100)
    : new Intl.NumberFormat('pt-BR').format(shown);
  return <span className={`tabular-nums transition-colors duration-700 ${bump ? 'text-lime-200' : ''} ${className}`}>{text}</span>;
}
