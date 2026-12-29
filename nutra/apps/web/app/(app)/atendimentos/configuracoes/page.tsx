import Link from 'next/link';
import { conversationSettings } from '@nutra/domain';
import { ASSIGNMENT_MODE, ROLES, isRoleKey } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Tone } from '@/components/ui/status-badge';
import { agentAction, configureAction } from '../actions';

export const metadata = { title: 'Distribuição de atendimentos' };

export default async function Page() {
  const ctx = await requirePermission('conversations.assign');
  const s = await asCurrentUser((tx) => conversationSettings(tx, ctx.org.organizationId));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Atendimentos" title="Distribuição"
        description="Como as conversas novas chegam aos atendentes. A escolha é feita no banco, com trava: duas mensagens ao mesmo tempo nunca vão para o mesmo “próximo” por engano.">
        <Link href="/atendimentos" className="btn-secondary max-lg:hidden">← Atendimentos</Link>
      </PageHeader>

      <section className="card">
        <ActionForm action={configureAction} submit="Salvar distribuição" className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="label">Regra para conversas novas</legend>
            {Object.entries(ASSIGNMENT_MODE).map(([k, label]) => (
              <label key={k} className="flex items-center gap-2 text-sm text-forest-700">
                <input type="radio" name="mode" value={k} defaultChecked={s.mode === k} /> {label}
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-2 text-sm text-forest-700">
            <input type="checkbox" name="keepPrevious" defaultChecked={s.keepPrevious} />
            Quando um cliente encerrado volta a escrever, manter o atendente anterior (se ainda estiver ativo)
          </label>
        </ActionForm>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold text-forest-900">Atendentes</h2>
        <p className="text-sm text-forest-400">Aparecem aqui os membros cujo cargo responde atendimentos. Só os marcados como ativos entram no rodízio, até o limite de conversas abertas.</p>
        {s.agents.length === 0 ? <EmptyState title="Nenhum membro atende conversas" text="Convide vendedores ou supervisores em Equipe › Colaboradores." /> : (
          <div className="card overflow-x-auto p-0">
            <table className="table">
              <thead><tr><th>Pessoa</th><th>Cargo</th><th className="text-right">Abertos agora</th><th>Distribuição</th></tr></thead>
              <tbody>{s.agents.map((a) => (
                <tr key={a.userId}>
                  <td className="font-semibold text-forest-900">{a.name}</td>
                  <td className="text-sm">{isRoleKey(a.role) ? ROLES[a.role].name : a.role}</td>
                  <td className="text-right tabular-nums">{a.openNow}</td>
                  <td>
                    <ActionForm action={agentAction} submit="Salvar" submitClass="btn-secondary" inline className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="userId" value={a.userId} />
                      <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="active" defaultChecked={a.active} /> Ativo</label>
                      <label className="flex items-center gap-1.5 text-xs text-forest-500">até
                        <input name="maxOpen" type="number" min={1} max={500} defaultValue={a.maxOpen} className="input w-20" aria-label="Limite de abertos" /> abertos</label>
                      {!a.configured && <Tone tone="muted">fora do rodízio</Tone>}
                    </ActionForm>
                  </td>
                </tr>))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
