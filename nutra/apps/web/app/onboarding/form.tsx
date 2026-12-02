'use client';
import { useActionState } from 'react';
import { createOrg } from './actions';

export function OnboardingForm() {
  const [state, action, pending] = useActionState(createOrg, null);
  return (
    <form action={action} className="space-y-3">
      <div><label className="label" htmlFor="name">Nome da empresa</label><input className="input" id="name" name="name" required minLength={2} /></div>
      <div><label className="label" htmlFor="slug">Identificador (letras minúsculas e hífens)</label><input className="input" id="slug" name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" /></div>
      {state && <p role="status" className={`text-sm ${state.ok ? 'text-brand-700' : 'text-red-600'}`}>{state.message}</p>}
      <button className="btn" disabled={pending}>Criar organização</button>
    </form>
  );
}
