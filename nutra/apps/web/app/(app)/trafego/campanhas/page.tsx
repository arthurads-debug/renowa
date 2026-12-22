import Link from 'next/link';
import { listActiveMembers, listCampaigns, listPlatformCampaigns, listSellerCampaigns } from '@nutra/domain';
import { formatBRL } from '@nutra/shared';
import { setCampaignSellerAction } from '../../vendedor/actions';
import { CAMPAIGN_PLATFORM, CAMPAIGN_STATUS, adStatusLabel } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Tone } from '@/components/ui/status-badge';
import { createCampaignAction, updateCampaignAction } from '../actions';
import { MarketingNav } from '../nav';

export const metadata = { title: 'Campanhas' };

function Fields({ c }: { c?: { name: string; platform: string; adIds: string[]; utmSource: string | null; utmMedium: string | null; utmCampaign: string | null; notes: string | null } }) {
  return (
    <>
      <label className="label sm:col-span-3">Nome<input name="name" required minLength={2} maxLength={120} defaultValue={c?.name} className="input mt-1" /></label>
      <label className="label sm:col-span-3">Plataforma<select name="platform" required defaultValue={c?.platform ?? 'meta'} className="input mt-1">
        {Object.entries(CAMPAIGN_PLATFORM).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label className="label sm:col-span-6">IDs dos anúncios Click-to-WhatsApp
        <textarea name="adIds" rows={2} defaultValue={c?.adIds.join('\n')} placeholder="Um por linha (ID do anúncio no Gerenciador de Anúncios). Opcional." className="input mt-1 font-mono text-xs" /></label>
      <label className="label sm:col-span-2">utm_source<input name="utmSource" maxLength={80} defaultValue={c?.utmSource ?? ''} placeholder="facebook" className="input mt-1" /></label>
      <label className="label sm:col-span-2">utm_medium<input name="utmMedium" maxLength={80} defaultValue={c?.utmMedium ?? ''} placeholder="paid_social" className="input mt-1" /></label>
      <label className="label sm:col-span-2">utm_campaign<input name="utmCampaign" maxLength={120} defaultValue={c?.utmCampaign ?? ''} className="input mt-1" /></label>
      <label className="label sm:col-span-6">Observações<input name="notes" maxLength={2000} defaultValue={c?.notes ?? ''} placeholder="Opcional" className="input mt-1" /></label>
    </>
  );
}

export default async function Page() {
  const ctx = await requirePermission('marketing.read');
  const canManage = ctx.permissions.has('marketing.manage');
  const org = ctx.org.organizationId;
  const [all, platform, members, imported] = await asCurrentUser(async (tx) => [
    await listCampaigns(tx, org, { includeArchived: true }),
    await listSellerCampaigns(tx, org),
    canManage ? await listActiveMembers(tx, org) : [],
    await listPlatformCampaigns(tx, org),
  ] as const);
  // campanha que só existe por causa de uma campanha de anúncio fora dos relatórios (Conexões › Escolher campanhas) não aparece aqui
  const counted = new Set(imported.filter((c) => c.counted).map((c) => c.campaignId));
  const out = new Set(imported.filter((c) => !c.counted && !counted.has(c.campaignId)).map((c) => c.campaignId));
  const rows = all.filter((c) => !out.has(c.id));
  const nameOf = new Map(members.map((m) => [m.userId, m.name]));
  // situação real vem da plataforma; "ativa" aqui dentro só quer dizer que o código de rastreio está em uso
  const adStatus = new Map<string, string | null>();
  for (const p of platform) if (p.campaignId && (!adStatus.has(p.campaignId) || p.status === 'ACTIVE')) adStatus.set(p.campaignId, p.status);
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Marketing" title="Campanhas"
        description="Cada campanha tem um código. Conversas que chegam com o código na mensagem (#CÓDIGO) ou por um anúncio cujo ID esteja listado aqui são atribuídas automaticamente." />
      <MarketingNav current="/trafego/campanhas" permissions={ctx.permissions} />

      {canManage && (
        <details className="card">
          <summary className="cursor-pointer list-none font-semibold text-forest-900">+ Nova campanha</summary>
          <ActionForm action={createCampaignAction} submit="Criar campanha" reset className="mt-4 grid items-end gap-3 sm:grid-cols-6"><Fields /></ActionForm>
        </details>
      )}

      {/* Campanhas do Facebook/Google por vendedora: o gasto vai para o painel dela (CPA, ROAS) */}
      <section id="vendedoras" className="card scroll-mt-24">
        <h2 className="font-bold text-forest-900">Campanhas dos anúncios por vendedora</h2>
        <p className="mt-1 text-sm text-forest-500">Marque de quem é cada campanha. O gasto dela entra no painel da vendedora, com CPA, custo por conversa e ROAS.
          {canManage && <> Falta alguma? <Link href="/trafego/conexoes#campanhas" className="font-semibold text-brand-700 hover:underline">Escolher quais campanhas contam</Link></>}</p>
        {platform.length === 0 ? <p className="mt-4 text-sm text-forest-400">Nenhuma campanha importada das contas de anúncio ativas.</p> : (
          <ul className="mt-4 divide-y divide-forest-100">{platform.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-forest-900">{c.name}</p>
                <p className="text-xs text-forest-400">{c.account} · {adStatusLabel(c.status)} · {formatBRL(c.spend30)} nos últimos 30 dias</p>
              </div>
              {canManage ? (
                <ActionForm action={setCampaignSellerAction} submit="Salvar" submitClass="btn-secondary !py-1.5" inline className="flex items-center gap-2">
                  <input type="hidden" name="campaignId" value={c.id} />
                  <select name="userId" defaultValue={c.sellerId ?? ''} className="input !w-52 !py-1.5" aria-label={`Vendedora da campanha ${c.name}`}>
                    <option value="">Sem vendedora</option>
                    {members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
                  </select>
                </ActionForm>
              ) : <span className="text-sm text-forest-500">{c.sellerId ? nameOf.get(c.sellerId) ?? 'Vendedora' : 'Sem vendedora'}</span>}
            </li>))}
          </ul>
        )}
      </section>

      {rows.length === 0 ? <EmptyState title="Nenhuma campanha" text={canManage ? 'Crie a primeira campanha para gerar o código e os links de rastreio.' : 'As campanhas criadas pelo marketing aparecem aqui.'} /> : (
        <ul className="space-y-3">{rows.map((c) => (
          <li key={c.id} className={`card ${c.status === 'archived' ? 'opacity-70' : ''}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 font-semibold text-forest-900">{c.name}
                  {adStatus.has(c.id) && <Tone tone={adStatus.get(c.id) === 'ACTIVE' ? 'ok' : 'muted'}>{adStatusLabel(adStatus.get(c.id))}</Tone>}
                  {c.status !== 'active' ? <Tone tone="muted">Código {(CAMPAIGN_STATUS[c.status] ?? c.status).toLowerCase().replace(/a$/, 'o')}</Tone>
                    : !adStatus.has(c.id) && <Tone tone="muted">Só código de rastreio</Tone>}</p>
                <p className="mt-1 text-xs text-forest-400">{CAMPAIGN_PLATFORM[c.platform] ?? c.platform}
                  {c.adIds.length > 0 && <> · {c.adIds.length} anúncio(s) ligado(s)</>}
                  {(c.utmSource || c.utmCampaign) && <> · utm {[c.utmSource, c.utmMedium, c.utmCampaign].filter(Boolean).join(' / ')}</>}</p>
                {c.notes && <p className="mt-1 text-sm text-forest-600">{c.notes}</p>}
              </div>
              <p className="rounded-lg bg-forest-50 px-3 py-1.5 font-mono text-lg font-bold tracking-widest text-forest-900" title="Código de rastreio">#{c.code}</p>
            </div>
            {canManage && (
              <details className="mt-3 border-t border-forest-50 pt-3">
                <summary className="cursor-pointer list-none text-sm font-semibold text-forest-500 hover:text-forest-800">Editar</summary>
                <ActionForm action={updateCampaignAction} submit="Salvar" className="mt-3 grid items-end gap-3 sm:grid-cols-6">
                  <input type="hidden" name="campaignId" value={c.id} />
                  <Fields c={c} />
                  <label className="label sm:col-span-2">Código de rastreio<select name="status" defaultValue={c.status} className="input mt-1">
                    {Object.entries(CAMPAIGN_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                </ActionForm>
              </details>
            )}
          </li>))}
        </ul>
      )}
    </div>
  );
}
