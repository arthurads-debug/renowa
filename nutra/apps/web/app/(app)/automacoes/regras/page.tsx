import Link from 'next/link';
import { listAutomationRuns, listAutomations, whatsappConnection, type Automation } from '@nutra/domain';
import { FINANCIAL_STATUS, LOGISTICS_STATUS, formatDateTime } from '@nutra/shared';
import { SELLER_DELIVERED_MESSAGE } from '@nutra/automation-engine';
import { AUTOMATION_VARS } from '@nutra/validation';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { listTemplates, waReady } from '@/lib/whatsapp';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Tone } from '@/components/ui/status-badge';
import { AutomationsNav } from '../nav';
import { deleteAutomationAction, saveAutomationAction, toggleAutomationAction } from '../actions';

export const metadata = { title: 'Regras automáticas' };
export const dynamic = 'force-dynamic';

const TRIGGER: Record<Automation['trigger'], string> = {
  'conversation.new': 'Cliente inicia uma conversa nova', 'order.confirmed': 'Pedido confirmado',
  'order.logistics': 'Pedido muda de situação na entrega', 'order.financial': 'Pedido muda de situação no financeiro',
};
const ACTION: Record<Automation['action'], string> = {
  whatsapp: 'Enviar mensagem no WhatsApp do cliente', whatsapp_seller: 'Enviar mensagem no WhatsApp da atendente do pedido',
  task: 'Criar tarefa para o vendedor', notify: 'Avisar o vendedor no Nutra',
};
const VARS = AUTOMATION_VARS;
// Variáveis do modelo sugerido para a atendente, na ordem {{1}}…{{8}}
const SELLER_TEMPLATE_PARAMS = ['pedido', 'nome', 'telefone', 'endereco', 'itens', 'valor', 'a_receber', 'link_whatsapp'] as const;
const SELLER_TEMPLATE_TEXT = 'Pedido {{1}} entregue. Cliente: {{2}} · WhatsApp: {{3}} · Endereço: {{4}} · Itens: {{5}} · Total: {{6}} · Falta receber: {{7}}. Abra a conversa para cobrar: {{8}}';
const statusLabel = (a: Automation) => a.triggerStatus ? (a.trigger === 'order.logistics' ? LOGISTICS_STATUS : FINANCIAL_STATUS)[a.triggerStatus as never] ?? a.triggerStatus : null;

