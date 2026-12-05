'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

/** Recarrega os dados do servidor periodicamente (só com a aba visível). */
export function AutoRefresh({ seconds = 15, dark = false }: { seconds?: number; dark?: boolean }) {
  const router = useRouter();
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    let left = seconds;
    const t = setInterval(() => {
      if (document.hidden) return;
      left = left <= 1 ? seconds : left - 1;
      if (left === seconds) router.refresh(); // fora do setState: nada de atualizar o Router durante a renderização
      setLeft(left);
    }, 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return (
    <span className={`inline-flex items-center gap-2 text-xs ${dark ? 'text-white/50' : 'text-forest-400'}`} role="status">
      <span className="relative flex h-2 w-2"><span className="absolute inset-0 animate-ping rounded-full bg-lime-400 opacity-75" /><span className="relative h-2 w-2 rounded-full bg-lime-400" /></span>
      Ao vivo · atualiza em {left}s
    </span>
  );
}
