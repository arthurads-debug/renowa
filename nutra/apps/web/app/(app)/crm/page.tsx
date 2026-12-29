import Link from 'next/link';
import { getBoard, listActiveMembers, listCustomers } from '@nutra/domain';
import { formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Board } from './board';
import { addStageAction, createDealAction, createPipelineAction, removeStageAction } from './actions';

export const metadata = { title: 'CRM e funis' };

export default async function Page({ searchParams }: { searchParams: Promise<{ funil?: string }> }) {
  const ctx = await requirePermission('crm.read');
  const { funil } = await searchParams;
  const org = ctx.org.organizationId;
  const canManage = ctx.permissions.has('crm.manage');
  const { board, customers, members } = await asCurrentUser(async (tx) => ({
    board: await getBoard(tx, org, funil),
    customers: ctx.permissions.has('customers.read') ? (await listCustomers(tx, org, { limit: 200 })).rows : [],
    members: canManage ? await listActiveMembers(tx, org) : [],
  }));
  const openStages = board.stages.filter((s) => s.kind === 'open');
  const openValue = board.stages.filter((s) => s.kind === 'open').flatMap((s) => s.deals).reduce((a, d) => a + d.valueCents, 0);
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Comercial" title="CRM e funis" description={board.current ? `Em aberto neste funil: ${formatBRL(openValue)}. Arraste os cartões entre as etapas.` : undefined}>
        {board.pipelines.length > 1 && (
          <nav className="flex flex-wrap gap-1 rounded-xl bg-forest-50 p-1">{board.pipelines.map((p) => (
            <Link key={p.id} href={`/crm?funil=${p.id}`} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${p.id === board.current?.id ? 'bg-white text-forest-900 shadow' : 'text-forest-400'}`}>{p.name}</Link>))}
          </nav>
        )}
      </PageHeader>
      {!board.current ? <EmptyState title="Nenhum funil" text={canManage ? 'Crie o primeiro funil abaixo.' : 'Peça a quem configura o CRM para criar um funil.'} /> : (
        <>
          {openStages.length > 0 && (
            <details className="card group">
              <summary className="flex cursor-pointer list-none items-center justify-between font-bold text-forest-900">Novo negócio <span className="text-leaf-500 transition group-open:rotate-45">＋</span></summary>
              <ActionForm action={createDealAction} submit="Criar negócio" reset className="mt-4 grid gap-3 sm:grid-cols-6">
                <input type="hidden" name="pipelineId" value={board.current.id} />
                <label className="label sm:col-span-3">Título<input name="title" required minLength={2} className="input mt-1" /></label>
                <label className="label sm:col-span-1">Valor (R$)<input name="valueCents" required inputMode="decimal" defaultValue="0,00" className="input mt-1" /></label>
                <label className="label sm:col-span-2">Etapa<select name="stageId" className="input mt-1">{openStages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
                {customers.length > 0 && <label className="label sm:col-span-3">Cliente<select name="customerId" defaultValue="" className="input mt-1"><option value="">Sem cliente</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
                {members.length > 0 && <label className="label sm:col-span-3">Responsável<select name="ownerId" defaultValue="" className="input mt-1"><option value="">Eu mesmo</option>{members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>}
              </ActionForm>
            </details>
          )}
          <Board stages={board.stages} me={ctx.user.id} canManage={canManage} />
        </>
      )}
      {canManage && (
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Configurar funis</h2>
          <div className="grid gap-6 md:grid-cols-2">
            {board.current && (
              <div>
                <h3 className="mb-2 font-semibold text-forest-900">Etapas de “{board.current.name}”</h3>
                <ul className="mb-3 space-y-1 text-sm">{board.stages.map((s) => (
                  <li key={s.id} className="flex items-center justify-between rounded-lg bg-forest-50 px-3 py-1.5">
                    <span>{s.name} <span className="text-xs text-forest-400">({s.kind === 'open' ? 'aberta' : s.kind === 'won' ? 'ganho' : 'perdido'})</span></span>
                    {s.deals.length === 0 && <ActionForm action={removeStageAction} submit="Remover" submitClass="max-lg:-my-2 max-lg:py-3 text-xs font-semibold text-red-600 hover:underline" inline confirm={`Remover a etapa ${s.name}?`}>
                      <input type="hidden" name="stageId" value={s.id} /></ActionForm>}
                  </li>))}
                </ul>
                <ActionForm action={addStageAction} submit="Adicionar etapa" submitClass="btn-secondary" reset className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="pipelineId" value={board.current.id} />
                  <input name="name" required placeholder="Nome da etapa" className="input max-w-48" />
                  <select name="kind" className="input w-32"><option value="open">Aberta</option><option value="won">Ganho</option><option value="lost">Perdido</option></select>
                </ActionForm>
                <p className="mt-2 text-xs text-forest-400">Só é possível remover etapas sem negócios.</p>
              </div>
            )}
            <div>
              <h3 className="mb-2 font-semibold text-forest-900">Novo funil</h3>
              <ActionForm action={createPipelineAction} submit="Criar funil" submitClass="btn-secondary" reset className="flex flex-wrap gap-2">
                <input name="name" required minLength={2} placeholder="Ex.: Recompra" className="input max-w-64" />
              </ActionForm>
              <p className="mt-2 text-xs text-forest-400">Nasce com as etapas Novo, Ganho e Perdido.</p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
