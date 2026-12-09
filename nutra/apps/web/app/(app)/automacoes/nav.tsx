import Link from 'next/link';

const ITEMS = [
  { href: '/automacoes', label: 'Visão geral' },
  { href: '/automacoes/fluxos', label: 'Meus fluxos' },
  { href: '/automacoes/modelos', label: 'Modelos' },
  { href: '/automacoes/execucoes', label: 'Execuções' },
  { href: '/automacoes/logs', label: 'Logs e erros' },
  { href: '/automacoes/agentes', label: 'Agentes de IA' },
  { href: '/automacoes/credenciais', label: 'Credenciais' },
  { href: '/automacoes/configuracoes', label: 'Configurações' },
  { href: '/automacoes/funis', label: 'Funis do WhatsApp' },
  { href: '/automacoes/regras', label: 'Regras automáticas' },
];

export function AutomationsNav({ current }: { current: string }) {
  return (
    <nav className="tabs no-scrollbar max-w-full overflow-x-auto" aria-label="Automações">
      {ITEMS.map((i) => (
        <Link key={i.href} href={i.href} aria-current={current === i.href ? 'page' : undefined} className="tab">{i.label}</Link>
      ))}
    </nav>
  );
}
