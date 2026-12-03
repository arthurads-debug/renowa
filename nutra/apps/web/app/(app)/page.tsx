import { MENU, ROLES } from '@nutra/shared';
import { NutraScene } from '@/components/three/nutra-scene';
import { CountUp } from '@/components/ui/count-up';
import { Icon } from '@/components/ui/icons';
import { Spotlight } from '@/components/ui/spotlight';
import { redirect } from 'next/navigation';
import { appContext } from '@/lib/session';

export const metadata = { title: 'Início' };

const PHASES: Record<number, string> = {
  1: 'Fundação', 2: 'Cadastros e pedidos', 3: 'WhatsApp', 4: 'Automações', 5: 'Paylog',
  6: 'Marketing', 7: 'Financeiro', 8: 'Equipe', 9: 'Tempo real', 10: 'IA',
};

function greeting() {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Belem' }).format(new Date()));
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

export default async function Home() {
  const ctx = await appContext();
  // Conta só de TV (sem nenhuma outra tela) vai direto para o painel.
  if (ctx.permissions.size === 1 && ctx.permissions.has('realtime.tv')) redirect('/tv');
  const items = MENU.flatMap((s) => s.items.map((i) => ({ ...i, section: s.label, sectionKey: s.key })));
  const available = items.filter((i) => i.status === 'available').length;
  const access = items.filter((i) => ctx.permissions.has(i.permission)).length;
  const phases = Array.from({ length: 10 }, (_, k) => {
    const n = k + 1;
    const mods = items.filter((i) => i.phase === n);
    return { n, name: PHASES[n], total: mods.length, done: mods.filter((m) => m.status === 'available').length };
  });
  const progress = Math.round((available / items.length) * 100);
  const delivered = phases.filter((p) => p.total > 0 && p.done === p.total).map((p) => p.n);
  const lastDelivered = delivered.length ? Math.max(...delivered) : 0;

  return (
    <div className="space-y-8">
      {/* Hero */}
      <section className="card-dark grain relative min-h-[300px] !p-0 sm:min-h-[340px]">
        <div className="absolute inset-y-0 right-0 w-full sm:w-[62%]"><NutraScene variant="compact" /></div>
        <div className="relative z-10 flex h-full min-h-[300px] max-w-xl flex-col justify-between p-7 sm:min-h-[340px] sm:p-10">
          <div>
            <p className="page-eyebrow !text-lime-300/80">{greeting()}</p>
            <h1 className="mt-3 text-4xl font-extrabold leading-[1] sm:text-5xl" style={{ fontStretch: '118%' }}>
              Início
            </h1>
            <p className="mt-3 text-sm text-white/60">{ctx.org.organizationName} · seu cargo: <span className="text-lime-200">{ROLES[ctx.org.role].name}</span></p>
          </div>
          <div className="mt-8 max-w-sm">
            <div className="flex items-baseline justify-between text-xs text-white/55">
              <span>Construção do sistema</span><span className="font-mono text-lime-200">{progress}%</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
              <div className="h-full origin-left animate-grow rounded-full bg-gradient-to-r from-leaf-400 via-lime-300 to-lime-100 shadow-[0_0_16px_#9EDC5E]" style={{ width: `${progress}%` }} />
            </div>
          </div>
        </div>
      </section>

      {/* Indicadores (derivados do catálogo real de módulos e das suas permissões) */}
      <section className="grid gap-4 sm:grid-cols-3">
        {[
          { label: 'Módulos disponíveis', value: available, sub: `de ${items.length} previstos`, icon: 'check' },
          { label: 'Módulos com seu acesso', value: access, sub: 'conforme seu cargo', icon: 'shield' },
          { label: 'Fases entregues', value: delivered.length, sub: lastDelivered ? `última: ${PHASES[lastDelivered]}` : 'nenhuma ainda', icon: 'spark' },
        ].map((k, i) => (
          <Spotlight key={k.label} className="card overflow-hidden" style={{ '--i': i } as React.CSSProperties}>
            <div className="flex items-start justify-between">
              <p className="text-sm text-forest-400">{k.label}</p>
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-lime-200 to-lime-400 text-forest-800 shadow-glow"><Icon name={k.icon} /></span>
            </div>
            <p className="mt-4 text-5xl font-extrabold text-forest-900" style={{ fontStretch: '115%' }}><CountUp value={k.value} /></p>
            <p className="mt-1 text-xs text-forest-400">{k.sub}</p>
          </Spotlight>
        ))}
      </section>

      {/* Linha do tempo das fases */}
      <section className="card">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="page-eyebrow">Roteiro</p>
            <h2 className="mt-1 text-xl font-bold text-forest-900">Estado dos módulos</h2>
          </div>
          <p className="max-w-md text-sm text-forest-400">Somente a Fundação (Fase 1) está implementada. Os demais módulos aparecem desabilitados no menu até serem entregues.</p>
        </div>
        <ol className="no-scrollbar mt-8 flex gap-0 overflow-x-auto pb-2">
          {phases.map((p, i) => {
            const done = p.total > 0 && p.done === p.total;
            return (
              <li key={p.n} className="relative min-w-[96px] flex-1">
                <div className="flex items-center">
                  <span className={`relative z-10 grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold ${done ? 'bg-gradient-to-br from-lime-200 to-leaf-400 text-forest-900 shadow-glow' : 'border border-forest-200 bg-white text-forest-300'}`}>
                    {done ? <Icon name="check" className="h-4 w-4" /> : p.n}
                    {done && <span className="absolute inset-0 animate-pulseRing rounded-full bg-lime-300/60" />}
                  </span>
                  {i < phases.length - 1 && <span className={`h-px flex-1 ${done ? 'bg-gradient-to-r from-leaf-400 to-forest-100' : 'bg-forest-100'}`} />}
                </div>
                <p className={`mt-3 text-xs font-semibold ${done ? 'text-forest-900' : 'text-forest-300'}`}>{p.name}</p>
                <p className="text-[11px] text-forest-300">{p.total} {p.total === 1 ? 'módulo' : 'módulos'}</p>
              </li>
            );
          })}
        </ol>
      </section>

      {/* Tabela completa */}
      <section className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Área</th><th>Módulo</th><th>Fase</th><th>Situação</th><th>Seu acesso</th></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.key}>
                <td className="text-forest-400"><span className="inline-flex items-center gap-2"><Icon name={i.sectionKey} className="h-3.5 w-3.5" />{i.section}</span></td>
                <td className="font-medium">{i.label}</td>
                <td className="font-mono text-xs">{i.phase}</td>
                <td>{i.status === 'available'
                  ? <span className="badge bg-lime-200 text-forest-800"><span className="h-1.5 w-1.5 rounded-full bg-leaf-500" />Disponível</span>
                  : <span className="badge bg-forest-50 text-forest-400">Planejado</span>}</td>
                <td>{ctx.permissions.has(i.permission) ? <span className="text-leaf-600">Sim</span> : <span className="text-forest-300">Não</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
