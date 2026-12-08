import Link from 'next/link';
import { buildMenu, ROLES, type MenuSection } from '@nutra/shared';
import { NutraLogo } from '@/components/brand/logo';
import { Icon } from '@/components/ui/icons';
import { NavLink } from '@/components/ui/nav-link';
import { MobileMenu } from '@/components/ui/mobile-menu';
import { myOpenTasks, unreadCount } from '@nutra/domain';
import { appContext, asCurrentUser, type AppContext } from '@/lib/session';
import { signOut } from '../login/actions';
import { createDemoAction, deleteDemoAction, switchOrg } from './actions';
import { DemoBanner, DemoButton } from '@/components/demo';
import { ClaudiaDock } from '@/components/claudia';

export const dynamic = 'force-dynamic';
// a Cláudia pode consultar o site algumas vezes antes de responder
export const maxDuration = 60;

/** Ícone próprio de alguns itens; os demais usam um ponto discreto. */
const ITEM_ICON: Record<string, string> = { 'visao-geral': 'principal', 'tempo-real': 'pulse', notificacoes: 'spark', integracoes: 'plug' };

function Sidebar({ ctx, menu, unread }: { ctx: AppContext; menu: MenuSection[]; unread: number }) {
  const initials = (ctx.user.email ?? '?').slice(0, 2).toUpperCase();
  return (
    <>
      <div className="px-4 pb-3 pt-5">
        <Link href="/" className="inline-block px-1 transition-opacity hover:opacity-90"><NutraLogo onDark size={34} /></Link>
        <div className="mt-5 rounded-xl bg-white/[.05] p-2.5">
          {ctx.memberships.length > 1 ? (
            <form action={switchOrg} className="flex gap-1.5">
              <select key={ctx.org.organizationId} name="organizationId" defaultValue={ctx.org.organizationId} aria-label="Organização"
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#0F241D] px-2 py-1.5 text-[13px] font-medium text-white focus:border-lime-300/60 focus:outline-none">
                {ctx.memberships.map((m) => <option key={m.organizationId} value={m.organizationId}>{m.organizationName}{m.isDemo ? ' (fictícia)' : ''}</option>)}
              </select>
              <button className="rounded-lg bg-white/10 px-2.5 text-xs font-semibold text-white transition hover:bg-white/20">Trocar</button>
            </form>
          ) : <p className="truncate px-1 text-sm font-semibold">{ctx.org.organizationName}</p>}
          <p className="mt-1.5 px-1 text-xs text-white/45">{ROLES[ctx.org.role].name}</p>
          {!ctx.memberships.some((m) => m.isDemo) && (
            <DemoButton action={createDemoAction} label="Ver demonstração"
              className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 px-2 py-1.5 text-[11px] font-semibold text-white/70 transition hover:bg-white/10" />
          )}
        </div>
      </div>

      <nav className="no-scrollbar flex-1 space-y-5 overflow-y-auto px-3 pb-6 pt-1" aria-label="Menu principal">
        <div><NavLink href="/" exact><Icon name="home" />Início</NavLink></div>
        {menu.map((section) => (
          <div key={section.key}>
            <p className="px-3 text-[11px] font-semibold text-white/35">{section.label}</p>
            <ul className="mt-1 space-y-px">
              {section.items.map((it) => (
                <li key={it.key}>
                  {it.status === 'available'
                    ? <NavLink href={it.href} exact={it.href === '/equipe' || it.href === '/financeiro' || it.href === '/trafego'}>
                        {ITEM_ICON[it.key] ? <Icon name={ITEM_ICON[it.key]!} /> : <span className="grid h-4 w-4 place-items-center"><span className="h-1 w-1 rounded-full bg-current opacity-50" /></span>}
                        {it.label}
                        {it.key === 'notificacoes' && unread > 0 && <span className="ml-auto rounded-full bg-lime-300 px-1.5 text-[10px] font-bold text-forest-900" aria-label={`${unread} não lidas`}>{unread > 99 ? '99+' : unread}</span>}
                      </NavLink>
                    : <span className="flex cursor-not-allowed items-center justify-between rounded-lg px-3 py-1.5 text-[13px] text-white/25" title="Módulo ainda não implementado" aria-disabled="true">
                        {it.label}<span className="rounded-full border border-white/10 px-1.5 py-px text-[10px]">Fase {it.phase}</span>
                      </span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-white/10 p-3">
        <div className="flex items-center gap-3 rounded-xl px-1.5 py-1">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-lime-200 text-[11px] font-bold text-forest-900">{initials}</span>
          <p className="min-w-0 flex-1 truncate text-xs text-white/60">{ctx.user.email}</p>
          <form action={signOut}>
            <button title="Sair" aria-label="Sair" className="grid h-8 w-8 place-items-center rounded-lg text-white/50 transition hover:bg-white/10 hover:text-white"><Icon name="logout" /></button>
          </form>
        </div>
      </div>
    </>
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await appContext();
  const menu = buildMenu(ctx.permissions);
  const real = ctx.memberships.find((m) => !m.isDemo);
  const unread = ctx.permissions.has('notifications.read') ? await asCurrentUser((tx) => unreadCount(tx, ctx.org.organizationId)).catch(() => 0) : 0;
  const tasks = ctx.permissions.has('tasks.read') ? await asCurrentUser((tx) => myOpenTasks(tx, ctx.org.organizationId)).catch(() => null) : null;
  return (
    <div className="relative flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-[256px] shrink-0 flex-col bg-[#0F241D] text-white lg:flex">
        <Sidebar ctx={ctx} menu={menu} unread={unread} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {ctx.org.isDemo && <DemoBanner organizationId={ctx.org.organizationId} canDelete={ctx.org.role === 'owner'} deleteAction={deleteDemoAction}
          realOrg={real ? { id: real.organizationId, name: real.organizationName } : undefined} switchAction={switchOrg} />}
        {/* Barra superior (celular e tablet) */}
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-forest-100 bg-white/90 px-4 py-2.5 backdrop-blur lg:hidden">
          <Link href="/"><NutraLogo size={28} /></Link>
          <div className="flex items-center gap-2">
            {ctx.permissions.has('integrations.read') && (
              <Link href="/admin/integracoes" aria-label="Integrações" className="grid h-10 w-10 place-items-center rounded-xl border border-forest-100 bg-white text-forest-800"><Icon name="plug" className="h-5 w-5" /></Link>
            )}
            <MobileMenu><Sidebar ctx={ctx} menu={menu} unread={unread} /></MobileMenu>
          </div>
        </header>
        <main className="app-main relative flex-1 px-4 py-6 sm:px-8 sm:py-8 lg:px-10 lg:py-10">
          <div className="mx-auto max-w-6xl">{children}</div>
        </main>
      </div>
      <ClaudiaDock canSetup={ctx.permissions.has('ai.manage')} tasks={tasks} unread={unread} />
    </div>
  );
}
