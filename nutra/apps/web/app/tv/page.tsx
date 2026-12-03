import { redirect } from 'next/navigation';
import { realtimeSnapshot } from '@nutra/domain';
import { formatBRL } from '@nutra/shared';
import { appContext, asCurrentUser } from '@/lib/session';
import { NutraLogo } from '@/components/brand/logo';
import { AutoRefresh } from '@/components/ui/auto-refresh';

export const metadata = { title: 'Modo TV' };
export const dynamic = 'force-dynamic';

/** Painel para TV da operação. Sem dados de clientes; nomes só para quem tem realtime.read. */
export default async function Tv() {
  const ctx = await appContext();
  if (!ctx.permissions.has('realtime.tv') && !ctx.permissions.has('realtime.read')) redirect('/sem-acesso');
  const s = await asCurrentUser((tx) => realtimeSnapshot(tx, ctx.org.organizationId));
  const max = Math.max(1, ...s.hourly.map((h) => h.cents));
  const nowHour = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Belem' }).format(new Date()));
  return (
    <main className="grain relative flex min-h-screen flex-col gap-8 overflow-hidden p-10 text-white"
      style={{ background: 'radial-gradient(80% 60% at 10% 0%, rgba(68,144,79,.5), transparent 60%), radial-gradient(60% 50% at 100% 100%, rgba(158,220,94,.18), transparent 60%), #081510' }}>
      <header className="flex items-center justify-between">
        <NutraLogo onDark size={44} />
        <div className="text-right"><p className="text-lg font-semibold">{ctx.org.organizationName}</p><AutoRefresh seconds={20} dark /></div>
      </header>
      <section className="grid gap-6 md:grid-cols-4">
        {[['Vendido hoje', formatBRL(s.cents)], ['Pedidos', String(s.orders)], ['Última hora', String(s.lastHour)], ['Entregues hoje', String(s.deliveredToday)]].map(([l, v]) => (
          <div key={l} className="glass-dark rounded-3xl p-6"><p className="text-sm uppercase tracking-widest text-lime-300/70">{l}</p><p className="text-gradient mt-2 text-5xl font-extrabold" style={{ fontStretch: '115%' }}>{v}</p></div>))}
      </section>
      <section className="glass-dark flex flex-1 flex-col rounded-3xl p-6">
        <p className="mb-4 text-sm uppercase tracking-widest text-lime-300/70">Vendas por hora</p>
        <div className="flex flex-1 items-end gap-1.5">{s.hourly.map((h) => (
          <div key={h.hour} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
            <div className={`w-full origin-bottom animate-barUp rounded-t-lg ${h.hour === nowHour ? 'bg-gradient-to-t from-lime-400 to-lime-200 shadow-[0_0_24px_#9EDC5E]' : 'bg-gradient-to-t from-leaf-600 to-leaf-400'}`}
              style={{ height: `${Math.max(2, (h.cents / max) * 100)}%`, animationDelay: `${h.hour * 25}ms` }} title={formatBRL(h.cents)} />
            <span className="text-[11px] text-white/40">{String(h.hour).padStart(2, '0')}</span>
          </div>))}
        </div>
      </section>
      {s.ranking.length > 0 && (
        <section className="grid gap-4 md:grid-cols-3">{s.ranking.slice(0, 3).map((r, i) => (
          <div key={r.name + i} className="glass-dark flex items-center gap-4 rounded-3xl p-5">
            <span className="text-4xl">{['🥇', '🥈', '🥉'][i]}</span>
            <div><p className="text-xl font-bold">{r.name}</p><p className="text-lime-300">{formatBRL(r.cents)} · {r.orders} pedidos</p></div>
          </div>))}
        </section>
      )}
    </main>
  );
}
