import { Stage } from '@/components/brand/stage';
import { REQUIRED, databaseUrlProblem, missingConfig } from '@/lib/env';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Aguardando credenciais' };

export default function Page() {
  const missing = missingConfig();
  const dbProblem = databaseUrlProblem();
  return (
    <Stage>
      <div className="reveal glass-dark w-full max-w-xl p-7 sm:p-9" style={{ '--i': 1 } as React.CSSProperties}>
        <p className="page-eyebrow !text-amber-300/80">Configuração do servidor</p>
        <h1 className="mt-2 text-2xl font-bold sm:text-3xl" style={{ fontStretch: '112%' }}>Renowa Nutra · Aguardando credenciais</h1>
        <p className="mt-3 text-sm leading-relaxed text-white/55">
          O sistema ainda não está conectado ao banco e à autenticação. Nenhum dado é exibido até que as variáveis
          de ambiente do servidor sejam configuradas (ver DEPLOYMENT.md).
        </p>
        <ul className="mt-6 space-y-2 text-sm" data-testid="config-list">
          {REQUIRED.map((k, i) => (
            <li key={k} className="reveal flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[.04] px-4 py-3" style={{ '--i': 2 + i } as React.CSSProperties}>
              <code className="font-mono text-xs text-white/80">{k}</code>
              {missing.includes(k)
                ? <span className="badge bg-amber-300/15 text-amber-200 ring-amber-300/20">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-300" />
                    {k === 'DATABASE_URL' && dbProblem && dbProblem !== 'vazia' ? `Inválida: ${dbProblem}` : 'Aguardando credenciais'}
                  </span>
                : <span className="badge bg-lime-300/15 text-lime-200 ring-lime-300/20"><span className="h-1.5 w-1.5 rounded-full bg-lime-300" />Configurada</span>}
            </li>
          ))}
        </ul>
      </div>
    </Stage>
  );
}
