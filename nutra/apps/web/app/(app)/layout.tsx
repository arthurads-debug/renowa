import Link from 'next/link';
import { buildMenu, ROLES } from '@nutra/shared';
import { appContext } from '@/lib/session';
import { signOut } from '../login/actions';
import { switchOrg } from './actions';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await appContext();
  const menu = buildMenu(ctx.permissions);
  return (
    <div className="flex min-h-screen">
      <aside className="w-64 shrink-0 border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 p-4">
          <Link href="/" className="text-lg font-semibold text-brand-700">Nutra</Link>
          {ctx.memberships.length > 1 ? (
            <form action={switchOrg} className="mt-2 flex gap-1">
              <select name="organizationId" defaultValue={ctx.org.organizationId} className="input py-1 text-xs" aria-label="Organização">
                {ctx.memberships.map((m) => <option key={m.organizationId} value={m.organizationId}>{m.organizationName}</option>)}
              </select>
              <button className="btn-secondary px-2 py-1 text-xs">Ir</button>
            </form>
          ) : <p className="mt-1 text-sm text-slate-600">{ctx.org.organizationName}</p>}
          <p className="mt-1 text-xs text-slate-500">{ROLES[ctx.org.role].name}</p>
        </div>
        <nav className="space-y-4 p-3 text-sm" aria-label="Menu principal">
          {menu.map((section) => (
            <div key={section.key}>
              <p className="px-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{section.label}</p>
              <ul className="mt-1">
                {section.items.map((it) => (
                  <li key={it.key}>
                    {it.status === 'available'
                      ? <Link href={it.href} className="block rounded px-2 py-1 text-slate-700 hover:bg-brand-50 hover:text-brand-800">{it.label}</Link>
                      : <span className="flex items-center justify-between rounded px-2 py-1 text-slate-400" title="Módulo ainda não implementado" aria-disabled="true">
                          {it.label}<span className="badge bg-slate-100 text-slate-500">Fase {it.phase}</span>
                        </span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="border-t border-slate-200 p-3 text-xs text-slate-500">
          <p className="truncate">{ctx.user.email}</p>
          <form action={signOut}><button className="mt-1 text-brand-700 underline">Sair</button></form>
        </div>
      </aside>
      <main className="flex-1 p-6">{children}</main>
    </div>
  );
}
