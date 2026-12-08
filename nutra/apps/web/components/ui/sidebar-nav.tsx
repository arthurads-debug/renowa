'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { MenuSection } from '@nutra/shared';
import { Icon } from './icons';

/** Ícone de cada seção e de cada item do menu lateral. */
const SECTION_ICON: Record<string, string> = {
  painel: 'principal', vendas: 'comercial', entregas: 'logistica', marketing: 'marketing', financeiro: 'financeiro', equipe: 'equipe', administracao: 'administracao',
};
const ITEM_ICON: Record<string, string> = {
  'visao-geral': 'principal', 'tempo-real': 'pulse', mapa: 'globe', relatorios: 'chart', notificacoes: 'bell',
  atendimentos: 'comercial', pedidos: 'bag', clientes: 'users', crm: 'funnel', automacoes: 'bolt', tarefas: 'check',
  rastreamento: 'logistica', ocorrencias: 'alert', devolucoes: 'undo', produtos: 'box', estoque: 'layers',
  trafego: 'marketing', conexoes: 'link', tracking: 'target',
  'fin-visao': 'financeiro', receber: 'inbox', pagamentos: 'wallet', frustrados: 'x', pagar: 'file', conciliacao: 'scale', notas: 'file', dre: 'chart',
  colaboradores: 'users', desempenho: 'chart', metas: 'target', comissoes: 'percent', premiacoes: 'trophy',
  integracoes: 'plug', ia: 'cpu', permissoes: 'key', configuracoes: 'administracao', auditoria: 'eye', monitoramento: 'pulse',
};
/** Rotas que têm subpáginas próprias no menu (só acendem na rota exata). */
const EXACT = new Set(['/equipe', '/financeiro', '/trafego']);

function isActive(path: string, href: string) {
  return EXACT.has(href) ? path === href : path === href || path.startsWith(`${href}/`);
}

/**
 * Menu lateral em seções recolhíveis: a seção da página aberta fica expandida,
 * as outras mostram só o título (clique para abrir). Estado só em memória.
 */
export function SidebarNav({ menu, unread }: { menu: MenuSection[]; unread: number }) {
  const path = usePathname();
  const current = menu.find((s) => s.items.some((it) => isActive(path, it.href)))?.key;
  const [open, setOpen] = useState<Set<string>>(() => new Set(current ? [current] : ['painel']));
  useEffect(() => { if (current) setOpen((o) => (o.has(current) ? o : new Set(o).add(current))); }, [current]);
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <nav className="no-scrollbar flex-1 space-y-1 overflow-y-auto px-3 pb-6 pt-1" aria-label="Menu principal">
      <Link href="/" className="nav-link mb-2" aria-current={path === '/' ? 'page' : undefined}><Icon name="home" />Início</Link>
      {menu.map((section) => {
        const isOpen = open.has(section.key);
        const hasActive = section.key === current;
        const sectionUnread = section.items.some((it) => it.key === 'notificacoes') && unread > 0;
        return (
          <div key={section.key}>
            <button type="button" onClick={() => toggle(section.key)} aria-expanded={isOpen}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-[7px] text-left text-[12.5px] font-semibold transition-colors hover:bg-white/[.05] ${hasActive ? 'text-lime-200' : 'text-white/45 hover:text-white/80'}`}>
              <Icon name={SECTION_ICON[section.key] ?? 'spark'} className="h-4 w-4 opacity-80" />
              <span className="flex-1">{section.label}</span>
              {!isOpen && sectionUnread && <span className="h-1.5 w-1.5 rounded-full bg-lime-300" aria-label="notificações não lidas" />}
              <svg viewBox="0 0 24 24" className={`h-3.5 w-3.5 transition-transform ${isOpen ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>
            </button>
            {isOpen && (
              <ul className="nav-sub mb-2 ml-[18px] mt-0.5 space-y-px border-l border-white/[.07] pl-2">
                {section.items.map((it) => (
                  <li key={it.key}>
                    {it.status === 'available'
                      ? <Link href={it.href} className="nav-link !py-[6px] !text-[13px]" aria-current={isActive(path, it.href) ? 'page' : undefined}>
                          <Icon name={ITEM_ICON[it.key] ?? 'spark'} className="h-[15px] w-[15px] opacity-70" />
                          <span className="truncate">{it.label}</span>
                          {it.key === 'notificacoes' && unread > 0 && <span className="ml-auto rounded-full bg-lime-300 px-1.5 text-[10px] font-bold text-forest-900" aria-label={`${unread} não lidas`}>{unread > 99 ? '99+' : unread}</span>}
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
      })}
    </nav>
  );
}
