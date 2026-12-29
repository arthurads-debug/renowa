import Link from 'next/link';
import { buildMenu, desktopNav, mobileNav, ROLES, type NavEntry } from '@nutra/shared';
import { NutraLogo } from '@/components/brand/logo';
import { Icon } from '@/components/ui/icons';
import { SidebarNav } from '@/components/ui/sidebar-nav';
import { MobileTabs, MobileTop } from '@/components/ui/mobile-nav';
import { ScrollActive } from '@/components/ui/scroll-active';
import { ThemeToggle } from '@/components/ui/theme-picker';
import { importantUnread, myOpenTasks, unreadCount } from '@nutra/domain';
import { appContext, asCurrentUser, screenRole, type AppContext } from '@/lib/session';
import { signOut } from '../login/actions';
import { deleteDemoAction, switchOrg, switchView } from './actions';
import { DemoBanner } from '@/components/demo';
import { ClaudiaDock } from '@/components/claudia';
import { TableLabels } from '@/components/ui/table-labels';

export const dynamic = 'force-dynamic';
// a Nina pode consultar o site algumas vezes antes de responder
export const maxDuration = 60;

function Sidebar({ ctx, nav, unread, view }: { ctx: AppContext; nav: NavEntry[]; unread: number; view: string }) {
  const roleText = `${ROLES[ctx.org.role].name}${ctx.org.role === 'owner' && view === 'seller' ? ' · vendo como vendedor' : ''}`;
  const initials = (ctx.user.email ?? '?').slice(0, 2).toUpperCase();
  return (
    <>
      <div className="px-4 pb-3 pt-5">
        <Link href="/" className="inline-block px-1 transition-opacity hover:opacity-90"><NutraLogo onDark size={34} /></Link>
        <div className="mt-5 px-1">
          {ctx.memberships.length > 1 ? (
            <form action={switchOrg} className="flex gap-1.5">
              <select key={ctx.org.organizationId} name="organizationId" defaultValue={ctx.org.organizationId} aria-label="Organização"
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#0F241D] px-2 py-1.5 text-[13px] font-medium text-white focus:border-lime-300/60 focus:outline-none">
                {ctx.memberships.map((m) => <option key={m.organizationId} value={m.organizationId}>{m.organizationName}{m.isDemo ? ' (fictícia)' : ''}</option>)}
              </select>
              <button className="rounded-lg bg-white/10 px-2.5 text-xs font-semibold text-white transition hover:bg-white/20">Trocar</button>
            </form>
          ) : <div className="flex items-center gap-2.5"><span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-lime-300 text-xs font-extrabold text-forest-900">{ctx.org.organizationName.split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase()}</span>
            <span className="min-w-0"><b className="block truncate text-sm font-semibold leading-tight">{ctx.org.organizationName}</b><span className="text-xs text-white/60">{roleText}</span></span></div>}
          {ctx.memberships.length > 1 && <p className="mt-1.5 px-1 text-xs text-white/60">{roleText}</p>}
          {ctx.org.role === 'owner' && (
            <form action={switchView} className="mt-2">
              <input type="hidden" name="view" value={view === 'seller' ? 'owner' : 'seller'} />
              <button className={`inline-flex w-full items-center justify-center gap-1.5 rounded-full px-2 py-1.5 text-[11.5px] font-semibold transition ${view === 'seller' ? 'bg-lime-300 text-forest-900 hover:bg-lime-200' : 'border border-lime-300/40 text-lime-200 hover:bg-lime-300/10'}`}>
                <Icon name={view === 'seller' ? 'shield' : 'users'} className="h-3.5 w-3.5" />
                {view === 'seller' ? 'Voltar ao perfil de proprietário' : 'Ir para o perfil de vendedor'}
              </button>
            </form>
          )}
        </div>
      </div>

      <SidebarNav nav={nav} unread={unread} />
      {/* lugar da Nina: o botão dela (ClaudiaDock) fica fixo aqui no computador */}
      <div aria-hidden className="h-[70px] shrink-0" />

      <div className="border-t border-white/10 p-3">
        <div className="flex items-center gap-3 rounded-xl px-1.5 py-1">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-lime-200 text-[11px] font-bold text-forest-900">{initials}</span>
          <p className="min-w-0 flex-1 truncate text-xs text-white/60">{ctx.user.email}</p>
          <ThemeToggle />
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
  const view = await screenRole(ctx);
  const menu = buildMenu(ctx.permissions, view);
  const nav = mobileNav(menu);
  const name = (await asCurrentUser((tx) => tx.query<{ n: string | null }>('select full_name as n from public.profiles where id = auth.uid()')).then((r) => r.rows[0]?.n?.trim().split(/\s+/)[0]).catch(() => undefined)) || ctx.org.organizationName;
  const real = ctx.memberships.find((m) => !m.isDemo);
  const unread = ctx.permissions.has('notifications.read') ? await asCurrentUser((tx) => unreadCount(tx, ctx.org.organizationId)).catch(() => 0) : 0;
  const alerts = ctx.permissions.has('notifications.read') ? await asCurrentUser((tx) => importantUnread(tx, ctx.org.organizationId)).catch(() => 0) : 0;
  const tasks = ctx.permissions.has('tasks.read') ? await asCurrentUser((tx) => myOpenTasks(tx, ctx.org.organizationId)).catch(() => null) : null;
  return (
    <div className="app-root relative flex min-h-screen">
      {/* no app instalado, a barra de status do aparelho fica sobre esta faixa */}
      <div aria-hidden className="fixed inset-x-0 top-0 z-30 h-[env(safe-area-inset-top)] bg-[#0F241D] lg:hidden" />
      <aside className="glow glow-soft sticky top-0 hidden h-screen w-[256px] shrink-0 flex-col overflow-hidden text-white lg:flex">
        <Sidebar ctx={ctx} nav={desktopNav(menu)} unread={unread} view={view} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {ctx.org.isDemo && <DemoBanner organizationId={ctx.org.organizationId} canDelete={ctx.org.role === 'owner'} deleteAction={deleteDemoAction}
          realOrg={real ? { id: real.organizationId, name: real.organizationName } : undefined} switchAction={switchOrg} />}
        <main className="app-main relative min-w-0 flex-1 px-4 pb-[calc(8.5rem+env(safe-area-inset-bottom))] pt-[calc(1rem+env(safe-area-inset-top))] sm:px-8 lg:px-9 lg:py-8">
          <MobileTop nav={nav} name={name} unread={unread} canOrder={ctx.permissions.has('orders.create')} canNotify={ctx.permissions.has('notifications.read')}>
            <div className="mx-auto min-w-0 max-w-[1240px]">{children}</div>
          </MobileTop>
        </main>
      </div>
      <MobileTabs nav={nav} unread={unread} />
      <ScrollActive />
      <TableLabels />
      <ClaudiaDock canSetup={ctx.permissions.has('ai.manage')} tasks={tasks} unread={alerts} />
    </div>
  );
}
