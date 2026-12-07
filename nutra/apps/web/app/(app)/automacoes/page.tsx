import Link from 'next/link';
import { listFunnelRuns, listFunnels, whatsappConnection, type Funnel, type FunnelRunRow } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { waConfig } from '@/lib/whatsapp';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { AutomationsNav } from './nav';
import { createFunnelAction, toggleFunnelAction } from './actions';
import { TRIGGER_LABEL } from './funis/labels';

export const metadata = { title: 'Funis do WhatsApp' };
export const dynamic = 'force-dynamic';

const RUN_LABEL: Record<FunnelRunRow['status'], { t: string; c: string }> = {
  running: { t: 'Enviando', c: 'bg-lime-200 text-forest-900' }, waiting_reply: { t: 'Esperando resposta', c: 'bg-lime-100 text-forest-800' },
  waiting_time: { t: 'Em espera', c: 'bg-forest-50 text-forest-700' }, handed_off: { t: 'Com a atendente', c: 'bg-forest-900 text-white' },
  done: { t: 'Concluiu', c: 'bg-forest-50 text-forest-500' }, stopped: { t: 'Parado', c: 'bg-forest-50 text-forest-500' }, failed: { t: 'Falhou', c: 'bg-red-50 text-red-700' },
};

function triggerText(f: Funnel): string {
  if (f.trigger === 'keyword') return `${TRIGGER_LABEL.keyword}: ${f.keywords.slice(0, 3).join(', ')}${f.keywords.length > 3 ? '…' : ''}`;
  if (f.trigger === 'ad') { const n = f.campaignIds.length + f.adIds.length; return n ? `${TRIGGER_LABEL.ad} (${n} selecionado${n > 1 ? 's' : ''})` : `${TRIGGER_LABEL.ad} (qualquer anúncio)`; }
  return TRIGGER_LABEL[f.trigger];
}

export default async function Page() {
  const ctx = await requirePermission('automations.read');
  const org = ctx.org.organizationId;
  const canManage = ctx.permissions.has('automations.manage');
  const [funnels, runs, wa] = await asCurrentUser((tx) => Promise.all([listFunnels(tx, org), listFunnelRuns(tx, org, { limit: 12 }), whatsappConnection(tx, org)]));
  const waOn = wa.status === 'connected' && !!wa.phoneNumberId && waConfig() !== null;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Comercial" title="Automações WhatsApp"
        description="O funil atende o lead assim que ele chama: dá boas-vindas, pergunta, manda áudio ou foto e passa para a atendente na hora certa." />
      <AutomationsNav current="/automacoes" />

      {!waOn && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>Os funis só mandam mensagens com o WhatsApp conectado.</b> Você já pode montar e deixar tudo pronto; para enviar, conecte o número em{' '}
          <Link href="/admin/integracoes/whatsapp" className="font-semibold underline">Integrações</Link>.
        </div>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-lg font-bold text-forest-900">Seus funis</h2>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <ActionForm action={createFunnelAction} submit="Usar modelo pronto" submitClass="btn-secondary" inline><input type="hidden" name="template" value="starter" /></ActionForm>
              <ActionForm action={createFunnelAction} submit="+ Novo funil" submitClass="btn" inline><input type="hidden" name="template" value="blank" /></ActionForm>
            </div>
          )}
        </div>

        {funnels.length === 0 ? (
          <div className="card flex flex-col items-start gap-2 py-10">
            <p className="font-semibold text-forest-900">Nenhum funil ainda.</p>
            <p className="max-w-xl text-sm text-forest-500">Comece pelo <b>modelo pronto</b>: boas-vindas, pergunta do objetivo com botões e passagem para a atendente. Depois é só trocar os textos.</p>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {funnels.map((f, i) => (
              <article key={f.id} className="card reveal flex flex-col gap-4" style={{ ['--i' as string]: i }}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link href={`/automacoes/funis/${f.id}`} className="block truncate text-base font-bold text-forest-900 hover:underline">{f.name}</Link>
                    <p className="mt-0.5 truncate text-xs text-forest-400">{triggerText(f)} · {f.flow.nodes.length} passo{f.flow.nodes.length === 1 ? '' : 's'}</p>
                  </div>
                  {canManage ? (
                    <ActionForm action={toggleFunnelAction} inline submitClass={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition ${f.enabled ? 'bg-lime-300 text-forest-900' : 'bg-forest-50 text-forest-500 hover:bg-forest-100'}`}
                      submit={<><span className={`h-1.5 w-1.5 rounded-full ${f.enabled ? 'bg-leaf-600' : 'bg-forest-300'}`} />{f.enabled ? 'Ligado' : 'Desligado'}</>}>
                      <input type="hidden" name="funnelId" value={f.id} /><input type="hidden" name="enabled" value={String(!f.enabled)} />
                    </ActionForm>
                  ) : <span className="text-xs font-semibold text-forest-500">{f.enabled ? 'Ligado' : 'Desligado'}</span>}
                </div>
                <dl className="grid grid-cols-3 gap-2 text-center">
                  {[['Entraram', f.stats.entered], ['No funil agora', f.stats.active], ['Para a atendente', f.stats.handedOff]].map(([l, v]) => (
                    <div key={l as string} className="rounded-xl bg-forest-50/70 px-2 py-2">
                      <dd className="text-lg font-bold tabular-nums text-forest-900">{v}</dd>
                      <dt className="text-[11px] leading-tight text-forest-500">{l}</dt>
                    </div>
                  ))}
                </dl>
                <div className="mt-auto flex items-center justify-between text-xs text-forest-400">
                  <span>últimos 30 dias{f.stats.failed > 0 && <span className="ml-1 text-red-600">· {f.stats.failed} falha(s)</span>}</span>
                  <Link href={`/automacoes/funis/${f.id}`} className="font-semibold text-forest-700 hover:text-forest-900">{canManage ? 'Editar →' : 'Ver →'}</Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {runs.length > 0 && (
        <section className="card space-y-3">
          <h2 className="font-bold text-forest-900">Contatos nos funis</h2>
          <ul className="divide-y divide-forest-100">
            {runs.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <Link href={`/atendimentos/${r.conversationId}`} className="text-sm font-semibold text-forest-900 hover:underline">{r.contact}</Link>
                  <p className="truncate text-xs text-forest-400">{r.funnelName}{r.detail && r.status !== 'waiting_reply' && r.status !== 'waiting_time' ? ` · ${r.detail}` : ''}</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${RUN_LABEL[r.status].c}`}>{RUN_LABEL[r.status].t}</span>
                  <span className="w-28 text-right text-xs tabular-nums text-forest-400">{formatDateTime(r.updatedAt)}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
