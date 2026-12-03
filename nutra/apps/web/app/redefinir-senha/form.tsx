'use client';
import { useActionState } from 'react';
import { updatePassword } from './actions';

export function NewPasswordForm() {
  const [state, action, pending] = useActionState(updatePassword, null);
  return (
    <form action={action} className="space-y-4">
      <div><label className="label-dark" htmlFor="password">Nova senha</label><input className="input-dark" id="password" name="password" type="password" minLength={8} autoComplete="new-password" required /></div>
      <div><label className="label-dark" htmlFor="confirm">Repita a nova senha</label><input className="input-dark" id="confirm" name="confirm" type="password" minLength={8} autoComplete="new-password" required /></div>
      {state && <p role="status" className={`rounded-xl px-3 py-2 text-sm ${state.ok ? 'bg-lime-300/10 text-lime-200' : 'bg-red-500/10 text-red-300'}`}>{state.message}</p>}
      <button className="btn w-full !py-3" disabled={pending}>{pending ? 'Salvando…' : 'Salvar nova senha'}</button>
    </form>
  );
}
