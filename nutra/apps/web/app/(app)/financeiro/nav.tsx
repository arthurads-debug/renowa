import Link from 'next/link';
import type { Permission } from '@nutra/shared';

const DAILY: { href: string; label: string; perm: Permission }[] = [
  { href: '/financeiro', label: 'Visão geral', perm: 'finance.read' },
  { href: '/financeiro/receber', label: 'Receber de clientes', perm: 'finance.read' },
  { href: '/financeiro/pagar', label: 'Despesas', perm: 'finance.read' },
  { href: '/financeiro/frustrados', label: 'Frustrados', perm: 'finance.read' },
];
const REPORTS: { href: string; label: string; perm: Permission }[] = [
  { href: '/financeiro/pagamentos', label: 'Recebimentos', perm: 'finance.read' },
  { href: '/financeiro/conciliacao', label: 'Conciliação', perm: 'finance.reconcile' },
  { href: '/financeiro/dre', label: 'DRE', perm: 'finance.read' },
  { href: '/financeiro/notas', label: 'Notas fiscais', perm: 'invoices.manage' },
];

/** Atalhos do financeiro em dois grupos: o dia a dia (receber, despesas, frustrados) e as consultas. Só o que o cargo pode abrir. */
export function FinanceNav({ current, permissions }: { current: string; permissions: Set<string> }) {
  const link = (i: { href: string; label: string }) => (
    <Link key={i.href} href={i.href} aria-current={current === i.href ? 'page' : undefined} className="tab">{i.label}</Link>
  );
  const reports = REPORTS.filter((i) => permissions.has(i.perm));
  return (
    <nav className={`tabs no-scrollbar items-center ${current === '/financeiro/dre' ? 'max-lg:!hidden' : ''}`} aria-label="Financeiro">
      {DAILY.filter((i) => permissions.has(i.perm)).map(link)}
      {reports.length > 0 && <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-forest-200" />}
      {reports.map(link)}
    </nav>
  );
}

/** Dia "AAAA-MM-DD" → "DD/MM". */
export const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
