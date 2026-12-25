'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Icon } from './icons';

export interface MenuEntry { label: string; href: string; icon: string; where: string }
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function MenuRow({ x, where = false }: { x: MenuEntry; where?: boolean }) {
  return (
    <li><Link href={x.href} className="flex min-h-[52px] items-center gap-3 py-2">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-forest-50 text-forest-900"><Icon name={x.icon} className="h-[18px] w-[18px]" /></span>
      <span className="min-w-0 flex-1 truncate font-semibold text-forest-900">{x.label}</span>
      {where ? <span className="shrink-0 text-xs text-forest-500">{x.where}</span> : <span className="text-forest-400"><Icon name="next" /></span>}
    </Link></li>
  );
}

/** Busca de telas: mostra as que combinam, com a aba onde ficam; sem busca, mostra o conteúdo normal do Menu. */
export function MenuSearch({ all, children }: { all: MenuEntry[]; children: React.ReactNode }) {
  const [q, setQ] = useState('');
  const n = norm(q.trim());
  const found = all.filter((x) => norm(`${x.label} ${x.where}`).includes(n));
  return (
    <>
      <label className="m-find"><Icon name="search" className="h-5 w-5" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar tela: comissões, estoque…" aria-label="Buscar tela" autoComplete="off" /></label>
      {n ? <section className="card !py-2" aria-live="polite">{found.length ? <ul className="divide-y divide-forest-100">{found.map((x) => <MenuRow key={x.href + x.label} x={x} where />)}</ul>
        : <p className="py-3 text-sm text-forest-500">Nenhuma tela com esse nome.</p>}</section> : children}
    </>
  );
}
