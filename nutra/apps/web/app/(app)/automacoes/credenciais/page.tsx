import { headers } from 'next/headers';
import { listFlowCredentials, listFlowWebhooks } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { CREDENTIAL_KINDS } from '@nutra/validation';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { publicOrigin } from '@/lib/env';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { AutomationsNav } from '../nav';
import { createWebhookAction, deleteCredentialAction, deleteWebhookAction, saveCredentialAction, toggleWebhookAction } from '../fluxos/actions';

export const metadata = { title: 'Credenciais das automações' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const ctx = await requirePermission('automations.read');
  const org = ctx.org.organizationId;
  const canManage = ctx.permissions.has('automations.integrations');
  const [creds, hooks] = await asCurrentUser((tx) => Promise.all([listFlowCredentials(tx, org), listFlowWebhooks(tx, org)]));
  const base = `${publicOrigin(await headers())}/nutra/api/webhooks/fluxos`;
  const hmac = creds.filter((c) => c.kind === 'hmac');
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Automações" title="Credenciais e webhooks"
        description="Chaves que os blocos “Requisição HTTP” e “Enviar webhook” usam, e os endereços que outros sistemas chamam para iniciar fluxos. O segredo vai direto para o cofre (Vault): ninguém vê de novo, nem aqui." />
      <AutomationsNav current="/automacoes/credenciais" />

      <section className="card space-y-4">
        <h2 className="text-sm font-semibold text-forest-900">Credenciais</h2>
        {!creds.length && <p className="text-sm text-forest-500">Nenhuma credencial. Blocos que chamam APIs externas ficam “aguardando credenciais” até você cadastrar uma.</p>}
        <ul className="divide-y divide-forest-100">
          {creds.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-forest-900">{c.name} <span className="badge bg-forest-50 text-forest-600">{CREDENTIAL_KINDS[c.kind as keyof typeof CREDENTIAL_KINDS] ?? c.kind}</span></p>
                <p className="text-[12.5px] text-forest-500">
                  Guardada no cofre · termina em …{c.hint}{c.headerName ? ` · cabeçalho ${c.headerName}` : ''} · {c.allowedHosts.length ? `só para ${c.allowedHosts.join(', ')}` : 'qualquer domínio público (https)'} · usada em {c.usedBy} fluxo(s) · {formatDateTime(c.createdAt)}
                </p>
              </div>
              {canManage && <ActionForm action={deleteCredentialAction} submit="Apagar" submitClass="text-[13px] font-semibold text-forest-400 hover:text-red-600" inline
                confirm={`Apagar a credencial "${c.name}" do cofre? Blocos que a usam vão falhar até você escolher outra.`}><input type="hidden" name="id" value={c.id} /></ActionForm>}
            </li>))}
        </ul>
        {canManage && (
          <ActionForm action={saveCredentialAction} submit="Guardar no cofre" reset className="grid gap-3 rounded-xl bg-forest-50/60 p-4 sm:grid-cols-2">
            <label className="label">Nome<input name="name" required maxLength={80} placeholder="Ex.: API do ERP" className="input mt-1" /></label>
            <label className="label">Tipo<select name="kind" className="input mt-1" defaultValue="bearer">{Object.entries(CREDENTIAL_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label className="label">Nome do cabeçalho (só “Cabeçalho personalizado”)<input name="headerName" maxLength={60} placeholder="X-Api-Key" className="input mt-1" /></label>
            <label className="label">Domínios permitidos (vírgula; vazio = qualquer público)<input name="allowedHosts" placeholder="api.exemplo.com.br" className="input mt-1" /></label>
            <label className="label sm:col-span-2">Segredo (token, chave, usuario:senha ou segredo HMAC)
              <input name="secret" type="password" required minLength={8} maxLength={4000} autoComplete="off" className="input mt-1" /></label>
            <p className="text-[12px] text-forest-400 sm:col-span-2">Chamadas só saem por https para endereços públicos (bloqueio de rede interna). O segredo não aparece em logs nem nas execuções.</p>
          </ActionForm>
        )}
      </section>

      <section className="card space-y-4">
        <h2 className="text-sm font-semibold text-forest-900">Webhooks de entrada</h2>
        <p className="text-[13px] text-forest-500">Use no gatilho “Webhook recebido”. O outro sistema envia <code>POST</code> com JSON e assina com o segredo HMAC escolhido:</p>
        <pre className="overflow-x-auto rounded-xl bg-forest-950 p-3 text-[12px] leading-relaxed text-lime-200">{`x-nutra-timestamp: <segundos Unix>   (tolerância de 5 minutos)
x-nutra-signature: sha256=<hex de HMAC-SHA256(segredo, "<timestamp>.<corpo>")>
x-nutra-delivery:  <id único da entrega>  (opcional, evita processar duas vezes)
Telefone do contato no JSON: wa_id, whatsapp, telefone ou phone`}</pre>
        <ul className="divide-y divide-forest-100">
          {hooks.map((w) => (
            <li key={w.id} className="space-y-1 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-forest-900">{w.name}</span>
                <span className={`badge ${w.enabled ? 'bg-leaf-50 text-leaf-800' : 'bg-forest-50 text-forest-500'}`}>{w.enabled ? 'Ligado' : 'Desligado'}</span>
                <span className="text-[12px] text-forest-400">assinatura: {w.credentialName} · {w.lastReceivedAt ? `último recebido ${formatDateTime(w.lastReceivedAt)}` : 'nada recebido ainda'}</span>
                {canManage && <span className="ml-auto flex gap-2">
                  <ActionForm action={toggleWebhookAction} submit={w.enabled ? 'Desligar' : 'Ligar'} submitClass="text-[13px] font-semibold text-forest-500 hover:text-forest-900" inline>
                    <input type="hidden" name="id" value={w.id} /><input type="hidden" name="enabled" value={String(!w.enabled)} /></ActionForm>
                  <ActionForm action={deleteWebhookAction} submit="Apagar" submitClass="text-[13px] font-semibold text-forest-400 hover:text-red-600" inline confirm="Apagar este endereço? Quem chamar recebe 404."><input type="hidden" name="id" value={w.id} /></ActionForm>
                </span>}
              </div>
              <code className="block break-all rounded-lg bg-forest-50 px-2.5 py-1.5 text-[12px] text-forest-800">{base}/{w.token}</code>
            </li>))}
          {!hooks.length && <li className="py-2 text-sm text-forest-400">Nenhum endereço criado.</li>}
        </ul>
        {canManage && (hmac.length ? (
          <ActionForm action={createWebhookAction} submit="Criar endereço" reset className="flex flex-wrap items-end gap-2">
            <label className="label flex-1">Nome<input name="name" required maxLength={80} placeholder="Ex.: Pedidos da loja" className="input mt-1" /></label>
            <label className="label">Segredo de assinatura<select name="credentialId" className="input mt-1">{hmac.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          </ActionForm>
        ) : <p className="rounded-xl bg-amber-50 px-3 py-2 text-[13px] text-amber-900">Aguardando credenciais: cadastre antes uma credencial do tipo “Segredo de assinatura (HMAC)”.</p>)}
      </section>
    </div>
  );
}
