import { listAiAgents, listKnowledgeDocs, type AiAgentRow } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { flowAi } from '@/lib/flow-ai';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { AutomationsNav } from '../nav';
import { deleteAgentAction, deleteKnowledgeAction, saveAgentAction, saveKnowledgeAction } from '../fluxos/actions';

export const metadata = { title: 'Agentes de IA' };
export const dynamic = 'force-dynamic';

const MODELS = { 'claude-opus-5-5': 'Claude Opus 5.5 (melhor qualidade)', 'claude-sonnet-5-5': 'Claude Sonnet 5.5 (equilíbrio)', 'claude-haiku-5-5': 'Claude Haiku 5.5 (rápido e barato)' };
const TOOLS = {
  consultar_pedido: 'Consultar pedido', consultar_entrega: 'Consultar entrega', consultar_pagamento: 'Consultar pagamento',
  criar_tarefa: 'Criar tarefa para a equipe', salvar_dado: 'Guardar dado do cliente no fluxo', transferir_humano: 'Passar para uma pessoa',
};

function AgentForm({ a, docs }: { a?: AiAgentRow; docs: { id: string; title: string }[] }) {
  return (
    <ActionForm action={saveAgentAction} submit={a ? 'Salvar agente' : 'Criar agente'} reset={!a} className="grid gap-3 sm:grid-cols-2">
      {a && <input type="hidden" name="agentId" value={a.id} />}
      <label className="label">Nome<input name="name" required maxLength={80} defaultValue={a?.name} placeholder="Ex.: Atendente de pedidos" className="input mt-1" /></label>
      <label className="label">Modelo<select name="model" defaultValue={a?.model ?? 'claude-opus-5-5'} className="input mt-1">{Object.entries(MODELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label className="label sm:col-span-2">Instruções (o que o agente faz, tom de voz, o que não pode prometer)
        <textarea name="instructions" required minLength={10} maxLength={20000} rows={6} defaultValue={a?.instructions} className="input mt-1" /></label>
      <fieldset className="sm:col-span-2"><legend className="label">Ferramentas que pode usar (sempre pelas regras e permissões do Nutra)</legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1.5">{Object.entries(TOOLS).map(([k, l]) => (
          <label key={k} className="flex items-center gap-1.5 text-[13px] text-forest-700"><input type="checkbox" name="tools" value={k} className="accent-leaf-600" defaultChecked={a ? a.tools.includes(k) : k === 'transferir_humano'} /> {l}</label>))}</div></fieldset>
      {docs.length > 0 && <fieldset className="sm:col-span-2"><legend className="label">Base de conhecimento</legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1.5">{docs.map((d) => (
          <label key={d.id} className="flex items-center gap-1.5 text-[13px] text-forest-700"><input type="checkbox" name="knowledgeIds" value={d.id} className="accent-leaf-600" defaultChecked={a?.knowledgeIds.includes(d.id)} /> {d.title}</label>))}</div></fieldset>}
      <label className="label">Palavras que pedem uma pessoa (vírgula)<input name="handoffKeywords" defaultValue={(a?.handoffKeywords ?? ['atendente', 'humano', 'pessoa']).join(', ')} className="input mt-1" /></label>
      <label className="label">Se a IA falhar<select name="onError" defaultValue={a?.onError ?? 'transfer'} className="input mt-1"><option value="transfer">Passar para a equipe</option><option value="error_port">Seguir pela saída “Erro” do bloco</option></select></label>
      <label className="label">Limite de resposta (tokens)<input name="maxTokens" type="number" min={256} max={8000} defaultValue={a?.maxTokens ?? 1500} className="input mt-1" /></label>
      <label className="label">Tempo máximo (segundos)<input name="timeoutSeconds" type="number" min={5} max={120} defaultValue={a?.timeoutSeconds ?? 45} className="input mt-1" /></label>
      <label className="flex items-center gap-2 text-[13px] text-forest-700"><input type="checkbox" name="enabled" className="accent-leaf-600" defaultChecked={a?.enabled ?? true} /> Ativo</label>
    </ActionForm>
  );
}

