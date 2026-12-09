import { notFound } from 'next/navigation';
import { flowEditorOptions, getFlow, listFlowVersions, whatsappConnection } from '@nutra/domain';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { listTemplates, waReady } from '@/lib/whatsapp';
import { FlowEditor } from '@/components/flows/editor';

export const metadata = { title: 'Editor de fluxo' };
export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission('automations.read');
  const org = ctx.org.organizationId;
  const data = await asCurrentUser(async (tx) => {
    const flow = await getFlow(tx, org, id);
    if (!flow) return null;
    const [options, versions, wa] = await Promise.all([flowEditorOptions(tx, org), listFlowVersions(tx, org, id), whatsappConnection(tx, org)]);
    return { flow, options, versions, wa };
  });
  if (!data) notFound();
  const { flow, options, versions, wa } = data;
  const waOn = wa.status === 'connected' && !!wa.phoneNumberId && await waReady(org);
  const templates = waOn ? (await listTemplates(org, wa.wabaId)).map((t) => ({ name: t.name, language: t.language, body: t.body, params: t.params })) : [];
  const p = ctx.permissions;
  return (
    <FlowEditor
      flow={{ id: flow.id, name: flow.name, description: flow.description, tags: flow.tags, status: flow.status, version: flow.version, rev: flow.rev,
        draftSavedAt: flow.draftSavedAt?.toISOString() ?? null, draft: flow.draft, settings: flow.draftSettings, draftChanged: flow.draftChanged }}
      options={{ ...options, flows: options.flows.filter((f) => f.id !== flow.id), templates }}
      versions={versions.map((v) => ({ ...v, publishedAt: v.publishedAt.toISOString() }))}
      perms={{ edit: p.has('automations.edit'), publish: p.has('automations.publish'), test: p.has('automations.test') }}
    />
  );
}
