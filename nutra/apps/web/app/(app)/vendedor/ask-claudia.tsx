'use client';
import { Icon } from '@/components/ui/icons';

/** Botões que abrem a Cláudia já com a pergunta. */
export function AskClaudia({ prompts }: { prompts: string[] }) {
  const ask = (t: string) => window.dispatchEvent(new CustomEvent('claudia:ask', { detail: t }));
  return (
    <div className="flex flex-wrap gap-2">
      {prompts.map((p) => (
        <button key={p} type="button" onClick={() => ask(p)}
          className="group inline-flex items-center gap-1.5 rounded-full border border-lime-300/30 bg-white/[.06] px-3 py-1.5 text-left text-xs font-medium text-lime-100 transition hover:border-lime-300/70 hover:bg-lime-300/10">
          {p} <Icon name="arrow" className="h-3 w-3 opacity-60 transition group-hover:translate-x-0.5" />
        </button>
      ))}
    </div>
  );
}
