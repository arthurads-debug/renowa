'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Atualização ao vivo dos painéis: a cada `pulseSeconds` pergunta ao servidor se algo mudou (pulso leve) e,
 * se mudou, recarrega os dados na hora. A cada `fullSeconds` recarrega de qualquer jeito (números que dependem
 * do relógio, como "última hora" e o ritmo da meta). Só com a aba visível.
 */
export function LiveRefresh({ pulseSeconds = 3, fullSeconds = 60, dark = false }: { pulseSeconds?: number; fullSeconds?: number; dark?: boolean }) {
  const router = useRouter();
  const last = useRef<string | null>(null);
  const lastRefresh = useRef(Date.now());
  const [at, setAt] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let busy = false;
    const stamp = () => setAt(new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'America/Belem' }).format(new Date()));
    const refresh = () => { lastRefresh.current = Date.now(); router.refresh(); stamp(); };
    stamp();
    const tick = async () => {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const r = await fetch('/nutra/api/ao-vivo', { cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        const { v } = (await r.json()) as { v: string };
        setOffline(false);
        if (last.current !== null && v !== last.current) refresh();
        else if (Date.now() - lastRefresh.current >= fullSeconds * 1000) refresh();
        last.current = v;
      } catch {
        setOffline(true);
        // sem pulso (rede caiu ou servidor indisponível): continua com a recarga completa periódica
        if (Date.now() - lastRefresh.current >= fullSeconds * 1000) refresh();
      } finally { busy = false; }
    };
    const t = setInterval(tick, pulseSeconds * 1000);
    const onVisible = () => { if (!document.hidden) void tick(); };
    document.addEventListener('visibilitychange', onVisible);
    void tick();
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible); };
  }, [router, pulseSeconds, fullSeconds]);
  return (
    <span className={`inline-flex items-center gap-2 text-xs ${dark ? 'text-white/50' : 'text-forest-400'}`} role="status">
      <span className="relative flex h-2 w-2">
        {!offline && <span className="absolute inset-0 animate-ping rounded-full bg-lime-400 opacity-75" />}
        <span className={`relative h-2 w-2 rounded-full ${offline ? 'bg-amber-400' : 'bg-lime-400'}`} />
      </span>
      {offline ? 'Reconectando…' : <>Ao vivo{at ? ` · atualizado às ${at}` : ''}</>}
    </span>
  );
}
