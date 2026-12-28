'use client';
import { useState, useTransition } from 'react';
import { moveDealAction } from './actions';

type Deal = { id: string; title: string; valueCents: number; customerName: string | null; ownerName: string | null; ownerUserId: string | null; createdBy: string | null };
type Stage = { id: string; name: string; kind: 'open' | 'won' | 'lost'; deals: Deal[] };
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const HEAD = { open: 'from-forest-700 to-forest-800', won: 'from-leaf-500 to-leaf-600', lost: 'from-forest-300 to-forest-400' };

/** Quadro do funil: arraste o cartão (ou use o seletor) para mudar de etapa. O banco decide se você pode mover. */
export function Board({ stages, me, canManage }: { stages: Stage[]; me: string; canManage: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const move = (dealId: string, stageId: string) => start(async () => {
    const f = new FormData(); f.set('dealId', dealId); f.set('stageId', stageId);
    const r = await moveDealAction(null, f);
    setMsg(r && !r.ok ? r : null);
  });
  const canMove = (d: Deal) => canManage || d.ownerUserId === me || d.createdBy === me;
  return (
    <div>
      {msg && <p role="status" className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">{msg.message}</p>}
      <div className={`flex gap-4 overflow-x-auto pb-4 ${pending ? 'opacity-70' : ''}`}>
        {stages.map((s) => {
          const total = s.deals.reduce((a, d) => a + d.valueCents, 0);
          return (
            <section key={s.id} onDragOver={(e) => { e.preventDefault(); setOver(s.id); }} onDragLeave={() => setOver(null)}
              onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData('text/deal'); if (id) move(id, s.id); }}
              className={`flex w-72 shrink-0 flex-col rounded-2xl border bg-white/60 transition ${over === s.id ? 'border-leaf-400 ring-4 ring-lime-200' : 'border-forest-100'}`}>
              <header className={`rounded-t-2xl bg-gradient-to-r ${HEAD[s.kind]} px-4 py-3 text-white`}>
                <p className="flex items-center justify-between font-semibold">{s.name}<span className="rounded-full bg-white/15 px-2 text-xs">{s.deals.length}</span></p>
                <p className="text-xs text-white/70">{brl(total)}</p>
              </header>
              <ul className="flex min-h-24 flex-1 flex-col gap-2 p-3">
                {s.deals.map((d) => (
                  <li key={d.id} draggable={canMove(d)} onDragStart={(e) => e.dataTransfer.setData('text/deal', d.id)}
                    className={`rounded-xl border border-forest-100 bg-white p-3 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${canMove(d) ? 'cursor-grab active:cursor-grabbing' : ''}`}>
                    <p className="font-semibold text-forest-900">{d.title}</p>
                    <p className="text-sm font-bold text-leaf-600">{brl(d.valueCents)}</p>
                    <p className="mt-1 text-xs text-forest-400">{d.customerName ?? 'Sem cliente'} · {d.ownerName ?? '—'}</p>
                    {canMove(d) && (
                      <select aria-label={`Mover ${d.title}`} value={s.id} onChange={(e) => move(d.id, e.target.value)} disabled={pending} className="mt-2 w-full rounded-lg border border-forest-100 bg-forest-50 px-2 py-1 text-xs max-lg:py-2 max-lg:text-base">
                        {stages.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    )}
                  </li>
                ))}
                {s.deals.length === 0 && <li className="grid flex-1 place-items-center rounded-xl border border-dashed border-forest-100 p-4 text-xs text-forest-500">Solte aqui</li>}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
