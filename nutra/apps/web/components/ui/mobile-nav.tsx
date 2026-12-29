'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { mobilePlace, type MobileNav } from '@nutra/shared';
import { NutraMark } from '@/components/brand/logo';
import { Icon } from './icons';

/** Telas de uma tarefa só (lançar pedido, conversa aberta): sem a barra de abas, para o botão principal ficar livre. */
const FOCUS = /^\/(vendedor\/pedido|pedidos\/novo|atendimentos\/[0-9a-f-]{36})$/;

/** Barra de abas do celular e tablet (o computador usa o menu lateral). */
export function MobileTabs({ nav, unread }: { nav: MobileNav; unread: number }) {
  const path = usePathname();
  if (FOCUS.test(path)) return null;
  const { tab } = mobilePlace(nav, path);
  return (
    <nav className="m-nav" aria-label="Abas">
      {nav.tabs.map((t) => (
        <Link key={t.key} href={t.href} aria-current={t.key === tab ? 'page' : undefined}>
          <span><Icon name={t.icon} className="h-5 w-5" />{t.key === 'inicio' && unread > 0 && <i aria-label={`${unread} aviso(s) não lido(s)`} />}</span>{t.label}
        </Link>
      ))}
    </nav>
  );
}

/** Topo das telas no celular: título da aba, subabas e botão de voltar nas telas internas. */
export function MobileTop({ nav, name, unread, canOrder, canNotify, children }: { nav: MobileNav; name: string; unread: number; canOrder: boolean; canNotify: boolean; children: React.ReactNode }) {
  const path = usePathname();
  const { tab, sub, item, exact } = mobilePlace(nav, path);
  const t = nav.tabs.find((x) => x.key === tab)!;
  const home = path === '/' || path === '/vendedor';
  const profile = path === '/perfil';
  const covered = home || (exact && (item !== undefined || profile)); // o título da tela já aparece aqui em cima
  const back = profile ? '/menu' : item && exact ? (tab === 'menu' ? '/menu' : '/') : item?.href ?? (path === '/vendedor/pedido' ? '/pedidos' : '/');
  const inTab = sub && exact;
  return (
    <div data-covered={covered || undefined} className="contents">
      <div className="mb-3 space-y-3 lg:hidden">
        {home ? (
          <div className="flex items-center gap-3">
            <NutraMark size={42} />
            <div className="min-w-0 flex-1"><p className="text-xs text-forest-500">Olá</p><p className="truncate text-[17px] font-bold leading-tight text-forest-900">{name}</p></div>
            {canNotify && <Link href="/notificacoes" className="m-round relative" aria-label={unread ? `Notificações: ${unread} não lidas` : 'Notificações'}><Icon name="bell" className="h-5 w-5" />
              {unread > 0 && <i className="absolute right-2.5 top-2 h-2.5 w-2.5 rounded-full bg-leaf-500 ring-2 ring-[rgb(var(--card))]" />}</Link>}
          </div>
        ) : inTab ? (
          <>
            <div className="flex min-h-[44px] items-center gap-3">
              <h1 className="flex-1 text-[27px] font-bold leading-tight tracking-tight text-forest-900">{t.label}</h1>
              {tab === 'vendas' && canOrder && <Link href="/vendedor/pedido" className="m-round m-lime" aria-label="Lançar pedido"><Icon name="plus" className="h-5 w-5" /></Link>}
            </div>
            <nav className="m-chips" aria-label={`Seções de ${t.label}`}>
              {t.subs.map((s) => <Link key={s.label} href={s.href} aria-current={s === sub ? 'page' : undefined}>{s.label}</Link>)}
            </nav>
            {/* subabas com mais de uma tela e sem menu próprio dentro da página */}
            {sub.items.length > 1 && !['Anúncios', 'Financeiro'].includes(sub.label) && (
              <nav className="m-seg bg-[rgb(var(--card))]" aria-label={sub.label}>
                {sub.items.map((x, i) => <Link key={x.key} href={i === 0 ? sub.href : x.href} aria-current={x === item ? 'page' : undefined}>{x.label}</Link>)}
              </nav>
            )}
          </>
        ) : path === '/menu' ? null : (
          <div className="flex items-center gap-3">
            <Link href={back} className="m-round" aria-label="Voltar"><Icon name="back" className="h-5 w-5" /></Link>
            {covered && <h1 className="flex-1 text-[22px] font-bold leading-tight tracking-tight text-forest-900">{profile ? 'Meu perfil' : item!.label}</h1>}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
