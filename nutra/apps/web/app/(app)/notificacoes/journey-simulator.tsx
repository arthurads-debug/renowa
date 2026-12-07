'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { simulateStepAction } from './actions';

// Mesma ordem de SIMULATION_STEPS (packages/domain/src/push.ts)
const STEPS = [
  { key: 'order.confirmed', label: 'Venda fechada (pedido agendado)', hint: 'R$ 297,00 · cliente e vendedora' },
  { key: 'order.posted', label: 'Pedido enviado', hint: 'código de rastreio' },
  { key: 'order.out_for_delivery', label: 'Saiu para entrega', hint: 'quanto falta receber' },
  { key: 'order.delivered', label: 'Pedido entregue', hint: 'hora de cobrar' },
  { key: 'order.received', label: 'Dinheiro recebido', hint: 'R$ 297,00 · pedido quitado' },
] as const;
type Res = { ok: boolean; message: string; delivered: string[]; failed: string[] };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function JourneySimulator() {
  const [state, setState] = useState<(Res | 'running' | null)[]>(STEPS.map(() => null));
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  const run = async () => {
    setBusy(true);
    setState(STEPS.map(() => null));
    const number = 9000 + Math.floor(Math.random() * 999);
    for (let i = 0; i < STEPS.length; i++) {
      setState((s) => s.map((x, j) => (j === i ? 'running' : x)));
      const r = await simulateStepAction(STEPS[i]!.key, number);
      setState((s) => s.map((x, j) => (j === i ? r : x)));
      if (!r.ok) break;
      if (i < STEPS.length - 1) await wait(2500);   // um aviso por vez, como na vida real
    }
    setBusy(false);
    router.refresh();
  };

  return (
    <div className="space-y-4">
      <ol className="relative space-y-3 border-l border-forest-100 pl-5">
        {STEPS.map((s, i) => {
          const r = state[i];
          const dot = r === 'running' ? 'animate-pulse bg-lime-400 shadow-[0_0_10px_#9EDC5E]' : r ? (r.ok ? (r.failed.length ? 'bg-amber-400' : 'bg-leaf-500') : 'bg-red-500') : 'bg-forest-200';
          return (
            <li key={s.key} className="relative">
              <span className={`absolute -left-[26px] top-1.5 h-3 w-3 rounded-full ring-4 ring-white ${dot}`} />
              <p className="text-sm font-semibold text-forest-900">{s.label} <span className="font-normal text-forest-400">· {s.hint}</span></p>
              {r === 'running' && <p className="text-xs text-forest-500">Enviando…</p>}
              {r && r !== 'running' && (
                <p className="text-xs text-forest-600">
                  {!r.ok ? <span className="text-red-600">{r.message}</span> : <>
                    No sino ✓{r.delivered.length > 0 && <> · chegou em {r.delivered.join(', ')}</>}
                    {r.failed.length > 0 && <span className="text-red-600"> · falhou em {r.failed.join('; ')}</span>}
                    {r.delivered.length === 0 && r.failed.length === 0 && <span className="text-forest-400"> · nenhum celular ou webhook ativo</span>}
                  </>}
                </p>)}
            </li>);
        })}
      </ol>
      <button type="button" onClick={run} disabled={busy} className="btn">{busy ? 'Simulando…' : 'Simular a jornada de um pedido'}</button>
    </div>
  );
}
