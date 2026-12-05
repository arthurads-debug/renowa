'use client';
import { useActionState } from 'react';
import type { ActionState } from '@/components/ui/action-form';

type Action = (s: ActionState, f: FormData) => Promise<ActionState>;

/** Botão que cria/abre a organização de demonstração (leva alguns segundos para povoar). */
export function DemoButton({ action, className, label = 'Ver demonstração com dados fictícios' }: { action: Action; className?: string; label?: string }) {
  const [state, run, pending] = useActionState(action, null);
  return (
    <form action={run}>
      <button className={className} disabled={pending}>
        {pending && <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />}
        {pending ? 'Montando a demonstração…' : label}
      </button>
      {state && !state.ok && <p role="status" className="mt-1 text-xs text-red-400">{state.message}</p>}
    </form>
  );
}

/** Faixa fixa no topo enquanto a organização de demonstração estiver aberta. */
export function DemoBanner({ organizationId, canDelete, deleteAction, realOrg, switchAction }: { organizationId: string; canDelete: boolean; deleteAction: Action; realOrg?: { id: string; name: string }; switchAction?: (f: FormData) => Promise<void> }) {
  const [state, run, pending] = useActionState(deleteAction, null);
  return (
    <div role="note" className="sticky top-0 z-30 flex items-center justify-center gap-x-3 bg-amber-200 px-4 py-1.5 text-center text-xs font-semibold text-amber-950">
      <span><span className="sm:hidden">Demonstração: dados fictícios</span><span className="hidden sm:inline">Dados de demonstração — clientes, pedidos e números desta organização são fictícios.</span></span>
      {realOrg && switchAction && (
        <form action={switchAction}>
          <input type="hidden" name="organizationId" value={realOrg.id} />
          <button className="rounded-md bg-amber-950 px-2 py-0.5 text-amber-50 hover:bg-amber-900" title={`Voltar para ${realOrg.name}`}>Sair da demonstração</button>
        </form>
      )}
      {canDelete && (
        <form action={run} onSubmit={(e) => { if (!window.confirm('Apagar a organização de demonstração e todos os dados fictícios? Organizações reais não são afetadas.')) e.preventDefault(); }}>
          <input type="hidden" name="organizationId" value={organizationId} />
          <button disabled={pending} className="rounded-md bg-amber-950/10 px-2 py-0.5 underline-offset-2 hover:underline">{pending ? 'Apagando…' : 'Apagar demonstração'}</button>
        </form>
      )}
      {state && !state.ok && <span className="text-red-700">{state.message}</span>}
    </div>
  );
}
