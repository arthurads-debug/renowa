'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Botão "Conectar WhatsApp": cadastro incorporado da Meta (Embedded Signup v4, docs lidas em 08/12/2026).
 * O SDK do Facebook abre a janela da Meta; ao terminar chegam o código (callback do login, vale 5 min) e os IDs
 * da conta e do número (mensagem WA_EMBEDDED_SIGNUP). Os dois vão para o servidor, que troca o código pelo token.
 * Nenhuma chave passa por aqui: só o ID do app e o da configuração, que são públicos.
 */

type Result = { ok: boolean; message: string } | null;
interface FbLoginResponse { authResponse?: { code?: string } | null; status?: string }
interface FbSdk {
  init(o: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void;
  login(cb: (r: FbLoginResponse) => void, o: Record<string, unknown>): void;
}
declare global { interface Window { FB?: FbSdk; fbAsyncInit?: () => void } }

const SDK = 'https://connect.facebook.net/en_US/sdk.js';
const VERSION = 'v27.0';

function loadSdk(appId: string): Promise<FbSdk> {
  return new Promise((resolve, reject) => {
    if (window.FB) return resolve(window.FB);
    window.fbAsyncInit = () => {
      window.FB!.init({ appId, autoLogAppEvents: true, xfbml: false, version: VERSION });
      resolve(window.FB!);
    };
    if (!document.querySelector(`script[src="${SDK}"]`)) {
      const s = document.createElement('script');
      s.src = SDK; s.async = true; s.defer = true; s.crossOrigin = 'anonymous';
      s.onerror = () => reject(new Error('sdk'));
      document.body.appendChild(s);
    }
  });
}

interface Ids { wabaId: string; phoneNumberId: string | null; businessId: string | null }

/**
 * coexistence: número que continua no app WhatsApp Business do celular (featureType whatsapp_business_app_onboarding;
 * evento FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING). O número não é registrado de novo e o histórico é importado.
 */
export function WhatsappConnect({ appId, configId, action, label = 'Conectar WhatsApp', coexistence = false }: {
  appId: string; configId: string; label?: string; coexistence?: boolean;
  action: (input: { code: string; wabaId: string; phoneNumberId: string | null; businessId: string | null }) => Promise<Result>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [opening, setOpening] = useState(false);
  const [msg, setMsg] = useState<Result>(null);
  const code = useRef<string | null>(null);
  const ids = useRef<Ids | null>(null);
  const sent = useRef(false);

  const finish = () => {
    if (sent.current || !code.current || !ids.current) return;
    sent.current = true;
    const input = { code: code.current, ...ids.current };
    start(async () => {
      const r = await action(input);
      setMsg(r);
      if (r?.ok) router.refresh();
    });
  };

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      let host = '';
      try { host = new URL(e.origin).hostname; } catch { return; }
      if (host !== 'facebook.com' && !host.endsWith('.facebook.com')) return;
      let data: { type?: string; event?: string; data?: Record<string, unknown> };
      try { data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
      if (!data || data.type !== 'WA_EMBEDDED_SIGNUP') return;
      const d = data.data ?? {};
      if (data.event === 'FINISH' || data.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING') {
        const phone = typeof d.phone_number_id === 'string' ? d.phone_number_id : null;
        const waba = typeof d.waba_id === 'string' ? d.waba_id : null;
        // coexistência: sem o id do número, o servidor acha o único número da conta
        if (!waba || (!phone && !coexistence)) { setMsg({ ok: false, message: 'A Meta não informou o número. Conecte de novo e conclua o cadastro do número.' }); return; }
        ids.current = { phoneNumberId: phone, wabaId: waba, businessId: typeof d.business_id === 'string' ? d.business_id : null };
        finish();
      } else if (data.event === 'CANCEL') {
        setMsg({ ok: false, message: `Cadastro interrompido antes do fim. Clique em "${label}" para continuar de onde parou.` });
      } else if (data.event === 'ERROR') {
        const m = typeof d.error_message === 'string' ? d.error_message : 'erro na janela da Meta';
        setMsg({ ok: false, message: `A Meta informou: ${m}` });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [coexistence, label]);

  const open = async () => {
    setMsg(null); code.current = null; ids.current = null; sent.current = false;
    setOpening(true);
    try {
      const fb = await loadSdk(appId);
      fb.login((r) => {
        setOpening(false);
        const c = r.authResponse?.code;
        if (!c) { if (!ids.current) setMsg((m) => m ?? { ok: false, message: 'A janela da Meta foi fechada sem concluir a conexão.' }); return; }
        code.current = c;
        finish();
      }, { config_id: configId, response_type: 'code', override_default_response_type: true, extras: coexistence ? { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' } : { setup: {} } });
    } catch {
      setOpening(false);
      setMsg({ ok: false, message: 'Não foi possível abrir a janela da Meta. Desative bloqueadores de anúncio/rastreio para este site e tente de novo.' });
    }
  };

  const busy = opening || pending;
  return (
    <div className="space-y-2">
      <button type="button" onClick={open} disabled={busy} className="btn inline-flex items-center gap-2">
        <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4 fill-current"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm5.3 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.1-4.6-4-4.7-4.2-.1-.2-1.1-1.5-1.1-2.9s.7-2 1-2.3c.3-.3.6-.3.8-.3h.6c.2 0 .4 0 .6.5l.8 2c.1.2.1.4 0 .5l-.4.6-.4.4c-.1.1-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.4 2.4 1.5.3.2.5.1.6-.1l.9-1c.2-.3.4-.2.6-.1l1.9.9c.3.1.5.2.5.3.1.2.1.8-.2 1.4Z" /></svg>
        {pending ? 'Ligando o número…' : opening ? 'Abrindo a Meta…' : label}
      </button>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-leaf-700' : 'text-red-600'}`}>{msg.message}</p>}
    </div>
  );
}
