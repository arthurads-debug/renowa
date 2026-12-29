'use client';
import { useEffect, useState } from 'react';
import { span } from '@/lib/span';

/** Tempo correndo desde `at`. Parte da hora do servidor (`now`), para não depender do relógio do aparelho. */
export function Since({ at, now, live = false }: { at: string; now: string; live?: boolean }) {
  const base = (Date.parse(now) - Date.parse(at)) / 1000; const [extra, setExtra] = useState(0);
  useEffect(() => {
    const start = Date.now(); setExtra(0);
    const t = setInterval(() => setExtra((Date.now() - start) / 1000), live ? 1000 : 15_000);
    return () => clearInterval(t);
  }, [base, live]);
  return <span className="whitespace-nowrap tabular-nums">{span(base + extra, live)}</span>;
}
