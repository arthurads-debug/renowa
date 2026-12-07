import Link from 'next/link';
import { notFound } from 'next/navigation';
import { funnelAdChoices, getFunnel, listCampaigns, listFunnelMedia, listFunnelRuns } from '@nutra/domain';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { FunnelEditor } from '@/components/funnels/editor';

export const metadata = { title: 'Editar funil' };
export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('automations.read');
  const { id } = await params;
  const org = ctx.org.organizationId;
  const [funnel, media, campaigns, ads, runs] = await asCurrentUser((tx) => Promise.all([
    getFunnel(tx, org, id), listFunnelMedia(tx, org), listCampaigns(tx, org).catch(() => []), funnelAdChoices(tx, org).catch(() => []),
    listFunnelRuns(tx, org, { funnelId: id, limit: 8 }),
  ]));
  if (!funnel) notFound();
  return (
    <div className="space-y-5">
      <Link href="/automacoes" className="inline-flex items-center gap-1 text-sm font-semibold text-forest-500 hover:text-forest-900">← Funis</Link>
      <FunnelEditor
        canManage={ctx.permissions.has('automations.manage')}
        funnel={{ id: funnel.id, name: funnel.name, trigger: funnel.trigger, keywords: funnel.keywords, campaignIds: funnel.campaignIds, adIds: funnel.adIds, flow: funnel.flow, enabled: funnel.enabled, stats: funnel.stats }}
        media={media.map((m) => ({ id: m.id, kind: m.kind, fileName: m.fileName, voice: m.voice, sizeBytes: m.sizeBytes }))}
        campaigns={campaigns.filter((c) => c.status !== 'archived').map((c) => ({ id: c.id, name: c.name }))}
        ads={ads}
        runs={runs.map((r) => ({ id: r.id, conversationId: r.conversationId, contact: r.contact, status: r.status, node: r.node, detail: r.detail, updatedAt: r.updatedAt.toISOString() }))}
      />
    </div>
  );
}
