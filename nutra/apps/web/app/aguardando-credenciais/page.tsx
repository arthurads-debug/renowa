import { REQUIRED, databaseUrlProblem, missingConfig } from '@/lib/env';

export const dynamic = 'force-dynamic';

export default function Page() {
  const missing = missingConfig();
  const dbProblem = databaseUrlProblem();
  return (
    <main className="mx-auto max-w-xl p-8">
      <div className="card">
        <h1 className="text-xl font-semibold text-brand-800">Nutra · Aguardando credenciais</h1>
        <p className="mt-2 text-sm text-slate-600">
          O sistema ainda não está conectado ao banco e à autenticação. Nenhum dado é exibido até que as variáveis
          de ambiente do servidor sejam configuradas (ver DEPLOYMENT.md).
        </p>
        <ul className="mt-4 space-y-1 text-sm" data-testid="config-list">
          {REQUIRED.map((k) => (
            <li key={k} className="flex items-center justify-between">
              <code>{k}</code>
              {missing.includes(k)
                ? <span className="badge bg-amber-100 text-amber-800">
                    {k === 'DATABASE_URL' && dbProblem && dbProblem !== 'vazia' ? `Inválida: ${dbProblem}` : 'Aguardando credenciais'}
                  </span>
                : <span className="badge bg-brand-100 text-brand-800">Configurada</span>}
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
