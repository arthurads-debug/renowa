import Link from 'next/link';
import { listFlows, listFlowSessions } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader } from '@/components/ui/page-header';
import { AutomationsNav } from '../nav';
import { SESSION_STATUS } from '../fluxos/labels';

export const metadata = { title: 'Execuções dos fluxos' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requirePermission('automations.read');
  const org = ctx.org.organizationId;
  const days = Math.min(Math.max(Number(sp.dias) || 30, 1), 365);
  const from = new Date(Date.now() - days * 86_400_000);
  const [rows, flows] = await asCurrentUser((tx) => Promise.all([listFlowSessions(tx, org, { flowId: sp.fluxo, status: sp.situacao, q: sp.q, from, limit: 200 }), listFlows(tx, org)]));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Automações" title="Execuções" description="Cada vez que um fluxo começa vira uma execução: por onde passou, o que esperou e como terminou." />
      <AutomationsNav current="/automacoes/execucoes" />
      <form method="get" className="flex flex-wrap items-end gap-2">
        <label className="label flex-1">Contato<input name="q" defaultValue={sp.q ?? ''} placeholder="nome ou número" className="input mt-1 !py-2" /></label>
        <label className="label">Fluxo<select name="fluxo" defaultValue={sp.fluxo ?? ''} className="input mt-1 !py-2"><option value="">Todos</option>{flows.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
        <label className="label">Situação<select name="situacao" defaultValue={sp.situacao ?? ''} className="input mt-1 !py-2"><option value="">Todas</option><option value="running">Em andamento</option>
          {Object.entries(SESSION_STATUS).map(([k, v]) => <option key={k} value={k}>{v.t}</option>)}</select></label>
        <label className="label">Período<select name="dias" defaultValue={String(days)} className="input mt-1 !py-2">{[1, 7, 30, 90].map((d) => <option key={d} value={d}>{d === 1 ? 'Hoje' : `${d} dias`}</option>)}</select></label>
        <button className="btn-secondary !py-2">Filtrar</button>
      </form>
      <div className="card overflow-x-auto !p-0">
        <table className="table">
          <thead><tr><th>Contato</th><th>Fluxo</th><th>Situação</th><th>Etapa</th><th>Início</th><th>Atualizada</th></tr></thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td><Link href={`/automacoes/execucoes/${s.id}`} className="font-semibold text-forest-900 hover:text-leaf-700">{s.contact || (s.conversationId ? 'Contato' : 'Sem contato')}</Link></td>
                <td>{s.flowName} <span className="text-forest-400">v{s.version}</span></td>
                <td><span className={`badge ${SESSION_STATUS[s.status]?.c ?? ''}`}>{SESSION_STATUS[s.status]?.t ?? s.status}</span></td>
                <td className="max-w-[260px]"><div className="truncate">{s.nodeLabel || s.node || '—'}</div>{(s.error || s.detail) && <div className={`truncate text-[12px] ${s.error ? 'text-red-600' : 'text-forest-400'}`}>{s.error ?? s.detail}</div>}</td>
                <td className="whitespace-nowrap">{formatDateTime(s.startedAt)}</td>
                <td className="whitespace-nowrap">{formatDateTime(s.updatedAt)}</td>
              </tr>))}
            {!rows.length && <tr><td colSpan={6} className="text-forest-400">Nenhuma execução com esses filtros.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
