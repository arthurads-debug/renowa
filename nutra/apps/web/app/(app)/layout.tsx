import Link from 'next/link';
import { buildMenu, ROLES } from '@nutra/shared';
import { NutraLogo } from '@/components/brand/logo';
import { Icon } from '@/components/ui/icons';
import { NavLink } from '@/components/ui/nav-link';
import { unreadCount } from '@nutra/domain';
import { appContext, asCurrentUser } from '@/lib/session';
import { signOut } from '../login/actions';
import { createDemoAction, deleteDemoAction, switchOrg } from './actions';
import { DemoBanner, DemoButton } from '@/components/demo';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await appContext();
  const menu = buildMenu(ctx.permissions);
  const unread = ctx.permissions.has('notifications.read') ? await asCurrentUser((tx) => unreadCount(tx, ctx.org.organizationId)).catch(() => 0) : 0;
  const initials = (ctx.user.email ?? '?').slice(0, 2).toUpperCase();
  return (
    <div className="relative flex min-h-screen">
      <div className="aurora" />

      <aside className="grain sticky top-0 hidden h-screen w-[272px] shrink-0 flex-col overflow-hidden text-white lg:flex"
        style={{ background: 'radial-gradient(120% 50% at 0% 0%, rgba(68,144,79,.45), transparent 60%), radial-gradient(80% 40% at 100% 100%, rgba(158,220,94,.14), transparent 60%), linear-gradient(180deg,#17352B,#0E211B 60%,#081510)' }}>
        <div className="px-5 pb-4 pt-6">
          <NavHome />
          <div className="mt-6 rounded-2xl border border-white/10 bg-white/[.04] p-3">
            <p className="text-[10px] font-semibold uppercase tracking-[.18em] text-lime-300/60">Organização</p>
            {ctx.memberships.length > 1 ? (
              <form action={switchOrg} className="mt-2 flex gap-1.5">
                <select name="organizationId" defaultValue={ctx.org.organizationId} aria-label="Organização"
                  className="w-full rounded-lg border border-white/10 bg-forest-900 px-2 py-1.5 text-xs text-white focus:border-lime-300/60 focus:outline-none">
                  {ctx.memberships.map((m) => <option key={m.organizationId} value={m.organizationId}>{m.organizationName}{m.isDemo ? ' (fictícia)' : ''}</option>)}
                </select>
                <button className="rounded-lg bg-lime-300 px-2.5 text-xs font-semibold text-forest-900 transition hover:bg-lime-200">Ir</button>
              </form>
            ) : <p className="mt-1 truncate text-sm font-semibold">{ctx.org.organizationName}</p>}
            <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-white/55">
              <span className="relative flex h-1.5 w-1.5"><span className="absolute inset-0 animate-pulseRing rounded-full bg-lime-300" /><span className="relative h-1.5 w-1.5 rounded-full bg-lime-300" /></span>
              {ROLES[ctx.org.role].name}
            </p>
            {!ctx.memberships.some((m) => m.isDemo) && (
              <DemoButton action={createDemoAction} label="Ver demonstração (dados fictícios)"
                className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-lime-300/30 px-2 py-1.5 text-[11px] font-semibold text-lime-200 transition hover:bg-lime-300/10" />
            )}
          </div>
        </div>

        <nav className="no-scrollbar flex-1 space-y-5 overflow-y-auto px-3 pb-6 [mask-image:linear-gradient(transparent,black_16px,black_calc(100%-24px),transparent)]" aria-label="Menu principal">
          <div className="pt-2"><NavLink href="/" exact><Icon name="home" />Início</NavLink></div>
          {menu.map((section) => (
            <div key={section.key}>
              <p className="flex items-center gap-2 px-3 text-[10px] font-semibold uppercase tracking-[.18em] text-white/30">
                <Icon name={section.key} className="h-3 w-3" />{section.label}
              </p>
              <ul className="mt-1.5 space-y-0.5">
                {section.items.map((it) => (
                  <li key={it.key}>
                    {it.status === 'available'
                      ? <NavLink href={it.href} exact={it.href === "/equipe" || it.href === "/financeiro"}><span className="h-1 w-1 rounded-full bg-current opacity-50" />{it.label}
                          {it.key === 'notificacoes' && unread > 0 && <span className="ml-auto rounded-full bg-lime-300 px-1.5 text-[10px] font-bold text-forest-900" aria-label={`${unread} não lidas`}>{unread > 99 ? '99+' : unread}</span>}</NavLink>
                      : <span className="flex cursor-not-allowed items-center justify-between rounded-xl px-3 py-1.5 text-[13px] text-white/25" title="Módulo ainda não implementado" aria-disabled="true">
                          {it.label}<span className="rounded-full border border-white/10 px-1.5 py-px text-[10px] text-white/30">Fase {it.phase}</span>
                        </span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-white/10 p-4">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-lime-200 to-leaf-400 text-xs font-bold text-forest-900">{initials}</span>
            <p className="min-w-0 flex-1 truncate text-xs text-white/60">{ctx.user.email}</p>
            <form action={signOut}>
              <button title="Sair" aria-label="Sair" className="grid h-8 w-8 place-items-center rounded-lg text-white/50 transition hover:bg-white/10 hover:text-lime-300"><Icon name="logout" /></button>
            </form>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {ctx.org.isDemo && <DemoBanner organizationId={ctx.org.organizationId} canDelete={ctx.org.role === 'owner'} deleteAction={deleteDemoAction} />}
        {/* Barra superior (celular) */}
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-forest-100/60 bg-paper/70 px-4 py-3 backdrop-blur-xl lg:hidden">
          <NutraLogo size={30} />
          <details className="relative">
            <summary className="cursor-pointer list-none rounded-lg border border-forest-200 px-3 py-1.5 text-xs font-semibold text-forest-800">Menu</summary>
            <div className="absolute right-0 mt-2 max-h-[70vh] w-64 overflow-y-auto rounded-2xl bg-forest-900 p-3 shadow-lift">
              <NavLink href="/" exact>Início</NavLink>
              {menu.flatMap((s) => s.items.filter((i) => i.status === 'available')).map((it) => <NavLink key={it.key} href={it.href}>{it.label}{it.key === 'notificacoes' && unread > 0 ? ` (${unread})` : ''}</NavLink>)}
              <form action={signOut} className="mt-2 border-t border-white/10 pt-2"><button className="nav-link w-full">Sair</button></form>
            </div>
          </details>
        </header>
        <main className="app-main relative flex-1 px-4 py-6 sm:px-8 sm:py-10 lg:px-12">
          <div className="mx-auto max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
}

function NavHome() {
  return <Link href="/" className="inline-block transition-opacity hover:opacity-90"><NutraLogo onDark size={38} /></Link>;
}
