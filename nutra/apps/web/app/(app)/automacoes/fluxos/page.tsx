import Link from 'next/link';
import { listFlows } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { nodeDef, isFlowNodeType } from '@nutra/validation';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader, EmptyState } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { AutomationsNav } from '../nav';
import { createFlowAction, duplicateFlowAction, setFlowStatusAction } from './actions';
import { ImportFlowButton } from './import-button';
import { FLOW_STATUS } from './labels';

export const metadata = { title: 'Meus fluxos' };
export const dynamic = 'force-dynamic';

const trig = (t: string) => (isFlowNodeType(t) ? nodeDef(t).label : t);

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requirePermission('automations.read');
  const org = ctx.org.organizationId;
  const can = (p: string) => ctx.permissions.has(p);
  const flows = await asCurrentUser((tx) => listFlows(tx, org, { q: sp.q, status: sp.situacao, tag: sp.etiqueta }));
  const tags = [...new Set(flows.flatMap((f) => f.tags))].sort();

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Automações" title="Meus fluxos" description="Cada fluxo tem rascunho, versões publicadas e o histórico das execuções. Execuções em andamento continuam na versão em que começaram.">
        {can('automations.create') && <div className="flex flex-wrap items-start gap-2"><ImportFlowButton /><Link href="/automacoes/modelos" className="btn">Novo fluxo</Link></div>}
      </PageHeader>
      <AutomationsNav current="/automacoes/fluxos" />

      <form method="get" className="flex flex-wrap items-end gap-2">
        <label className="label flex-1">Buscar<input name="q" defaultValue={sp.q ?? ''} placeholder="nome ou descrição" className="input mt-1 !py-2" /></label>
        <label className="label">Situação
          <select name="situacao" defaultValue={sp.situacao ?? ''} className="input mt-1 !py-2"><option value="">Ativos, pausados e rascunhos</option>
            {Object.entries(FLOW_STATUS).map(([k, v]) => <option key={k} value={k}>{v.t}</option>)}</select></label>
        {tags.length > 0 && <label className="label">Etiqueta
          <select name="etiqueta" defaultValue={sp.etiqueta ?? ''} className="input mt-1 !py-2"><option value="">Todas</option>{tags.map((t) => <option key={t}>{t}</option>)}</select></label>}
        <button className="btn-secondary !py-2">Filtrar</button>
      </form>

      {!flows.length ? (
        <EmptyState title={sp.q || sp.situacao ? 'Nenhum fluxo encontrado' : 'Nenhum fluxo ainda'} text="Crie a partir de um modelo pronto ou em branco.">
          {can('automations.create') && (
            <ActionForm action={createFlowAction} submit="Criar fluxo em branco" className="mt-3">
              <input type="hidden" name="template" value="blank" /><input type="hidden" name="name" value="Novo fluxo" />
            </ActionForm>)}
        </EmptyState>
      ) : (
        <div className="grid gap-3">
          {flows.map((f) => (
            <article key={f.id} className="card flex flex-wrap items-center gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/automacoes/fluxos/${f.id}`} className="text-[15px] font-semibold text-forest-950 hover:text-leaf-700">{f.name}</Link>
                  <span className={`badge ${FLOW_STATUS[f.status]?.c}`}>{FLOW_STATUS[f.status]?.t}{f.version ? ` · v${f.version}` : ''}</span>
                  {f.draftChanged && f.version && <span className="badge bg-lime-100 text-forest-800">rascunho com mudanças</span>}
                  {f.tags.map((t) => <span key={t} className="badge bg-forest-50 text-forest-500">{t}</span>)}
                </div>
                <p className="mt-0.5 line-clamp-1 text-[13px] text-forest-500">{f.description || (f.triggers.length ? f.triggers.map(trig).join(' · ') : 'Sem gatilho')}</p>
                <p className="mt-1 text-[12px] text-forest-400">
                  30 dias: {f.stats.started30d} execuções · {f.stats.completed30d} concluídas · {f.stats.transferred30d} com a equipe · <span className={f.stats.failed30d ? 'text-red-600' : ''}>{f.stats.failed30d} falhas</span>
                  {f.stats.running > 0 && <> · <b className="text-leaf-700">{f.stats.running} agora</b></>}
                  {f.stats.lastRunAt && <> · última {formatDateTime(f.stats.lastRunAt)}</>}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Link href={`/automacoes/fluxos/${f.id}`} className="btn-secondary !px-3 !py-1.5 !text-[13px]">{f.status === 'archived' ? 'Ver' : 'Editar'}</Link>
                <Link href={`/automacoes/execucoes?fluxo=${f.id}`} className="btn-secondary !px-3 !py-1.5 !text-[13px]">Execuções</Link>
                <a href={`/nutra/automacoes/fluxos/${f.id}/exportar`} className="btn-secondary !px-3 !py-1.5 !text-[13px]">Exportar</a>
                {can('automations.create') && <ActionForm action={duplicateFlowAction} submit="Duplicar" submitClass="btn-secondary !px-3 !py-1.5 !text-[13px]" inline><input type="hidden" name="flowId" value={f.id} /></ActionForm>}
                {can('automations.pause') && f.status === 'active' && <ActionForm action={setFlowStatusAction} submit="Pausar" submitClass="btn-secondary !px-3 !py-1.5 !text-[13px]" inline
                  confirm="Pausar o fluxo? Novas execuções não começam e as em andamento esperam até reativar."><input type="hidden" name="flowId" value={f.id} /><input type="hidden" name="status" value="paused" /></ActionForm>}
                {can('automations.pause') && f.status === 'paused' && <ActionForm action={setFlowStatusAction} submit="Reativar" submitClass="btn !px-3 !py-1.5 !text-[13px]" inline><input type="hidden" name="flowId" value={f.id} /><input type="hidden" name="status" value="active" /></ActionForm>}
                {can('automations.edit') && f.status !== 'archived' && <ActionForm action={setFlowStatusAction} submit="Arquivar" submitClass="rounded-lg px-2 py-1.5 text-[13px] font-semibold text-forest-400 hover:text-red-600" inline
                  confirm="Arquivar o fluxo? Ele para de começar execuções e as em andamento são canceladas. Dá para restaurar depois."><input type="hidden" name="flowId" value={f.id} /><input type="hidden" name="status" value="archived" /></ActionForm>}
                {can('automations.edit') && f.status === 'archived' && <ActionForm action={setFlowStatusAction} submit="Restaurar" submitClass="btn-secondary !px-3 !py-1.5 !text-[13px]" inline><input type="hidden" name="flowId" value={f.id} /><input type="hidden" name="status" value="draft" /></ActionForm>}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
