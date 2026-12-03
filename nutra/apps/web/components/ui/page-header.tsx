/** Cabeçalho padrão das telas internas. */
export function PageHeader({ eyebrow, title, description, children }: { eyebrow: string; title: string; description?: string; children?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="page-eyebrow">{eyebrow}</p>
        <h1 className="page-title mt-1">{title}</h1>
        {description && <p className="mt-2 max-w-2xl text-sm text-forest-400">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

export function EmptyState({ title, text, children }: { title: string; text?: string; children?: React.ReactNode }) {
  return (
    <div className="grid place-items-center rounded-2xl border border-dashed border-forest-200 bg-white/50 px-6 py-12 text-center">
      <span className="grid h-12 w-12 animate-floaty place-items-center rounded-2xl bg-gradient-to-br from-lime-200 to-lime-400 text-forest-800 shadow-glow">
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
    <div className="card">
      <p className="text-[13px] text-forest-400">{label}</p>
      <p className={`mt-2 text-3xl font-extrabold tracking-tight ${tone === 'bad' ? 'text-red-600' : tone === 'warn' ? 'text-amber-600' : 'text-forest-900'}`} style={{ fontStretch: '112%' }}>{value}</p>
      {sub && <p className="mt-1 text-xs text-forest-400">{sub}</p>}
    </div>
  );
}
