import Link from 'next/link';

/** Paginação simples por query string (?p=2), preservando os filtros. */
export function Pager({ page, total, limit, params }: { page: number; total: number; limit: number; params: Record<string, string | undefined> }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  if (pages <= 1) return total ? <p className="text-xs text-forest-400">{total} registro(s)</p> : null;
  const href = (p: number) => '?' + new URLSearchParams({ ...Object.fromEntries(Object.entries(params).filter(([, v]) => v)) as Record<string, string>, p: String(p) }).toString();
  return (
    <nav className="flex items-center gap-3 text-sm" aria-label="Paginação">
      {page > 1 ? <Link className="btn-secondary" href={href(page - 1)}>← Anterior</Link> : <span className="btn-secondary pointer-events-none opacity-40">← Anterior</span>}
      <span className="text-forest-400">Página {page} de {pages} · {total} registros</span>
      {page < pages ? <Link className="btn-secondary" href={href(page + 1)}>Próxima →</Link> : <span className="btn-secondary pointer-events-none opacity-40">Próxima →</span>}
    </nav>
  );
}
