'use client';
/** Anima a contagem até um número real vindo do servidor (o valor exibido final é sempre `value`). */
import { useEffect, useRef, useState } from 'react';

export function CountUp({ value, duration = 1400, className = '' }: { value: number; duration?: number; className?: string }) {
  const [shown, setShown] = useState(value);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || matchMedia('(prefers-reduced-motion: reduce)').matches || value === 0) return;
    started.current = true;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      setShown(Math.round(value * (1 - Math.pow(1 - p, 4))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    setShown(0);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <span className={`tabular-nums ${className}`}>{shown.toLocaleString('pt-BR')}</span>;
}
