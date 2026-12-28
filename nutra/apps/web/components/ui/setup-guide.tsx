import type { Guide } from '@/lib/setup';
import { CopyField } from './copy-field';
import { Tone } from './status-badge';
import { Icon } from './icons';

function Steps({ guide }: { guide: Guide }) {
  return (
    <ol className="relative space-y-4 before:absolute before:bottom-3 before:left-[13px] before:top-3 before:w-px before:bg-forest-100">
      {guide.steps.map((s, i) => (
        <li key={i} className="relative flex gap-3.5 text-sm leading-relaxed text-forest-700">
          <span className="relative z-10 grid h-7 w-7 shrink-0 place-items-center rounded-full border border-forest-100 bg-white text-xs font-bold text-forest-700">{i + 1}</span>
          <span className="pt-1">{s.text}{s.link && <> <a href={s.link.href} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap font-semibold text-leaf-700 underline-offset-2 hover:underline">{s.link.label} ↗</a></>}</span>
        </li>
      ))}
    </ol>
  );
}

function Extras({ guide }: { guide: Guide }) {
  return (
    <>
      {guide.copy.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">{guide.copy.map((c) => <CopyField key={c.label} label={c.label} value={c.value} disabled={c.secret && c.value.startsWith('visível')} />)}</div>
      )}
      {guide.vars.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-forest-100">
          <p className="border-b border-forest-100 bg-forest-50/50 px-3 py-2 text-xs font-semibold text-forest-500">Configuração no servidor (Vercel)</p>
          <ul className="divide-y divide-forest-50">{guide.vars.map((x) => (
            <li key={x.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
              <span><span className="text-forest-800">{x.label}</span> <code className="ml-1 font-mono text-[11px] text-forest-400">{x.name}</code></span>
              {x.set ? <Tone tone="ok">Configurada</Tone> : x.optional ? <Tone tone="muted">Opcional</Tone> : <Tone tone="warn">Falta</Tone>}
            </li>))}
          </ul>
        </div>
      )}
      {guide.after && <p className="rounded-xl bg-leaf-50 px-3 py-2.5 text-sm text-leaf-800">{guide.after}</p>}
    </>
  );
}

/** Passo a passo de uma integração (nunca mostra valores secretos do servidor). `page` = aberto, sem recolher. */
export function SetupGuide({ guide, open = false, connected, page = false }: { guide: Guide; open?: boolean; connected?: boolean; page?: boolean }) {
  const missing = guide.vars.filter((x) => !x.set && !x.optional);
  const badge = connected ? <Tone tone="ok">Conectado</Tone> : guide.ready ? <Tone tone="info">Configurado</Tone>
    : <Tone tone="warn">{missing.length ? `Falta configurar (${missing.length})` : 'Falta configurar'}</Tone>;
  if (page) {
    return (
      <section id={`guia-${guide.key}`} className="card scroll-mt-24 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-forest-900">Passo a passo</h2>{badge}
        </div>
        <Steps guide={guide} />
        <Extras guide={guide} />
      </section>
    );
  }
  return (
    <details id={`guia-${guide.key}`} open={open} className="card group scroll-mt-24">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block font-semibold text-forest-900">{guide.title}</span>
          <span className="mt-0.5 block text-sm text-forest-500">{guide.summary}</span>
        </span>
        <span className="flex items-center gap-2">{badge}<Icon name="back" className="h-4 w-4 shrink-0 -rotate-90 text-forest-300 transition group-open:rotate-90" /></span>
      </summary>
      <div className="mt-5 space-y-5 border-t border-forest-50 pt-5">
        <Steps guide={guide} />
        <Extras guide={guide} />
      </div>
    </details>
  );
}
