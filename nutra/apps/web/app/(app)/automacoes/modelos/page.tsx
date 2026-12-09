import { FLOW_TEMPLATES, isTrigger, nodeDef } from '@nutra/validation';
import { requirePermission } from '@/lib/session';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { AutomationsNav } from '../nav';
import { createFlowAction } from '../fluxos/actions';

export const metadata = { title: 'Modelos de fluxo' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const ctx = await requirePermission('automations.read');
  const canCreate = ctx.permissions.has('automations.create');
  const cats = [...new Set(FLOW_TEMPLATES.map((t) => t.category))];
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Automações" title="Modelos" description="Fluxos comuns montados com os mesmos blocos do editor. Ao usar, viram um rascunho seu: ajuste os textos e publique quando quiser — nada é publicado sozinho." />
      <AutomationsNav current="/automacoes/modelos" />

      {canCreate && (
        <section className="card flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1"><h2 className="text-sm font-semibold text-forest-900">Começar do zero</h2><p className="text-[13px] text-forest-500">Canvas vazio: escolha o gatilho e monte o caminho.</p></div>
          <ActionForm action={createFlowAction} submit="Criar em branco" className="flex flex-wrap items-end gap-2" inline>
            <input type="hidden" name="template" value="blank" />
            <input name="name" required minLength={2} maxLength={120} placeholder="Nome do fluxo" className="input !w-64 !py-2" />
          </ActionForm>
        </section>
      )}

      {cats.map((c) => (
        <section key={c} className="space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-forest-400">{c}</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {FLOW_TEMPLATES.filter((t) => t.category === c).map((t) => {
              const g = t.build().graph;
              const triggers = g.nodes.filter((n) => isTrigger(n.type)).map((n) => nodeDef(n.type).label);
              return (
                <article key={t.id} className="card flex flex-col gap-2">
                  <h3 className="text-[15px] font-semibold text-forest-950">{t.name}</h3>
                  <p className="flex-1 text-[13px] leading-relaxed text-forest-600">{t.description}</p>
                  <p className="text-[12px] text-forest-400">{g.nodes.length} blocos · começa por: {triggers.join(', ')}</p>
                  {canCreate && (
                    <ActionForm action={createFlowAction} submit="Usar este modelo" submitClass="btn-secondary !py-1.5" inline>
                      <input type="hidden" name="template" value={t.id} /><input type="hidden" name="name" value={t.name} />
                    </ActionForm>)}
                </article>);
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
