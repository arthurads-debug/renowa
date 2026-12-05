import Link from 'next/link';

const TABS = [
  ['/equipe', 'Colaboradores', 'team.read'], ['/equipe/desempenho', 'Desempenho', 'team.read'], ['/equipe/comissoes', 'Comissões', 'commissions.read'],
  ['/equipe/metas', 'Metas', 'goals.manage'], ['/equipe/premiacoes', 'Premiações', null],
] as const;

export function TeamNav({ current, perms }: { current: string; perms: Set<string> }) {
  return (
    <nav className="tabs no-scrollbar" aria-label="Seções da equipe">
      {TABS.filter(([, , p]) => !p || perms.has(p)).map(([href, label]) => (
        <Link key={href} href={href} aria-current={href === current ? 'page' : undefined}
          className="tab">{label}</Link>))}
    </nav>
  );
}
