'use client';
import { useActionState } from 'react';
import { requestReset } from './actions';

export function ResetRequestForm() {
  const [state, action, pending] = useActionState(requestReset, null);
  return (
    <form action={action} className="space-y-4">
      <div><label className="label-dark" htmlFor="email">E-mail</label><input className="input-dark" id="email" name="email" type="email" autoComplete="email" required /></div>
      {state && <p role="status" className={`rounded-xl px-3 py-2 text-sm ${state.ok ? 'bg-lime-300/10 text-lime-200' : 'bg-red-500/10 text-red-300'}`}>{state.message}</p>}
      <button className="btn w-full !py-3" disabled={pending}>{pending ? 'Enviando…' : 'Enviar link'}</button>
    </form>
  );
}
