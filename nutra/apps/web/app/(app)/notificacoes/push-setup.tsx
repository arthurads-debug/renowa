'use client';
import { useEffect, useState, useTransition } from 'react';
import { removePushAction, savePushAction } from './actions';

type State = 'checking' | 'unsupported' | 'ios-home' | 'denied' | 'off' | 'on';

/** base64url → bytes (applicationServerKey). */
function keyBytes(b64: string): Uint8Array {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android' : /mac/i.test(ua) ? 'Mac' : /windows/i.test(ua) ? 'Windows' : 'Computador';
  const br = /edg\//i.test(ua) ? 'Edge' : /chrome|crios/i.test(ua) ? 'Chrome' : /firefox|fxios/i.test(ua) ? 'Firefox' : /safari/i.test(ua) ? 'Safari' : 'navegador';
  return `${os} · ${br}`;
}

export function PushSetup({ publicKey }: { publicKey: string }) {
  const [state, setState] = useState<State>('checking');
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    (async () => {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        setState(isIos() && !standalone() ? 'ios-home' : 'unsupported'); return;
      }
      if (Notification.permission === 'denied') { setState('denied'); return; }
      const reg = await navigator.serviceWorker.getRegistration('/nutra/');
      const sub = await reg?.pushManager.getSubscription();
      setState(sub ? 'on' : 'off');
    })().catch(() => setState('unsupported'));
  }, []);

  // A permissão precisa nascer do toque no botão (exigência do Safari/iOS e dos navegadores).
  const enable = () => start(async () => {
    setMsg(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setState(perm === 'denied' ? 'denied' : 'off'); return; }
      const reg = await navigator.serviceWorker.register('/nutra/sw.js', { scope: '/nutra/' });
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription())
        ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) as BufferSource });
      const j = sub.toJSON();
      const r = await savePushAction({ endpoint: j.endpoint, keys: j.keys, device: deviceName() });
      setMsg(r?.message ?? null);
      if (r?.ok) setState('on');
    } catch (e) { setMsg(`Não foi possível ativar: ${(e as Error).message}`); }
  });
  const disable = () => start(async () => {
    const reg = await navigator.serviceWorker.getRegistration('/nutra/');
    const sub = await reg?.pushManager.getSubscription();
    if (sub) { await removePushAction(sub.endpoint); await sub.unsubscribe(); }
    setState('off'); setMsg('Notificações desativadas neste aparelho.');
  });

  return (
    <div className="space-y-3">
      {state === 'checking' && <p className="text-sm text-forest-400">Verificando este aparelho…</p>}
      {state === 'ios-home' && (
        <div className="rounded-xl border border-leaf-200 bg-leaf-50 p-3 text-sm text-forest-800">
          <b>No iPhone, instale o Nutra primeiro:</b> no Safari, toque em <b>Compartilhar</b> → <b>Adicionar à Tela de Início</b>.
          Depois abra o Nutra pelo ícone, volte a esta página e toque em ativar (precisa do iOS 16.4 ou mais novo).
        </div>)}
      {state === 'unsupported' && <p className="text-sm text-forest-500">Este navegador não recebe notificações. No Android use o Chrome; no iPhone, o Nutra instalado na Tela de Início.</p>}
      {state === 'denied' && <p className="text-sm text-forest-500">As notificações do Nutra estão bloqueadas neste aparelho. Libere nos ajustes do navegador (ou do iPhone › Notificações › Nutra) e volte aqui.</p>}
      {state === 'off' && <button type="button" onClick={enable} disabled={pending} className="btn">{pending ? 'Ativando…' : 'Ativar notificações neste aparelho'}</button>}
      {state === 'on' && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 rounded-full bg-lime-100 px-3 py-1 text-sm font-semibold text-forest-800">
            <span className="h-2 w-2 animate-pulse rounded-full bg-lime-500 shadow-[0_0_8px_#9EDC5E]" /> Ativas neste aparelho</span>
          <button type="button" onClick={disable} disabled={pending} className="text-xs font-semibold text-forest-500 hover:text-forest-800">Desativar</button>
        </div>)}
      {msg && <p className="text-xs text-forest-600" role="status">{msg}</p>}
    </div>
  );
}