export default async function Page() {
  const ctx = await requirePermission('automations.read');
  const org = ctx.org.organizationId;
  const canManage = ctx.permissions.has('automations.integrations');
  const [agents, docs] = await asCurrentUser((tx) => Promise.all([listAiAgents(tx, org), listKnowledgeDocs(tx, org)]));
  const ready = flowAi() !== null;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Automações" title="Agentes de IA" description="Agentes que conversam no WhatsApp dentro de um fluxo. Só agem por ferramentas autorizadas e terminam em: resolvido, pediu uma pessoa, limite, inatividade ou erro." />
      <AutomationsNav current="/automacoes/agentes" />
      {!ready && <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"><b>IA aguardando credenciais.</b> A chave da Anthropic não está configurada no servidor: blocos de IA passam o atendimento para a equipe (ou seguem pela saída de erro). O simulador usa uma IA de teste.</p>}

      <section className="space-y-3">
        {agents.map((a) => (
          <details key={a.id} className="card">
            <summary className="flex cursor-pointer flex-wrap items-center gap-2">
              <span className="font-semibold text-forest-900">{a.name}</span>
              <span className={`badge ${a.enabled ? 'bg-leaf-50 text-leaf-800' : 'bg-forest-50 text-forest-500'}`}>{a.enabled ? 'Ativo' : 'Desativado'}</span>
              <span className="text-[12px] text-forest-400">{MODELS[a.model as keyof typeof MODELS] ?? a.model} · {a.tools.length} ferramenta(s) · {formatDateTime(a.updatedAt)}</span>
            </summary>
            <div className="mt-4 space-y-3">
              {canManage ? <AgentForm a={a} docs={docs} /> : <p className="whitespace-pre-wrap text-sm text-forest-700">{a.instructions}</p>}
              {canManage && <ActionForm action={deleteAgentAction} submit="Apagar agente" submitClass="text-[13px] font-semibold text-forest-400 hover:text-red-600" inline confirm="Apagar este agente? Blocos que o usam deixam de passar na validação."><input type="hidden" name="id" value={a.id} /></ActionForm>}
            </div>
          </details>))}
        {!agents.length && <p className="text-sm text-forest-500">Nenhum agente ainda.</p>}
      </section>
      {canManage && <section className="card space-y-3"><h2 className="text-sm font-semibold text-forest-900">Novo agente</h2><AgentForm docs={docs} /></section>}

      <section className="card space-y-3">
        <h2 className="text-sm font-semibold text-forest-900">Base de conhecimento</h2>
        <p className="text-[13px] text-forest-500">Textos que os agentes consultam (políticas, prazos, perguntas frequentes). O agente responde só com base no que está aqui e nos dados do Nutra.</p>
        {docs.map((d) => (
          <details key={d.id} className="rounded-xl border border-forest-100 p-3">
            <summary className="cursor-pointer text-[14px] font-semibold text-forest-900">{d.title} <span className="font-normal text-forest-400">· {d.content.length.toLocaleString('pt-BR')} caracteres</span></summary>
            {canManage ? (
              <div className="mt-3 space-y-2">
                <ActionForm action={saveKnowledgeAction} submit="Salvar" className="grid gap-2">
                  <input type="hidden" name="docId" value={d.id} />
                  <input name="title" required maxLength={120} defaultValue={d.title} className="input" />
                  <textarea name="content" required minLength={10} maxLength={100000} rows={8} defaultValue={d.content} className="input" />
                </ActionForm>
                <ActionForm action={deleteKnowledgeAction} submit="Apagar" submitClass="text-[13px] font-semibold text-forest-400 hover:text-red-600" inline confirm="Apagar este documento?"><input type="hidden" name="id" value={d.id} /></ActionForm>
              </div>) : <p className="mt-2 whitespace-pre-wrap text-sm text-forest-700">{d.content}</p>}
          </details>))}
        {canManage && (
          <ActionForm action={saveKnowledgeAction} submit="Adicionar documento" reset className="grid gap-2 rounded-xl bg-forest-50/60 p-3">
            <input name="title" required maxLength={120} placeholder="Título (ex.: Política de trocas)" className="input" />
            <textarea name="content" required minLength={10} maxLength={100000} rows={5} placeholder="Texto" className="input" />
          </ActionForm>)}
      </section>
    </div>
  );
}
