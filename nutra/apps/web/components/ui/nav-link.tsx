'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

/** Item de menu com indicador da página atual. */
export function NavLink({ href, children, exact = false }: { href: string; children: React.ReactNode; exact?: boolean }) {
  const path = usePathname();
  const active = exact ? path === href : path === href || path.startsWith(`${href}/`);
  return <Link href={href} className="nav-link" aria-current={active ? 'page' : undefined}>{children}</Link>;
}
