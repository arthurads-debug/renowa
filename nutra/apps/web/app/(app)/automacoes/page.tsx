import Link from 'next/link';
import { flowDashboard, listFlows } from '@nutra/domain';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { AutomationsNav } from './nav';
import { nodeTypeLabel, seconds, SESSION_STATUS, usd } from './fluxos/labels';

export const metadata = { title: 'Automações' };
export const dynamic = 'force-dynamic';

const PERIODS = [['1', 'Hoje'], ['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias']] as const;
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requirePermission('automations.read');
  const org = ctx.org.organizationId;
  const days = PERIODS.some(([d]) => d === sp.dias) ? Number(sp.dias) : 30;
  const to = new Date(); const from = new Date(to.getTime() - days * 86_400_000);
  const [d, flows] = await asCurrentUser((tx) => Promise.all([
    flowDashboard(tx, org, { from, to, flowId: sp.fluxo, status: sp.situacao }),
    listFlows(tx, org),
  ]));
  const name = new Map(flows.map((f) => [f.id, f.name]));
  const finished = d.completed + d.failed + d.transferred + d.cancelled;
  const worst = [...d.byNode].filter((n) => n.errors > 0).sort((a, b) => b.errors - a.errors).slice(0, 8);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Comercial" title="Automações"
        description="Fluxos visuais que atendem no WhatsApp, consultam pedidos, movem o CRM e chamam outros sistemas — com histórico de cada execução.">
        {ctx.permissions.has('automations.create') && <Link href="/automacoes/modelos" className="btn">Novo fluxo</Link>}
      </PageHeader>
      <AutomationsNav current="/automacoes" />

      <form className="flex flex-wrap items-end gap-2" method="get">
        <label className="label">Período
          <select name="dias" defaultValue={String(days)} className="input mt-1 !py-2">{PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="label">Fluxo
          <select name="fluxo" defaultValue={sp.fluxo ?? ''} className="input mt-1 !py-2"><option value="">Todos</option>{flows.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
        <label className="label">Situação
          <select name="situacao" defaultValue={sp.situacao ?? ''} className="input mt-1 !py-2"><option value="">Todas</option>{Object.entries(SESSION_STATUS).map(([k, v]) => <option key={k} value={k}>{v.t}</option>)}</select></label>
        <button className="btn-secondary !py-2">Filtrar</button>
      </form>

      {!flows.length ? (
        <div className="card text-center">
          <p className="text-sm text-forest-600">Nenhum fluxo ainda. Comece por um modelo pronto (triagem, recuperação, pós-venda…) ou um fluxo em branco.</p>
          <Link href="/automacoes/modelos" className="btn mt-3">Ver modelos</Link>
        </div>
      ) : <>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Execuções no período" value={d.total} sub={`${d.running} em andamento agora`} />
          <Stat label="Concluídas" value={d.completed} sub={`${pct(d.completed, finished)} das finalizadas`} />
          <Stat label="Passadas para a equipe" value={d.transferred} sub={pct(d.transferred, finished)} />
          <Stat label="Falhas" value={d.failed} sub={pct(d.failed, finished)} tone={d.failed ? 'bad' : 'default'} />
          <Stat label="Tempo médio até terminar" value={d.avgSeconds ? seconds(d.avgSeconds) : '—'} />
          <Stat label="Mensagens enviadas" value={d.messages} />
          <Stat label="Chamadas de IA" value={d.aiCalls} sub={`${(d.tokensIn + d.tokensOut).toLocaleString('pt-BR')} tokens`} />
          <Stat label="Custo estimado de IA" value={usd(d.costMicros)} sub="pelo preço de tabela da Anthropic" />
        </div>

        <section className="card overflow-x-auto !p-0">
          <h2 className="px-5 pt-4 text-sm font-semibold text-forest-900">Por fluxo</h2>
          <table className="table mt-2">
            <thead><tr><th>Fluxo</th><th>Execuções</th><th>Concluídas</th><th>Com a equipe</th><th>Falhas</th><th>Tempo médio</th></tr></thead>
            <tbody>
              {d.byFlow.map((f) => (
                <tr key={f.flowId}>
                  <td><Link className="font-semibold text-forest-900 hover:text-leaf-700" href={`/automacoes/fluxos/${f.flowId}`}>{f.name}</Link></td>
                  <td>{f.total}</td><td>{f.completed}</td><td>{f.transferred}</td><td className={f.failed ? 'font-semibold text-red-600' : ''}>{f.failed}</td>
                  <td>{f.avgSeconds ? seconds(Number(f.avgSeconds)) : '—'}</td>
                </tr>))}
              {!d.byFlow.length && <tr><td colSpan={6} className="text-forest-400">Nenhuma execução no período.</td></tr>}
            </tbody>
          </table>
        </section>

        <div className="grid gap-4 lg:grid-cols-2">
          <section className="card">
            <h2 className="text-sm font-semibold text-forest-900">Blocos com mais erros</h2>
            <ul className="mt-2 divide-y divide-forest-100 text-sm">
              {worst.map((n) => (
                <li key={`${n.flowId}-${n.nodeId}`} className="flex justify-between gap-3 py-2">
                  <span><span className="font-medium text-forest-900">{nodeTypeLabel(n.type)}</span> <span className="text-forest-400">· {name.get(n.flowId) ?? 'fluxo'} · {n.nodeId}</span></span>
                  <span className="whitespace-nowrap text-red-600">{n.errors} de {n.runs}</span>
                </li>))}
              {!worst.length && <li className="py-2 text-forest-400">Nenhum erro no período.</li>}
            </ul>
            <Link href="/automacoes/logs" className="mt-2 inline-block text-xs font-semibold text-leaf-700">Ver logs e erros →</Link>
          </section>
          <section className="card">
            <h2 className="text-sm font-semibold text-forest-900">Onde os contatos param de responder</h2>
            <ul className="mt-2 divide-y divide-forest-100 text-sm">
              {d.abandon.slice(0, 8).map((a) => (
                <li key={`${a.flowId}-${a.nodeId}`} className="flex justify-between gap-3 py-2">
                  <span><span className="font-medium text-forest-900">{a.nodeId}</span> <span className="text-forest-400">· {name.get(a.flowId) ?? 'fluxo'}</span></span>
                  <span className="whitespace-nowrap text-forest-600">{a.count}</span>
                </li>))}
              {!d.abandon.length && <li className="py-2 text-forest-400">Sem abandono registrado no período.</li>}
            </ul>
          </section>
        </div>
      </>}
    </div>
  );
}
