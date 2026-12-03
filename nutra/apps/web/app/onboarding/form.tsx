'use client';
import { useActionState } from 'react';
import { createOrg } from './actions';

export function OnboardingForm() {
  const [state, action, pending] = useActionState(createOrg, null);
  return (
    <form action={action} className="space-y-4">
      <div><label className="label-dark" htmlFor="name">Nome da empresa</label><input className="input-dark" id="name" name="name" required minLength={2} /></div>
      <div><label className="label-dark" htmlFor="slug">Identificador (letras minúsculas e hífens)</label><input className="input-dark font-mono" id="slug" name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" /></div>
      {state && <p role="status" className={`rounded-xl px-3 py-2 text-sm ${state.ok ? 'bg-lime-300/10 text-lime-200' : 'bg-red-500/10 text-red-300'}`}>{state.message}</p>}
      <button className="btn w-full !py-3" disabled={pending}>{pending ? 'Criando…' : 'Criar organização'}</button>
    </form>
  );
}
