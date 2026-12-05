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
    <nav className="tabs no-scrollbar" aria-label="Marketing">
      {ITEMS.filter((i) => permissions.has(i.perm)).map((i) => (
        <Link key={i.href} href={i.href} aria-current={current === i.href ? 'page' : undefined}
          className="tab">{i.label}</Link>
      ))}
    </nav>
  );
}

export const roasText = (v: number | null) => (v === null ? '—' : `${v.toFixed(2).replace('.', ',')}×`);
