import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getFlowSession } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { isFlowNodeType, nodeDef } from '@nutra/validation';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { sessionControlAction } from '../../fluxos/actions';
import { nodeTypeLabel, SESSION_STATUS, STEP_STATUS, usd } from '../../fluxos/labels';

export const metadata = { title: 'Execução do fluxo' };
export const dynamic = 'force-dynamic';

const LIVE = ['active', 'waiting_reply', 'waiting_event', 'waiting_time'];
const EFFECT: Record<string, { t: string; c: string }> = {
  done: { t: 'feito', c: 'text-leaf-700' }, pending: { t: 'em andamento', c: 'text-amber-700' }, unknown: { t: 'resultado desconhecido', c: 'font-semibold text-red-600' }, failed: { t: 'falhou', c: 'text-red-600' },
};
const json = (v: unknown) => (v === null || v === undefined || (typeof v === 'object' && !Object.keys(v as object).length) ? '' : JSON.stringify(v, null, 2));

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission('automations.read');
  const s = await asCurrentUser((tx) => getFlowSession(tx, ctx.org.organizationId, id));
  if (!s) notFound();
  const canControl = ctx.permissions.has('automations.pause');
  const canLogs = ctx.permissions.has('automations.logs');
  const label = new Map(s.graph.nodes.map((n) => [n.id, n.label || (isFlowNodeType(n.type) ? nodeDef(n.type).label : n.type)]));
  const unknown = s.effects.some((e) => e.status === 'unknown' || e.status === 'pending');
  const ctl = (action: string, text: string, cls: string, confirm?: string) => (
    <ActionForm action={sessionControlAction} submit={text} submitClass={cls} inline confirm={confirm}>
      <input type="hidden" name="sessionId" value={s.id} /><input type="hidden" name="action" value={action} />
    </ActionForm>);
  return (
    <div className="space-y-6">
      <Link href="/automacoes/execucoes" className="text-sm font-semibold text-forest-500 hover:text-forest-900">← Execuções</Link>
      <PageHeader eyebrow={`${s.flowName} · versão ${s.version}`} title={s.contact || 'Execução sem contato'}
        description={`Começou ${formatDateTime(s.startedAt)} por ${s.triggerKind}${s.finishedAt ? ` · terminou ${formatDateTime(s.finishedAt)}` : ''}`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`badge ${SESSION_STATUS[s.status]?.c ?? ''}`}>{SESSION_STATUS[s.status]?.t ?? s.status}</span>
          {canControl && LIVE.includes(s.status) && ctl('pause', 'Pausar', 'btn-secondary !py-1.5')}
          {canControl && s.status === 'paused' && ctl('resume', 'Retomar', 'btn !py-1.5')}
          {canControl && [...LIVE, 'paused'].includes(s.status) && ctl('cancel', 'Cancelar', 'btn-secondary !py-1.5 !text-red-600', 'Cancelar esta execução? O contato não recebe mais nada deste fluxo.')}
          {canControl && s.status === 'failed' && !unknown && ctl('retry', 'Tentar de novo', 'btn !py-1.5', 'Repetir a partir da etapa que falhou? Ações já concluídas não são refeitas.')}
        </div>
      </PageHeader>

      {s.conversationId && <Link href={`/atendimentos/${s.conversationId}`} className="text-sm font-semibold text-leaf-700">Abrir a conversa →</Link>}
      {s.error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">{s.error}</p>}
      {s.detail && !s.error && <p className="rounded-xl bg-forest-50 px-4 py-3 text-sm text-forest-700">{s.detail}</p>}
      {s.status === 'failed' && unknown && <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">Uma ação externa ficou com resultado desconhecido. Confira no outro sistema antes de qualquer coisa: por segurança, esta execução não pode ser repetida daqui.</p>}
      {s.wakeAt && LIVE.includes(s.status) && <p className="text-sm text-forest-500">Próximo passo previsto: {formatDateTime(s.wakeAt)} (etapa {label.get(s.node ?? '') ?? s.node}).</p>}

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <section className="card">
          <h2 className="text-sm font-semibold text-forest-900">Caminho percorrido</h2>
          {!canLogs ? <p className="mt-2 text-sm text-forest-400">Os passos detalhados aparecem para quem tem a permissão “Ver histórico detalhado e erros dos fluxos”.</p> : (
            <ol className="mt-3 space-y-2">
              {s.steps.map((t) => (
                <li key={t.id} className={`rounded-xl border px-3 py-2 text-[13px] ${t.status === 'error' ? 'border-red-200 bg-red-50/40' : 'border-forest-100'}`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span><b className="text-forest-900">{label.get(t.nodeId) ?? t.nodeId}</b> <span className="text-forest-400">· {nodeTypeLabel(t.nodeType)}</span></span>
                    <span className="text-[12px] text-forest-400">{formatDateTime(t.at)} · {STEP_STATUS[t.status] ?? t.status}{t.port ? ` → ${t.port}` : ''}{t.durationMs ? ` · ${t.durationMs} ms` : ''}</span>
                  </div>
                  {t.error && <p className="mt-1 text-red-700">{t.error}</p>}
                  {(t.tokensIn > 0 || t.costMicros > 0) && <p className="mt-1 text-[12px] text-forest-500">IA: {t.tokensIn + t.tokensOut} tokens · {usd(t.costMicros)}</p>}
                  {(json(t.input) || json(t.output)) && (
                    <details className="mt-1"><summary className="cursor-pointer text-[12px] font-semibold text-forest-500">Entrada e saída</summary>
                      <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-forest-50 p-2 text-[11.5px] text-forest-700">{json({ entrada: t.input, saida: t.output })}</pre></details>)}
                </li>))}
              {!s.steps.length && <li className="text-sm text-forest-400">Nenhum passo registrado.</li>}
            </ol>)}
        </section>
        <aside className="space-y-4">
          <section className="card">
            <h2 className="text-sm font-semibold text-forest-900">Variáveis</h2>
            <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all text-[11.5px] text-forest-700">{json(s.vars) || 'Nenhuma.'}</pre>
          </section>
          {canLogs && (
            <section className="card">
              <h2 className="text-sm font-semibold text-forest-900">Ações externas</h2>
              <p className="text-[12px] text-forest-400">Cada envio ou chamada fica registrado para nunca ser feito duas vezes.</p>
              <ul className="mt-2 space-y-1 text-[12.5px]">
                {s.effects.map((e) => <li key={e.key} className="flex justify-between gap-2"><span className="truncate text-forest-700">{e.kind} · {e.key}</span><span className={EFFECT[e.status]?.c}>{EFFECT[e.status]?.t ?? e.status}</span></li>)}
                {!s.effects.length && <li className="text-forest-400">Nenhuma.</li>}
              </ul>
            </section>)}
          {s.parentSessionId && <Link href={`/automacoes/execucoes/${s.parentSessionId}`} className="block text-sm font-semibold text-leaf-700">Execução que chamou este subfluxo →</Link>}
          <Link href={`/automacoes/fluxos/${s.flowId}`} className="block text-sm font-semibold text-leaf-700">Abrir o fluxo no editor →</Link>
        </aside>
      </div>
    </div>
  );
}
