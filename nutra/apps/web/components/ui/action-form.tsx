'use client';
/**
 * Formulário ligado a uma Server Action. Mostra a mensagem do servidor, desabilita o envio
 * enquanto processa e (opcionalmente) limpa os campos ou navega após sucesso.
 */
import { useActionState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';

export type ActionState = { ok: boolean; message: string; id?: string } | null;
type Action = (s: ActionState, f: FormData) => Promise<ActionState>;

export function ActionForm({ action, children, submit, className = '', reset = false, goTo, submitClass = 'btn', inline = false, confirm }: {
  action: Action; children?: React.ReactNode; submit: React.ReactNode; className?: string; reset?: boolean;
  goTo?: string; submitClass?: string; inline?: boolean; confirm?: string;
}) {
  const [state, run, pending] = useActionState(action, null);
  const form = useRef<HTMLFormElement>(null);
  const router = useRouter();
  useEffect(() => {
    if (!state?.ok) return;
    if (reset) form.current?.reset();
    if (goTo) router.push(goTo.replace(':id', state.id ?? ''));
  }, [state, reset, goTo, router]);
  return (
    <form ref={form} action={run} className={className}
      onSubmit={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}>
      {children}
      <div className={inline ? 'contents' : 'flex flex-wrap items-center gap-3'}>
        <button className={submitClass} disabled={pending}>
          {pending && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />}
          {submit}
        </button>
        {state && !inline && <p role="status" className={`text-sm ${state.ok ? 'text-leaf-600' : 'text-red-600'}`}>{state.message}</p>}
      </div>
      {state && inline && !state.ok && <p role="status" className="w-full text-xs text-red-600">{state.message}</p>}
    </form>
  );
}
