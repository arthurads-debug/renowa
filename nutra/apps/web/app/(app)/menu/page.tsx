import Link from 'next/link';
import { cookies } from 'next/headers';
import { myProfile } from '@nutra/domain';
import { buildMenu, MENU, mobileNav, ROLES, type MenuItem } from '@nutra/shared';
import { Avatar } from '@/components/ui/avatar';
import { Icon } from '@/components/ui/icons';
import { MenuRow, MenuSearch, type MenuEntry } from '@/components/ui/menu-search';
import { ITEM_ICON } from '@/components/ui/sidebar-nav-icons';
import { ThemePicker } from '@/components/ui/theme-picker';
import { appContext, asCurrentUser, screenRole } from '@/lib/session';
import { THEME_COOKIE, themeFrom } from '@/lib/theme';
import { signOut } from '../../login/actions';
import { switchOrg, switchView } from '../actions';

export const metadata = { title: 'Menu' };

/** Aba Menu do celular: busca de telas, aparência, conta e o que não está nas outras abas. */
export default async function Page() {
  const ctx = await appContext();
  const view = await screenRole(ctx);
  const nav = mobileNav(buildMenu(ctx.permissions, view));
  const theme = themeFrom((await cookies()).get(THEME_COOKIE)?.value);
  const entry = (where: string) => (i: MenuItem): MenuEntry => ({ label: i.label, href: i.href, icon: ITEM_ICON[i.key] ?? 'spark', where });
  const all = [...nav.home.map(entry('Início')), ...nav.tabs.flatMap((t) => t.subs.flatMap((s) => s.items.map(entry(t.label)))), ...nav.groups.flatMap((g) => g.items.map(entry(g.label)))];
  const order = new Map(MENU.flatMap((s) => s.items).map((i, n) => [i.label, n]));
  all.sort((a, b) => (order.get(a.label) ?? 0) - (order.get(b.label) ?? 0));
  all.push({ label: 'Meu perfil', href: '/perfil', icon: 'users', where: 'Sua conta' });
  const me = await asCurrentUser((tx) => myProfile(tx, ctx.org.organizationId));
  const group = (label: string, items: MenuItem[]) => items.length > 0 && (
    <section key={label} className="card !pb-1.5 !pt-4"><h2 className="text-sm font-bold text-forest-900">{label}</h2><ul className="mt-1 divide-y divide-forest-100">{items.map((i) => <MenuRow key={i.key} x={entry(label)(i)} />)}</ul></section>
  );
  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <div><h1 className="text-[27px] font-bold leading-tight tracking-tight text-forest-900">Menu</h1><p className="text-[13px] text-forest-500">Encontre qualquer tela</p></div>
      <MenuSearch all={all}>
        <section className="card !p-4">
          <div className="mb-3 flex items-center gap-3"><span className="m-lime grid h-10 w-10 place-items-center rounded-2xl"><Icon name="sun" className="h-5 w-5" /></span>
            <div><h2 className="font-bold leading-tight text-forest-900">Aparência</h2><p className="text-xs text-forest-500">Vale neste aparelho. Automático segue o celular.</p></div></div>
          <ThemePicker initial={theme} />
        </section>
        {group('Início', nav.home)}
        {nav.groups.map((g) => group(g.label, g.items))}
        <section className="card space-y-3 !p-4" aria-label="Conta">
          <Link href="/perfil" className="flex items-center gap-3">
            <Avatar userId={ctx.user.id} name={me.name} email={ctx.user.email} photo={me.photo} className="h-12 w-12 rounded-2xl text-sm" />
            <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-forest-900">{me.name ?? ctx.user.email}</p><p className="text-xs text-forest-500">{ctx.org.organizationName} · {ROLES[ctx.org.role].name}{ctx.org.role === 'owner' && view === 'seller' ? ', vendo como vendedor' : ''}</p>
              <p className="text-xs font-semibold text-leaf-600">{me.name ? 'Ver perfil' : 'Completar perfil'}</p></div>
            <Icon name="next" className="h-4 w-4 text-forest-400" />
          </Link>
          {ctx.memberships.length > 1 && (
            <form action={switchOrg} className="flex gap-2">
              <select key={ctx.org.organizationId} name="organizationId" defaultValue={ctx.org.organizationId} aria-label="Organização" className="input min-w-0 flex-1">
                {ctx.memberships.map((m) => <option key={m.organizationId} value={m.organizationId}>{m.organizationName}{m.isDemo ? ' (fictícia)' : ''}</option>)}
              </select>
              <button className="btn-secondary">Trocar</button>
            </form>
          )}
          {ctx.org.role === 'owner' && (
            <form action={switchView}><input type="hidden" name="view" value={view === 'seller' ? 'owner' : 'seller'} />
              <button className="btn-secondary w-full"><Icon name={view === 'seller' ? 'shield' : 'users'} />{view === 'seller' ? 'Voltar ao perfil de proprietário' : 'Ir para o perfil de vendedor'}</button></form>
          )}
          <form action={signOut}><button className="btn-secondary w-full"><Icon name="logout" />Sair</button></form>
        </section>
      </MenuSearch>
    </div>
  );
}
