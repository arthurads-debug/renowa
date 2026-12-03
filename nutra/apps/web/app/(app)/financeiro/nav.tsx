import Link from 'next/link';
import type { Permission } from '@nutra/shared';

const ITEMS: { href: string; label: string; perm: Permission }[] = [
  { href: '/financeiro', label: 'Visão geral', perm: 'finance.read' },
  { href: '/financeiro/receber', label: 'A receber', perm: 'finance.read' },
  { href: '/financeiro/pagamentos', label: 'Recebimentos', perm: 'finance.read' },
  { href: '/financeiro/conciliacao', label: 'Conciliação', perm: 'finance.reconcile' },
  { href: '/financeiro/frustrados', label: 'Frustrados', perm: 'finance.read' },
  { href: '/financeiro/pagar', label: 'A pagar', perm: 'finance.read' },
  { href: '/financeiro/notas', label: 'Notas fiscais', perm: 'invoices.manage' },
  { href: '/financeiro/dre', label: 'DRE', perm: 'finance.read' },
];

/** Atalhos entre as telas do financeiro (só as que o cargo pode abrir). */
export function FinanceNav({ current, permissions }: { current: string; permissions: Set<string> }) {
  return (
    <nav className="no-scrollbar -mx-1 flex gap-1 overflow-x-auto rounded-xl bg-forest-50 p-1" aria-label="Financeiro">
      {ITEMS.filter((i) => permissions.has(i.perm)).map((i) => (
        <Link key={i.href} href={i.href} aria-current={current === i.href ? 'page' : undefined}
          className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold transition ${current === i.href ? 'bg-white text-forest-900 shadow' : 'text-forest-400 hover:text-forest-700'}`}>{i.label}</Link>
      ))}
    </nav>
  );
}

/** Dia "AAAA-MM-DD" → "DD/MM". */
export const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
