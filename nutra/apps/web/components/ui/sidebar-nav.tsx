'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { desktopPlace, type NavEntry } from '@nutra/shared';
import { Icon } from './icons';
import { ITEM_ICON } from './sidebar-nav-icons';

/** Ícone de cada setor; link direto usa o ícone da própria tela. */
const SECTOR_ICON: Record<string, string> = {
  inicio: 'home', vendas: 'bag', entregas: 'logistica', marketing: 'marketing', financeiro: 'financeiro', equipe: 'equipe', administracao: 'administracao',
};

function Chevron({ open }: { open: boolean }) {
  return <svg viewBox="0 0 24 24" className={`ml-auto h-3.5 w-3.5 shrink-0 opacity-60 transition-transform ${open ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>;
}

/**
 * Menu lateral: um item por setor. As telas abrem dentro do setor, um de cada vez;
 * ao mudar de página, abre o setor dela. Estado só em memória.
 */
export function SidebarNav({ nav, unread }: { nav: NavEntry[]; unread: number }) {
  const path = usePathname();
  const { entry: current, item: currentItem } = desktopPlace(nav, path);
  const [open, setOpen] = useState<string | undefined>(current);
  useEffect(() => { setOpen(current); }, [path, current]);
  const toggle = (k: string) => setOpen((o) => (o === k ? undefined : k));

  const row = (e: NavEntry) => {
    const group = e.items.length > 0;
    const isOpen = group && open === e.key;
    const inside = e.key === current && currentItem !== undefined;
    const here = e.key === current && !inside ? 'page' : inside ? 'true' : undefined;
    const face = <><Icon name={SECTOR_ICON[e.key] ?? ITEM_ICON[e.key] ?? 'spark'} /><span className="truncate">{e.label}</span></>;
    return (
      <div key={e.key}>
        {e.href
          ? <Link href={e.href} className="nav-link" aria-current={here} aria-expanded={group ? isOpen : undefined}
              onClick={group ? () => (path === e.href ? toggle(e.key) : setOpen(e.key)) : undefined}>
              {face}
              {e.key === 'notificacoes' && unread > 0 && <span className="ml-auto rounded-full bg-lime-300 px-1.5 text-[10px] font-bold text-forest-900" aria-label={`${unread} não lidas`}>{unread > 99 ? '99+' : unread}</span>}
              {group && <Chevron open={isOpen} />}
            </Link>
          : <button type="button" onClick={() => toggle(e.key)} aria-expanded={isOpen} aria-current={here} className="nav-link w-full text-left">{face}<Chevron open={isOpen} /></button>}
        {isOpen && (
          <ul className="nav-sub mb-2 ml-[18px] mt-0.5 space-y-px border-l border-white/[.07] pl-2">
            {e.items.map((it) => (
              <li key={it.key}>
                {it.status === 'available'
                  ? <Link href={it.href} className="nav-link !py-[6px] !text-[13px]" aria-current={e.key === current && it.key === currentItem ? 'page' : undefined}>
                      <Icon name={ITEM_ICON[it.key] ?? 'spark'} className="h-[15px] w-[15px] opacity-70" />
                      <span className="truncate">{it.label}</span>
                    </Link>
                  : <span className="flex cursor-not-allowed items-center justify-between rounded-lg px-3 py-1.5 text-[13px] text-white/25" title="Módulo ainda não implementado" aria-disabled="true">
                      {it.label}<span className="rounded-full border border-white/10 px-1.5 py-px text-[10px]">Fase {it.phase}</span>
                    </span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  // Notificações fica fora da parte que rola: o contador aparece mesmo com um setor grande aberto
  return (
    <nav className="flex min-h-0 flex-1 flex-col pb-3 pt-1" aria-label="Menu principal">
      <div className="no-scrollbar min-h-0 space-y-1 overflow-y-auto px-3">{nav.filter((e) => e.key !== 'notificacoes').map(row)}</div>
      <div className="shrink-0 px-3 pt-1">{nav.filter((e) => e.key === 'notificacoes').map(row)}</div>
    </nav>
  );
}
