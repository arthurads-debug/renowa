'use client';
import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { importFlowAction } from './actions';

/** Importa um arquivo exportado pelo Nutra (nutra.flow.v1): vira rascunho novo. */
export function ImportFlowButton() {
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <input ref={input} type="file" accept="application/json,.json" className="hidden" onChange={(e) => {
        const file = e.target.files?.[0]; e.target.value = '';
        if (!file) return;
        if (file.size > 800_000) { setMsg('Arquivo grande demais.'); return; }
        start(async () => {
          const r = await importFlowAction(await file.text());
          if (r?.ok && r.id) router.push(`/automacoes/fluxos/${r.id}`); else setMsg(r?.message ?? 'Não foi possível importar.');
        });
      }} />
      <button type="button" className="btn-secondary" disabled={pending} onClick={() => input.current?.click()}>{pending ? 'Importando…' : 'Importar arquivo'}</button>
      {msg && <span className="text-xs text-red-600">{msg}</span>}
    </span>
  );
}
