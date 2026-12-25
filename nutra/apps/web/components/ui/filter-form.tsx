'use client';
import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';

/** Filtros de lista. No computador, o formulário de sempre; no celular, uma busca e os filtros atrás de um botão. */
export function FilterForm({ q, placeholder, active, className, children }: { q?: string; placeholder: string; active: number; className: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [small, setSmall] = useState(false); // só um campo "q" vai no formulário: o do topo (celular) ou o de dentro (computador)
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { const m = matchMedia('(max-width: 1023px)'); const f = () => setSmall(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  useEffect(() => { form.current?.querySelectorAll<HTMLInputElement>('.filter-body input[name=q]').forEach((i) => { i.disabled = small; }); }, [small]);
  return (
    <form ref={form} className="space-y-3">
      <div className="flex gap-2 lg:hidden">
        <label className="m-find flex-1"><Icon name="search" className="h-5 w-5" /><input type="search" name="q" defaultValue={q} disabled={!small} placeholder={placeholder} aria-label="Buscar" enterKeyHint="search" /></label>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={active ? `Filtros: ${active} em uso` : 'Filtros'} className={`m-round relative !h-12 !w-12 ${active ? 'm-lime' : ''}`}><Icon name="funnel" className="h-5 w-5" /></button>
      </div>
      <div className={`filter-body ${className} ${open ? '' : 'max-lg:hidden'}`}>{children}</div>
    </form>
  );
}
