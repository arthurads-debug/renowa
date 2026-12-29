import { flowEditorOptions, getFlowOrgSettings, listDepartments, listFlowSuppressions, type ServiceDepartment } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { DISTRIBUTION_MODES } from '@nutra/validation';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { AutomationsNav } from '../nav';
import { addSuppressionAction, deleteDepartmentAction, removeSuppressionAction, saveDepartmentAction, saveOrgSettingsAction } from '../fluxos/actions';

export const metadata = { title: 'Configurações das automações' };
export const dynamic = 'force-dynamic';

function DeptForm({ d, users }: { d?: ServiceDepartment; users: { id: string; name: string }[] }) {
  const member = new Map(d?.members.map((m) => [m.userId, m.weight]) ?? []);
  return (
    <ActionForm action={saveDepartmentAction} submit={d ? 'Salvar setor' : 'Criar setor'} reset={!d} className="grid gap-3">
      {d && <input type="hidden" name="departmentId" value={d.id} />}
      <div className="flex flex-wrap gap-2">
        <label className="label flex-1">Nome<input name="name" required minLength={2} maxLength={60} defaultValue={d?.name} placeholder="Ex.: Financeiro" className="input mt-1" /></label>
        <label className="label">Distribuição<select name="mode" defaultValue={d?.mode ?? 'least_load'} className="input mt-1">{Object.entries(DISTRIBUTION_MODES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      </div>
      <fieldset><legend className="label">Pessoas (peso usado na distribuição ponderada)</legend>
        <div className="mt-1 grid gap-1.5 sm:grid-cols-2">{users.map((u) => (
          <label key={u.id} className="flex items-center gap-2 text-[13px] text-forest-700">
            <input type="checkbox" name="members" value={u.id} className="accent-leaf-600" defaultChecked={member.has(u.id)} />
            <span className="flex-1 truncate">{u.name}</span>
            <input type="number" name={`weight_${u.id}`} min={1} max={100} defaultValue={member.get(u.id) ?? 1} className="input !w-16 !px-2 !py-1 lg:!text-[12px]" aria-label={`Peso de ${u.name}`} />
          </label>))}</div></fieldset>
    </ActionForm>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requirePermission('automations.read');
  const org = ctx.org.organizationId;
  const can = (p: string) => ctx.permissions.has(p);
  const [s, depts, sup, opts] = await asCurrentUser((tx) => Promise.all([getFlowOrgSettings(tx, org), listDepartments(tx, org), listFlowSuppressions(tx, org, sp.numero ?? ''), flowEditorOptions(tx, org)]));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Automações" title="Configurações" description="Regras que valem para todos os fluxos da empresa: limites de mensagens, horário de silêncio, pedidos de descadastro e setores para transferência." />
      <AutomationsNav current="/automacoes/configuracoes" />

      <section className="card space-y-3">
        <h2 className="text-sm font-semibold text-forest-900">Limites e silêncio</h2>
        <ActionForm action={saveOrgSettingsAction} submit="Salvar" className="grid gap-3 sm:grid-cols-2">
          <fieldset disabled={!can('automations.publish')} className="contents">
            <label className="label sm:col-span-2">Palavras de descadastro (vírgula)
              <input name="optOutWords" defaultValue={s.optOutWords.join(', ')} className="input mt-1" />
              <span className="text-[12px] font-normal text-forest-400">Quem mandar uma delas deixa de receber mensagens automáticas (fica na lista abaixo).</span></label>
            <label className="label">Máximo de mensagens automáticas por contato por dia<input name="maxPerContactPerDay" type="number" min={1} max={200} defaultValue={s.maxPerContactPerDay} className="input mt-1" /></label>
            <div className="grid grid-cols-2 gap-2">
              <label className="label">Silêncio a partir de<input name="quietStart" type="time" defaultValue={s.quietStart ?? ''} className="input mt-1" /></label>
              <label className="label">até<input name="quietEnd" type="time" defaultValue={s.quietEnd ?? ''} className="input mt-1" /></label>
            </div>
            <p className="text-[12px] text-forest-400 sm:col-span-2">No horário de silêncio (no fuso de cada fluxo) as mensagens automáticas esperam até o fim do período. Quem escreveu nos últimos 30 minutos recebe a resposta na hora.</p>
          </fieldset>
        </ActionForm>
      </section>

      <section className="card space-y-3">
        <h2 className="text-sm font-semibold text-forest-900">Setores para transferência</h2>
        <p className="text-[13px] text-forest-500">Usados pelos blocos “Transferir” e pela transferência em caso de falha.</p>
        {depts.map((d) => (
          <details key={d.id} className="rounded-xl border border-forest-100 p-3">
            <summary className="cursor-pointer text-[14px] font-semibold text-forest-900">{d.name} <span className="font-normal text-forest-400">· {DISTRIBUTION_MODES[d.mode as keyof typeof DISTRIBUTION_MODES] ?? d.mode} · {d.members.map((m) => m.name).join(', ') || 'sem pessoas'}</span></summary>
            {can('conversations.assign') && <div className="mt-3 space-y-2"><DeptForm d={d} users={opts.users} />
              <ActionForm action={deleteDepartmentAction} submit="Apagar setor" submitClass="text-[13px] font-semibold text-forest-400 hover:text-red-600" inline confirm="Apagar este setor?"><input type="hidden" name="id" value={d.id} /></ActionForm></div>}
          </details>))}
        {!depts.length && <p className="text-sm text-forest-400">Nenhum setor. Sem setor, a transferência usa a distribuição da tela Atendimentos.</p>}
        {can('conversations.assign') && <div className="rounded-xl bg-forest-50/60 p-3"><DeptForm users={opts.users} /></div>}
      </section>

      <section className="card space-y-3">
        <h2 className="text-sm font-semibold text-forest-900">Não recebem mensagens automáticas</h2>
        <form method="get" className="flex gap-2"><input name="numero" defaultValue={sp.numero ?? ''} placeholder="Buscar número" className="input !py-2" /><button className="btn-secondary !py-2">Buscar</button></form>
        <ul className="divide-y divide-forest-100 text-sm">
          {sup.map((x) => (
            <li key={x.waId} className="flex flex-wrap items-center gap-2 py-2">
              <span className="font-medium text-forest-900">+{x.waId}</span>
              <span className="text-[12px] text-forest-400">{x.source === 'contact' ? 'pediu pelo WhatsApp' : 'bloqueado pela equipe'}{x.reason ? ` · ${x.reason}` : ''} · {formatDateTime(x.createdAt)}</span>
              {can('automations.edit') && <span className="ml-auto"><ActionForm action={removeSuppressionAction} submit="Liberar" submitClass="text-[13px] font-semibold text-forest-500 hover:text-forest-900" inline
                confirm={x.source === 'contact' ? 'Este contato pediu para não receber. Liberar mesmo assim?' : 'Liberar este número?'}><input type="hidden" name="waId" value={x.waId} /></ActionForm></span>}
            </li>))}
          {!sup.length && <li className="py-2 text-forest-400">Ninguém na lista.</li>}
        </ul>
        {can('automations.edit') && (
          <ActionForm action={addSuppressionAction} submit="Bloquear número" reset className="flex flex-wrap items-end gap-2">
            <label className="label">Número com DDI<input name="waId" required pattern="[0-9]{10,15}" placeholder="5591988887777" className="input mt-1" /></label>
            <label className="label flex-1">Motivo<input name="reason" maxLength={200} className="input mt-1" /></label>
          </ActionForm>)}
      </section>
    </div>
  );
}
