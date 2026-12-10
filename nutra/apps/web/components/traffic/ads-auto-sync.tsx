'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { refreshStaleAdsAction } from '@/app/(app)/trafego/conexoes/actions';

/** Ao abrir a tela (e a cada 30 min com a aba visível) traz o gasto novo da Meta/Google; se mudou algo, recarrega os números. */
export function AdsAutoSync() {
  const router = useRouter();
  useEffect(() => {
    let busy = false;
    const run = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try { if ((await refreshStaleAdsAction()) > 0) router.refresh(); } catch { /* a tela continua com o que já tem */ } finally { busy = false; }
    };
    void run();
    const t = setInterval(run, 30 * 60_000);
    return () => clearInterval(t);
  }, [router]);
  return null;
}
