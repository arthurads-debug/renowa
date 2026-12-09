import Link from 'next/link';
import { listFlowErrors, listFlows } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader } from '@/components/ui/page-header';
import { AutomationsNav } from '../nav';
import { nodeTypeLabel } from '../fluxos/labels';

export const metadata = { title: 'Logs e erros dos fluxos' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requirePermission('automations.logs');
  const org = ctx.org.organizationId;
  const days = Math.min(Math.max(Number(sp.dias) || 7, 1), 90);
  const [rows, flows] = await asCurrentUser((tx) => Promise.all([listFlowErrors(tx, org, { flowId: sp.fluxo, from: new Date(Date.now() - days * 86_400_000), limit: 300 }), listFlows(tx, org)]));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Automações" title="Logs e erros" description="Falhas e novas tentativas de cada bloco. Segredos e chaves nunca aparecem aqui." />
      <AutomationsNav current="/automacoes/logs" />
      <form method="get" className="flex flex-wrap items-end gap-2">
        <label className="label">Fluxo<select name="fluxo" defaultValue={sp.fluxo ?? ''} className="input mt-1 !py-2"><option value="">Todos</option>{flows.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
        <label className="label">Período<select name="dias" defaultValue={String(days)} className="input mt-1 !py-2">{[1, 7, 30, 90].map((d) => <option key={d} value={d}>{d === 1 ? 'Hoje' : `${d} dias`}</option>)}</select></label>
        <button className="btn-secondary !py-2">Filtrar</button>
      </form>
      <div className="card overflow-x-auto !p-0">
        <table className="table">
          <thead><tr><th>Quando</th><th>Fluxo</th><th>Bloco</th><th>Tipo</th><th>Erro</th><th /></tr></thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.stepId}>
                <td className="whitespace-nowrap">{formatDateTime(e.at)}</td>
                <td>{e.flowName}</td>
                <td>{nodeTypeLabel(e.nodeType)} <span className="text-forest-400">· {e.nodeId}</span></td>
                <td><span className={`badge ${e.status === 'error' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}>{e.status === 'error' ? 'Erro' : 'Nova tentativa'}</span></td>
                <td className="max-w-[420px] text-[13px] text-forest-700">{e.error}{e.contact && <span className="block text-[12px] text-forest-400">{e.contact}</span>}</td>
                <td><Link href={`/automacoes/execucoes/${e.sessionId}`} className="text-[13px] font-semibold text-leaf-700">Execução →</Link></td>
              </tr>))}
            {!rows.length && <tr><td colSpan={6} className="text-forest-400">Nenhum erro no período.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
