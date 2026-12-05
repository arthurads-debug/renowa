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
    <nav className="tabs no-scrollbar" aria-label="Financeiro">
      {ITEMS.filter((i) => permissions.has(i.perm)).map((i) => (
        <Link key={i.href} href={i.href} aria-current={current === i.href ? 'page' : undefined}
          className="tab">{i.label}</Link>
      ))}
    </nav>
  );
}

/** Dia "AAAA-MM-DD" → "DD/MM". */
export const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
