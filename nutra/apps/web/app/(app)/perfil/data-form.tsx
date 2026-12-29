'use client';
import { useActionState, useEffect, useState } from 'react';
import { saveProfileAction } from './actions';

/** Campos controlados: se o servidor recusar um deles, o que a pessoa digitou continua na tela. */
export function DataForm({ name, whatsapp }: { name: string; whatsapp: string }) {
  const [state, run, pending] = useActionState(saveProfileAction, null);
  const [n, setN] = useState(name);
  const [w, setW] = useState(whatsapp);
  useEffect(() => setN(name), [name]);
  useEffect(() => setW(whatsapp), [whatsapp]);
  return (
    <form action={run} className="space-y-4">
      <div><label className="label" htmlFor="name">Nome completo</label>
        <input className="input" id="name" name="name" value={n} onChange={(e) => setN(e.target.value)} minLength={2} maxLength={120} autoComplete="name" required /></div>
      <div><label className="label" htmlFor="whatsapp">WhatsApp</label>
        <input className="input" id="whatsapp" name="whatsapp" inputMode="tel" autoComplete="tel-national" value={w} onChange={(e) => setW(e.target.value)} placeholder="(11) 98765-4321" aria-describedby="wa-ajuda" />
        <p id="wa-ajuda" className="mt-1.5 text-xs text-forest-500">Só você e quem gerencia a equipe veem.</p></div>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn" disabled={pending}>{pending && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />}Salvar</button>
        {state && <p role="status" className={`text-sm ${state.ok ? 'text-leaf-600' : 'text-red-600'}`}>{state.message}</p>}
      </div>
    </form>
  );
}
