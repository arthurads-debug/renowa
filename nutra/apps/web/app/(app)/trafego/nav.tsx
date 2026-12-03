import Link from 'next/link';
import type { Permission } from '@nutra/shared';

const ITEMS: { href: string; label: string; perm: Permission }[] = [
  { href: '/trafego', label: 'Resultado', perm: 'marketing.read' },
  { href: '/trafego/campanhas', label: 'Campanhas', perm: 'marketing.read' },
  { href: '/trafego/investimento', label: 'Investimento', perm: 'marketing.read' },
  { href: '/trafego/conexoes', label: 'Conexões', perm: 'marketing.read' },
  { href: '/tracking', label: 'Tracking', perm: 'tracking.read' },
];

export function MarketingNav({ current, permissions }: { current: string; permissions: Set<string> }) {
  return (
    <nav className="no-scrollbar -mx-1 flex gap-1 overflow-x-auto rounded-xl bg-forest-50 p-1" aria-label="Marketing">
      {ITEMS.filter((i) => permissions.has(i.perm)).map((i) => (
        <Link key={i.href} href={i.href} aria-current={current === i.href ? 'page' : undefined}
          className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold transition ${current === i.href ? 'bg-white text-forest-900 shadow' : 'text-forest-400 hover:text-forest-700'}`}>{i.label}</Link>
      ))}
    </nav>
  );
}

export const roasText = (v: number | null) => (v === null ? '—' : `${v.toFixed(2).replace('.', ',')}×`);
