'use client';
import Link from 'next/link';
import { useActionState, useState } from 'react';
import { Icon } from '@/components/ui/icons';
import { signIn, signUp } from './actions';

export function AuthForms() {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [inState, inAction, inPending] = useActionState(signIn, null);
  const [upState, upAction, upPending] = useActionState(signUp, null);
  const state = mode === 'in' ? inState : upState;
  const pending = inPending || upPending;
  return (
    <div className="reveal glass-dark relative w-full max-w-[420px] p-7 sm:p-9" style={{ '--i': 3 } as React.CSSProperties}>
      <div role="tablist" aria-label="Acesso" className="relative mb-8 grid grid-cols-2 rounded-xl bg-white/[.05] p-1 text-sm">
        <span aria-hidden className="absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-lg bg-lime-300 shadow-glow transition-transform duration-500 ease-[cubic-bezier(.16,1,.3,1)]"
          style={{ transform: mode === 'up' ? 'translateX(100%)' : 'none' }} />
        {(['in', 'up'] as const).map((m) => (
          <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
            className={`relative z-10 rounded-lg py-2 font-semibold transition-colors ${mode === m ? 'text-forest-900' : 'text-white/60 hover:text-white'}`}>
            {m === 'in' ? 'Entrar' : 'Sou vendedor'}
          </button>
        ))}
      </div>

      <h2 className="text-2xl font-bold" style={{ fontStretch: '112%' }}>{mode === 'in' ? 'Bem-vindo de volta' : 'Conta de vendedor'}</h2>
      <p className="mb-7 mt-1 text-sm text-white/50">{mode === 'in' ? 'Entre com sua conta' : 'Crie sua conta e o proprietário libera seu acesso. Conta de proprietário só por convite do proprietário.'}</p>

      <form key={mode} action={mode === 'in' ? inAction : upAction} className="space-y-4">
        {mode === 'up' && (<div className="reveal"><label className="label-dark" htmlFor="fullName">Nome</label><input className="input-dark" id="fullName" name="fullName" autoComplete="name" required /></div>)}
        <div className="reveal" style={{ '--i': 1 } as React.CSSProperties}><label className="label-dark" htmlFor="email">E-mail</label><input className="input-dark" id="email" name="email" type="email" autoComplete="email" placeholder="voce@empresa.com.br" required /></div>
        <div className="reveal" style={{ '--i': 2 } as React.CSSProperties}><label className="label-dark" htmlFor="password">Senha</label><input className="input-dark" id="password" name="password" type="password" minLength={8} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} placeholder="mínimo 8 caracteres" required /></div>
        {mode === 'in' && <p className="-mt-1 text-right text-xs"><Link href="/recuperar-senha" className="text-lime-300/70 hover:text-lime-200">Esqueci minha senha</Link></p>}
        {state && (
          <p role="status" className={`rounded-xl px-3 py-2 text-sm ${state.ok ? 'bg-lime-300/10 text-lime-200' : 'bg-red-500/10 text-red-300'}`}>{state.message}</p>
        )}
        <button className="btn w-full !py-3 text-[15px]" disabled={pending}>
          {pending ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-forest-900/30 border-t-forest-900" /> : null}
          {mode === 'in' ? 'Entrar' : 'Criar conta de vendedor'}
          {!pending && <Icon name="arrow" className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />}
        </button>
      </form>

      <p className="mt-8 flex items-center gap-2 text-[11px] text-white/35">
        <Icon name="lock" className="h-3.5 w-3.5" /> Conexão segura · sessão em cookie protegido
      </p>
    </div>
  );
}