export default async function Page({ searchParams }: { searchParams: Promise<{ editar?: string }> }) {
  const ctx = await requirePermission('automations.read');
  const sp = await searchParams;
  const org = ctx.org.organizationId;
  const canManage = ctx.permissions.has('automations.manage');
  const [list, runs, wa] = await asCurrentUser((tx) => Promise.all([listAutomations(tx, org), listAutomationRuns(tx, org, 40), whatsappConnection(tx, org)]));
  const waOn = wa.status === 'connected' && !!wa.phoneNumberId && await waReady(org);
  const templates = canManage && waOn ? await listTemplates(org, wa.wabaId) : [];
  const editing = list.find((a) => a.id === sp.editar);
  const e = editing;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Comercial" title="Automações WhatsApp"
        description="Regras que agem sozinhas: quando algo acontece (pedido confirmado, enviado, entregue…), o Nutra manda a mensagem ao cliente, cria uma tarefa ou avisa o vendedor. Rodam a cada minuto." />
      <AutomationsNav current="/automacoes/regras" />

      {!waOn && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>Mensagens no WhatsApp precisam do número conectado.</b> Tarefas e avisos já funcionam. Para enviar mensagens, siga o passo a passo em{' '}
          <Link href="/admin/integracoes/whatsapp" className="font-semibold underline">Integrações</Link>. Até lá, automações de mensagem ficam registradas como &quot;não enviada&quot;.
        </div>
      )}

      {canManage && !list.some((a) => a.action === 'whatsapp_seller') && (
        <section className="card flex flex-wrap items-center justify-between gap-4 border-leaf-200 bg-gradient-to-r from-lime-50 to-white">
          <div className="max-w-2xl">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-leaf-600">Pronta para usar</p>
            <h2 className="font-bold text-forest-900">Pedido entregue → WhatsApp da atendente para cobrar</h2>
            <p className="text-sm text-forest-500">Quando o pedido é entregue, a atendente recebe no WhatsApp dela os dados do cliente, do pedido, quanto falta receber e o link que abre direto a conversa com o cliente.</p>
          </div>
          <ActionForm action={saveAutomationAction} submit="Criar esta automação" goTo="/automacoes/regras?editar=:id#form">
            <input type="hidden" name="name" value="Pedido entregue: atendente cobra" />
            <input type="hidden" name="trigger" value="order.logistics" /><input type="hidden" name="triggerStatus" value="delivered" />
            <input type="hidden" name="action" value="whatsapp_seller" /><input type="hidden" name="message" value={SELLER_DELIVERED_MESSAGE} />
          </ActionForm>
        </section>)}

      <section className="card overflow-x-auto">
        {list.length === 0 ? <p className="text-sm text-forest-500">Nenhuma automação ainda.{canManage && ' Crie a primeira abaixo — por exemplo, avisar o cliente com o código de rastreio quando o pedido for postado.'}</p> : (
          <table className="table">
            <thead><tr><th>Automação</th><th>Quando</th><th>O que faz</th><th>Execuções</th><th></th></tr></thead>
            <tbody>{list.map((a) => (
              <tr key={a.id} className={a.enabled ? '' : 'opacity-60'}>
                <td><p className="font-semibold text-forest-900">{a.name}</p>{a.enabled ? <Tone tone="ok">Ligada</Tone> : <Tone tone="muted">Desligada</Tone>}</td>
                <td className="text-sm">{TRIGGER[a.trigger]}{statusLabel(a) && <> → <b>{statusLabel(a)}</b></>}</td>
                <td className="text-sm">{ACTION[a.action]}{a.templateName && <span className="block text-xs text-forest-400">modelo {a.templateName} ({a.templateLang})</span>}
                  {a.message && <span className="block max-w-xs truncate text-xs text-forest-400" title={a.message}>{a.message}</span>}</td>
                <td className="text-sm">{a.runs}{a.lastRunAt && <span className="block text-xs text-forest-400">última {formatDateTime(a.lastRunAt)}</span>}{a.failures > 0 && <span className="block text-xs text-red-600">{a.failures} falha(s) em 7 dias</span>}</td>
                <td>{canManage && (
                  <div className="flex flex-wrap justify-end gap-2">
                    <Link href={`/automacoes/regras?editar=${a.id}#form`} className="btn-secondary text-xs">Editar</Link>
                    <ActionForm action={toggleAutomationAction} submit={a.enabled ? 'Desligar' : 'Ligar'} submitClass="btn-secondary text-xs" inline>
                      <input type="hidden" name="automationId" value={a.id} /><input type="hidden" name="enabled" value={String(!a.enabled)} /></ActionForm>
                    <ActionForm action={deleteAutomationAction} submit="Apagar" submitClass="btn-secondary text-xs text-red-600" inline confirm="Apagar esta automação e o histórico dela?">
                      <input type="hidden" name="automationId" value={a.id} /></ActionForm>
                  </div>)}
                </td>
              </tr>))}
            </tbody>
          </table>
        )}
      </section>

      {canManage && (
        <section id="form" className="card scroll-mt-24 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-forest-900">{e ? `Editar: ${e.name}` : 'Nova automação'}</h2>
            {e && <Link href="/automacoes/regras#form" className="text-sm font-semibold text-forest-500 hover:text-forest-800">Cancelar edição</Link>}
          </div>
          <ActionForm key={e?.id ?? 'new'} action={saveAutomationAction} submit={e ? 'Salvar alterações' : 'Criar automação'} reset={!e} goTo={e ? '/automacoes/regras' : undefined} className="grid gap-4 md:grid-cols-2">
            {e && <input type="hidden" name="automationId" value={e.id} />}
            <label className="label md:col-span-2">Nome
              <input name="name" required maxLength={120} defaultValue={e?.name ?? ''} className="input mt-1" placeholder="Ex.: Avisar rastreio quando postar" /></label>
            <label className="label">Quando
              <select name="trigger" defaultValue={e?.trigger ?? 'order.logistics'} className="input mt-1">
                {Object.entries(TRIGGER).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label className="label">Situação do pedido (para entrega/financeiro)
              <select name="triggerStatus" defaultValue={e?.triggerStatus ?? ''} className="input mt-1">
                <option value="">— não se aplica —</option>
                <optgroup label="Entrega">{Object.entries(LOGISTICS_STATUS).filter(([k]) => k !== 'awaiting_shipment').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</optgroup>
                <optgroup label="Financeiro">{Object.entries(FINANCIAL_STATUS).filter(([k]) => k !== 'to_receive').map(([k, l]) => <option key={`f-${k}`} value={k}>{l}</option>)}</optgroup>
              </select></label>
            <label className="label md:col-span-2">O que fazer
              <select name="action" defaultValue={e?.action ?? 'whatsapp'} className="input mt-1">
                {Object.entries(ACTION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label className="label md:col-span-2">Mensagem / texto da tarefa ou aviso
              <textarea name="message" rows={4} maxLength={1000} defaultValue={e?.message ?? ''} className="input mt-1"
                placeholder="Olá {primeiro_nome}! Seu pedido {pedido} foi postado. Código de rastreio: {rastreio} ({transportadora})." />
              <span className="mt-1 block text-xs font-normal text-forest-400">Use {VARS.map((x) => `{${x}}`).join(' ')} para preencher com os dados do pedido.</span></label>
            <div className="space-y-3 rounded-xl border border-forest-100 p-3 md:col-span-2">
              <p className="text-sm font-semibold text-forest-900">Modelo aprovado do WhatsApp (para quem não escreveu para a empresa nas últimas 24 h)</p>
              <p className="text-xs text-forest-500">O WhatsApp só deixa a empresa mandar texto livre até 24 h depois da última mensagem do cliente. Avisos de envio e entrega costumam cair fora dessa janela: escolha um modelo aprovado no WhatsApp Manager. Se a janela estiver aberta, o Nutra manda o texto acima.</p>
              {templates.length > 0 ? (
                <label className="label">Modelo
                  <select name="template" defaultValue={e?.templateName ? `${e.templateName}|${e.templateLang}` : ''} className="input mt-1">
                    <option value="">— sem modelo —</option>
                    {templates.map((t) => <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>{t.name} ({t.language}) — {t.body.slice(0, 60)}</option>)}
                  </select></label>
              ) : <p className="text-xs text-forest-400">{waOn ? 'Nenhum modelo aprovado na conta do WhatsApp ainda. Crie em business.facebook.com › WhatsApp Manager › Modelos de mensagem.' : 'Os modelos aparecem aqui quando o WhatsApp estiver conectado.'}
                {e?.templateName && <input type="hidden" name="template" value={`${e.templateName}|${e.templateLang}`} />}</p>}
              <details className="rounded-lg bg-forest-50 p-3 text-xs text-forest-600">
                <summary className="cursor-pointer font-semibold text-forest-800">Modelo sugerido para a mensagem à atendente (pedido entregue)</summary>
                <p className="mt-2">No WhatsApp Manager, crie um modelo da categoria <b>Utilidade</b>, idioma Português (BR), com este texto:</p>
                <p className="mt-2 rounded-md bg-white p-2 font-mono text-[11px] text-forest-800">{SELLER_TEMPLATE_TEXT}</p>
                <p className="mt-2">Depois de aprovado, escolha-o acima e preencha as variáveis nesta ordem: {SELLER_TEMPLATE_PARAMS.map((v, i) => `{{${i + 1}}} ${v}`).join(' · ')}.
                  Sem modelo, a mensagem só chega se a atendente tiver escrito para o número da empresa nas últimas 24 h.</p>
              </details>
              <div className="grid gap-2 sm:grid-cols-4">{[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                <label key={i} className="label">{`Variável {{${i + 1}}} do modelo`}
                  <select name="params" defaultValue={e?.templateParams[i] ?? ''} className="input mt-1">
                    <option value="">—</option>{VARS.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>))}
              </div>
            </div>
            <label className="label">Prazo da tarefa (horas, opcional)
              <input name="dueHours" type="number" min={0} max={720} defaultValue={e?.taskDueHours ?? ''} className="input mt-1" placeholder="Ex.: 24" /></label>
          </ActionForm>
        </section>
      )}

      <section className="card space-y-3">
        <h2 className="font-bold text-forest-900">Últimas execuções</h2>
        {runs.length === 0 ? <p className="text-sm text-forest-500">Nada executado ainda.</p> : (
          <div className="overflow-x-auto"><table className="table">
            <thead><tr><th>Quando</th><th>Automação</th><th>Resultado</th><th>Pedido / conversa</th></tr></thead>
            <tbody>{runs.map((r) => (
              <tr key={r.id}>
                <td className="text-xs">{formatDateTime(r.at)}</td>
                <td className="text-sm">{r.automationName}</td>
                <td className="text-sm">{r.status === 'done' ? <Tone tone="ok">Feita</Tone> : r.status === 'skipped' ? <Tone tone="warn">Não enviada</Tone> : <Tone tone="bad">Falhou</Tone>}
                  {r.detail && <span className="block text-xs text-forest-500">{r.detail}</span>}</td>
                <td className="text-sm">{r.orderId ? <Link href={`/pedidos/${r.orderId}`} className="text-brand-700 hover:underline">Pedido #{r.orderNumber}</Link>
                  : r.conversationId ? <Link href={`/atendimentos/${r.conversationId}`} className="text-brand-700 hover:underline">Conversa</Link> : '—'}</td>
              </tr>))}
            </tbody>
          </table></div>
        )}
      </section>
    </div>
  );
}
