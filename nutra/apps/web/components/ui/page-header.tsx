/** Cabeçalho padrão das telas internas. */
export function PageHeader({ eyebrow, title, description, children }: { eyebrow: string; title: string; description?: string; children?: React.ReactNode }) {
  return (
    <header className="page-head flex flex-wrap items-end justify-between gap-4">
      <div className="page-head-text min-w-0">
        <p className="page-eyebrow">{eyebrow}</p>
        <h1 className="page-title mt-1">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-forest-500">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

export function EmptyState({ title, text, children }: { title: string; text?: string; children?: React.ReactNode }) {
  return (
    <div className="grid place-items-center rounded-2xl border border-dashed border-forest-200 bg-white px-6 py-12 text-center">
      <span className="grid h-11 w-11 place-items-center rounded-xl bg-forest-50 text-forest-500">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
      </span>
      <p className="mt-4 font-semibold text-forest-900">{title}</p>
      {text && <p className="mt-1 max-w-sm text-sm text-forest-400">{text}</p>}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}

export function Stat({ label, value, sub, tone = 'default' }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'default' | 'warn' | 'bad' }) {
  return (
    <div className="card stat">
      <p className="text-[13px] text-forest-500">{label}</p>
      <p className={`mt-1.5 text-2xl font-bold tracking-tight max-lg:whitespace-nowrap max-lg:text-[19px] max-lg:leading-7 ${tone === 'bad' ? 'text-red-600' : tone === 'warn' ? 'text-amber-600' : 'text-forest-900'}`}>{value}</p>
      {sub && <p className="mt-1 text-xs text-forest-400">{sub}</p>}
    </div>
  );
}
