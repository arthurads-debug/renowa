import Link from 'next/link';

const ITEMS = [
  { href: '/automacoes', label: 'Funis do WhatsApp' },
  { href: '/automacoes/regras', label: 'Regras automáticas' },
];

export function AutomationsNav({ current }: { current: string }) {
  return (
    <nav className="tabs no-scrollbar w-fit" aria-label="Automações">
      {ITEMS.map((i) => (
        <Link key={i.href} href={i.href} aria-current={current === i.href ? 'page' : undefined} className="tab">{i.label}</Link>
      ))}
    </nav>
  );
}
