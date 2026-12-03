import Link from 'next/link';

const TABS = [
  ['/equipe', 'Colaboradores', 'team.read'], ['/equipe/desempenho', 'Desempenho', 'team.read'], ['/equipe/comissoes', 'Comissões', 'commissions.read'],
  ['/equipe/metas', 'Metas', 'goals.manage'], ['/equipe/premiacoes', 'Premiações', null],
] as const;

export function TeamNav({ current, perms }: { current: string; perms: Set<string> }) {
  return (
    <nav className="flex flex-wrap gap-1 rounded-xl bg-forest-50 p-1" aria-label="Seções da equipe">
      {TABS.filter(([, , p]) => !p || perms.has(p)).map(([href, label]) => (
        <Link key={href} href={href} aria-current={href === current ? 'page' : undefined}
          className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${href === current ? 'bg-white text-forest-900 shadow' : 'text-forest-400 hover:text-forest-700'}`}>{label}</Link>))}
    </nav>
  );
}
