'use client';
import { useActionState, useState } from 'react';
import { signIn, signUp } from './actions';

export function AuthForms() {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [inState, inAction, inPending] = useActionState(signIn, null);
  const [upState, upAction, upPending] = useActionState(signUp, null);
  const state = mode === 'in' ? inState : upState;
  return (
    <div className="card w-full max-w-sm">
      <h1 className="text-xl font-semibold text-brand-800">Nutra</h1>
      <p className="mb-4 text-sm text-slate-500">{mode === 'in' ? 'Entre com sua conta' : 'Criar conta'}</p>
      <form action={mode === 'in' ? inAction : upAction} className="space-y-3">
        {mode === 'up' && (<div><label className="label" htmlFor="fullName">Nome</label><input className="input" id="fullName" name="fullName" required /></div>)}
        <div><label className="label" htmlFor="email">E-mail</label><input className="input" id="email" name="email" type="email" autoComplete="email" required /></div>
        <div><label className="label" htmlFor="password">Senha</label><input className="input" id="password" name="password" type="password" minLength={8} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} required /></div>
        {state && <p role="status" className={`text-sm ${state.ok ? 'text-brand-700' : 'text-red-600'}`}>{state.message}</p>}
        <button className="btn w-full" disabled={inPending || upPending}>{mode === 'in' ? 'Entrar' : 'Criar conta'}</button>
      </form>
      <button type="button" className="mt-3 text-sm text-brand-700 underline" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>
        {mode === 'in' ? 'Não tem conta? Criar' : 'Já tenho conta'}
      </button>
    </div>
  );
}
