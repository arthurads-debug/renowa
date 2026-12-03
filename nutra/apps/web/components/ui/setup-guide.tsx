import type { Guide } from '@/lib/setup';
import { CopyField } from './copy-field';
import { Tone } from './status-badge';

/** Passo a passo de configuração de uma integração (nunca mostra valores secretos do servidor). */
export function SetupGuide({ guide, open = false, connected }: { guide: Guide; open?: boolean; connected?: boolean }) {
  const missing = guide.vars.filter((x) => !x.set && !x.optional);
  return (
    <details id={`guia-${guide.key}`} open={open} className="card scroll-mt-24 space-y-4">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
        <span>
          <span className="block font-bold text-forest-900">{guide.title}</span>
          <span className="block text-sm text-forest-500">{guide.summary}</span>
        </span>
        {connected ? <Tone tone="ok">Conectado</Tone>
          : guide.ready ? <Tone tone="info">Configurado</Tone>
          : <Tone tone="warn">{missing.length ? `Falta configurar (${missing.length})` : 'Falta configurar'}</Tone>}
      </summary>
      <ol className="mt-4 space-y-3">
        {guide.steps.map((s, i) => (
          <li key={i} className="flex gap-3 text-sm text-forest-700">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-800">{i + 1}</span>
            <span className="pt-0.5">{s.text}{s.link && <> <a href={s.link.href} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-700 underline-offset-2 hover:underline">{s.link.label} ↗</a></>}</span>
          </li>
        ))}
      </ol>
      {guide.copy.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">{guide.copy.map((c) => <CopyField key={c.label} label={c.label} value={c.value} disabled={c.secret && c.value.startsWith('visível')} />)}</div>
      )}
      {guide.vars.length > 0 && (
        <div className="rounded-xl border border-forest-100">
          <p className="border-b border-forest-100 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-forest-400">Variáveis no servidor (Vercel)</p>
          <ul className="divide-y divide-forest-50">{guide.vars.map((x) => (
            <li key={x.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <span><code className="font-mono text-xs text-forest-800">{x.name}</code> <span className="text-xs text-forest-400">· {x.label}</span></span>
              {x.set ? <Tone tone="ok">Configurada</Tone> : x.optional ? <Tone tone="muted">Opcional</Tone> : <Tone tone="warn">Falta</Tone>}
            </li>))}
          </ul>
        </div>
      )}
      {guide.after && <p className="text-sm text-forest-500">{guide.after}</p>}
    </details>
  );
}
