'use client';
/** Anima a contagem até um número real vindo do servidor (o valor exibido final é sempre `value`). */
import { useEffect, useRef, useState } from 'react';
import { formatBRL } from '@nutra/shared';

export function CountUp({ value, duration = 1000, money = false, className = '' }: { value: number; duration?: number; money?: boolean; className?: string }) {
  const [shown, setShown] = useState(value);
  const started = useRef(false);
  useEffect(() => {
    // só na primeira vez; depois disso (atualização ao vivo) o número novo entra direto
    if (started.current || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) { started.current = true; setShown(value); return; }
    let raf = 0;
    const t0 = performance.now();
    const done = () => { started.current = true; cancelAnimationFrame(raf); setShown(value); };
    const tick = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - t0) / duration));
      if (p >= 1) return done();
      setShown(Math.round(value * (1 - Math.pow(1 - p, 4))));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    // aba em segundo plano no meio da animação: o valor certo aparece mesmo assim
    const safe = setTimeout(done, duration + 200);
    return () => { cancelAnimationFrame(raf); clearTimeout(safe); };
  }, [value, duration]);
  return <span className={`tabular-nums ${className}`}>{money ? formatBRL(shown) : shown.toLocaleString('pt-BR')}</span>;
}
