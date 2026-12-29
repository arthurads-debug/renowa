import Link from 'next/link';
import { waAlertScreen, waAlertStatus, type WaAlertPerson, type WaAlertRule, type WaAlertStatus } from '@nutra/domain';
import { WA_ALERTS, formatDateTime, formatWa, minutesLabel, waAlert, waRender, type WaAlertDef } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { ActionForm } from '@/components/ui/action-form';
import { Icon } from '@/components/ui/icons';
import { PageHeader } from '@/components/ui/page-header';
import { Tone } from '@/components/ui/status-badge';
import { connectAlertsAction, disconnectAlertsAction, removeRuleAction, saveRuleAction, submitTemplatesAction, testRuleAction } from './actions';

export const metadata = { title: 'Avisos no WhatsApp' };
export const dynamic = 'force-dynamic';

const TEXT: Record<string, [string, 'ok' | 'warn' | 'bad' | 'muted']> = { APPROVED: ['Texto aprovado', 'ok'], PENDING: ['Meta analisando', 'warn'], IN_APPEAL: ['Meta analisando', 'warn'], REJECTED: ['Texto recusado', 'bad'], PAUSED: ['Pausado pela Meta', 'bad'], DISABLED: ['Desativado pela Meta', 'bad'] };
const LOG: Record<string, [string, 'ok' | 'warn' | 'bad' | 'muted']> = { queued: ['Na fila', 'muted'], sending: ['Enviando', 'muted'], sent: ['Enviado', 'ok'], delivered: ['Entregue', 'ok'], read: ['Lido', 'ok'], failed: ['Não saiu', 'bad'] };
const HOURS = Array.from({ length: 17 }, (_, i) => i + 6); const MINUTES = [30, 60, 120, 180];

/** Como a mensagem chega no celular; *trecho* vira negrito, como no WhatsApp. */
function Bubble({ text }: { text: string }) {
  return (
    <div className="rounded-[22px] bg-[#0E211B] p-4" aria-label="Como a mensagem chega">
      <p className="mb-2.5 flex items-center gap-2 text-[13px] font-semibold text-white"><span className="grid h-7 w-7 place-items-center rounded-full bg-[#B8EC84] text-xs font-bold text-[#132B24]">R</span>Renowa Nutra</p>
      <p className="max-w-[340px] whitespace-pre-wrap rounded-2xl rounded-tl-md bg-[#FFFFFF] px-3.5 py-2.5 text-sm leading-relaxed text-[#132B24]">{text.split(/(\*[^*]+\*)/).map((p, i) => (p.startsWith('*') ? <b key={i}>{p.slice(1, -1)}</b> : p))}</p>
    </div>
  );
}

function Steps({ st, approved, rules }: { st: WaAlertStatus | null; approved: number; rules: number }) {
  const live = st?.phoneStatus === 'CONNECTED';
  const rows: [string, boolean, string][] = [
    ['Chave da Meta', !!st, st ? `${st.name ?? 'Conectado'}${st.display ? ` · ${st.display}` : ''}` : 'cole abaixo'],
    ['Número liberado', live, !st ? 'depois da chave' : live ? 'pronto para enviar' : 'a Meta ainda está analisando o nome'],
    ['Textos aprovados', approved === WA_ALERTS.length, `${approved} de ${WA_ALERTS.length}`],
    ['Quem recebe', rules > 0, rules ? `${rules} ${rules === 1 ? 'aviso ligado' : 'avisos ligados'}` : 'escolha abaixo'],
  ];
  return (
    <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{rows.map(([t, ok, sub], i) => (
      <li key={t} className="card flex items-center gap-3">
        <span className={`fn-tile !h-10 !w-10 is-${ok ? 'leaf' : 'amber'} font-bold`}>{ok ? <Icon name="check" className="h-5 w-5" /> : i + 1}</span>
        <span className="min-w-0"><b className="block text-sm text-forest-900">{t}</b><span className="block text-[13px] leading-snug text-forest-500">{sub}</span></span>
      </li>))}
    </ol>
  );
}

function Recipient({ r, d, ready }: { r: WaAlertRule; d: WaAlertDef; ready: boolean }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-forest-50 text-sm font-bold text-forest-700">{r.name.charAt(0).toUpperCase()}</span>
      <span className="min-w-0 flex-1"><b className="block truncate text-sm text-forest-900">{r.name}</b>
        <span className="block text-[13px] text-forest-500">{r.phone ? formatWa(r.phone) : <span className="text-red-600">sem WhatsApp cadastrado</span>} · {d.when === 'hour' ? `todo dia às ${r.hour}h` : d.when === 'minutes' ? `após ${minutesLabel(r.minutes ?? 60)}` : 'na hora'}</span></span>
      {ready && r.phone && <ActionForm action={testRuleAction} submit="Testar" submitClass="btn-secondary !px-3.5 !py-1.5 text-xs" confirm={`Enviar agora uma mensagem de exemplo para ${r.name}?`}><input type="hidden" name="id" value={r.id} /></ActionForm>}
      <ActionForm action={removeRuleAction} submit="Remover" submitClass="text-xs font-semibold text-red-600 hover:underline" inline><input type="hidden" name="id" value={r.id} /></ActionForm>
    </li>
  );
}

function AlertCard({ d, st, rules, people }: { d: WaAlertDef; st: WaAlertStatus | null; rules: WaAlertRule[]; people: WaAlertPerson[] }) {
  const state = st?.templates[d.template]; const [label, tone] = state ? TEXT[state] ?? [state, 'muted' as const] : ['Texto não enviado à Meta', 'muted' as const];
  const free = people.filter((p) => !rules.some((r) => r.userId === p.userId));
  return (
    <section className="card grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)] lg:!p-6" aria-labelledby={`a-${d.kind}`}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h2 id={`a-${d.kind}`} className="fn-h">{d.title}</h2><Tone tone={tone}>{label}</Tone></div>
        <p className="mt-1 text-sm text-forest-500">{d.about}</p>
        {rules.length > 0 ? <ul className="mt-2 divide-y divide-forest-100">{rules.map((r) => <Recipient key={r.id} r={r} d={d} ready={state === 'APPROVED' && st?.phoneStatus === 'CONNECTED'} />)}</ul> : <p className="mt-3 text-sm text-forest-500">Ninguém recebe ainda.</p>}
        {free.length > 0 && (
          <details className="mt-3 rounded-2xl bg-forest-50/60 px-4"><summary className="cursor-pointer !py-3 text-sm font-semibold text-leaf-700">Escolher quem recebe</summary>
            <ActionForm key={rules.length} action={saveRuleAction} submit="Adicionar" className="space-y-3 pb-4">
              <input type="hidden" name="kind" value={d.kind} />
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="label">Pessoa<select name="userId" required defaultValue="" className="input mt-1"><option value="" disabled>Escolha</option>{free.map((p) => <option key={p.userId} value={p.userId} disabled={!p.phone}>{p.name}{p.phone ? '' : ' (sem WhatsApp)'}</option>)}</select></label>
                {d.when === 'hour' && <label className="label">Todo dia às<select name="hour" defaultValue={d.start} className="input mt-1">{HOURS.map((h) => <option key={h} value={h}>{h}h</option>)}</select></label>}
                {d.when === 'minutes' && <label className="label">Espera maior que<select name="minutes" defaultValue={d.start} className="input mt-1">{MINUTES.map((m) => <option key={m} value={m}>{minutesLabel(m)}</option>)}</select></label>}
              </div>
              <label className="flex items-start gap-2.5 text-sm text-forest-700"><input type="checkbox" name="agreed" required className="mt-0.5 h-4 w-4 accent-leaf-500" />Essa pessoa concordou em receber mensagens do Nutra no WhatsApp.</label>
            </ActionForm>
          </details>)}
      </div>
      <Bubble text={waRender(d.text, d.sample)} />
    </section>
  );
}

export default async function Page() {
  const ctx = await requirePermission('integrations.manage'); const org = ctx.org.organizationId;
  const [st, data] = await asCurrentUser(async (tx) => [await waAlertStatus(tx, org), await waAlertScreen(tx, org)] as const);
  const approved = WA_ALERTS.filter((a) => st?.templates[a.template] === 'APPROVED').length; const missing = WA_ALERTS.filter((a) => !st?.templates[a.template]).length;
  const noPhone = data.people.filter((p) => !p.phone);
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Integrações" title="Avisos no WhatsApp" description="O Nutra manda relatórios e avisos no WhatsApp de quem você escolher. Cada pessoa recebe só o que pode ver no sistema.">
        <Link href="/admin/integracoes" className="btn-secondary max-lg:hidden">← Integrações</Link>
      </PageHeader>
      <Steps st={st} approved={approved} rules={data.rules.length} />
      {st?.lastError && <p role="alert" className="card border-red-100 bg-red-50 text-sm text-red-700">{st.lastError}</p>}
      {st && (
        <section className="card flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 text-sm text-forest-600">{missing ? 'Fora de uma conversa aberta, o WhatsApp só aceita textos aprovados pela Meta. Confira os textos abaixo e mande para análise.' : approved === WA_ALERTS.length ? 'Todos os textos estão aprovados.' : 'A Meta está analisando os textos. O Nutra confere sozinho a cada 30 minutos.'}{st.checkedAt && <span className="block text-xs text-forest-500">Última conferência: {formatDateTime(st.checkedAt)}</span>}</p>
          <ActionForm action={submitTemplatesAction} submit={missing ? 'Enviar textos para a Meta' : 'Conferir agora'} submitClass={missing ? 'btn' : 'btn-secondary'} confirm={missing ? 'Enviar os textos para a análise da Meta?' : undefined} />
        </section>)}
      {!st && <KeyCard />}
      {noPhone.length > 0 && <p className="rounded-2xl bg-forest-50 px-4 py-3 text-sm text-forest-700"><b>Falta o WhatsApp de {noPhone.map((p) => p.name.split(' ')[0]).join(', ')}.</b> Cada pessoa coloca o seu em Ver perfil, no canto do menu. Sem ele, não dá para escolher a pessoa.</p>}
      {WA_ALERTS.map((d) => <AlertCard key={d.kind} d={d} st={st} people={data.people} rules={data.rules.filter((r) => r.kind === d.kind)} />)}
      <section className="card">
        <h2 className="fn-h">Últimos envios</h2>
        {data.log.length === 0 ? <p className="mt-2 text-sm text-forest-500">Nenhum aviso enviado ainda.</p> : (
          <ul className="mt-2 divide-y divide-forest-100">{data.log.map((l) => { const [t, tone] = LOG[l.status] ?? [l.status, 'muted' as const]; return (
            <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm"><span className="min-w-0 flex-1"><b className="text-forest-900">{waAlert(l.kind)?.title ?? l.kind}</b><span className="text-forest-500"> para {l.name.split(' ')[0]} · {formatDateTime(l.at)}</span>{l.error && <span className="block text-xs text-red-600">{l.error}</span>}</span><Tone tone={tone}>{t}</Tone></li>); })}
          </ul>)}
      </section>
      {st && <details className="card"><summary className="cursor-pointer text-sm font-semibold text-forest-900">Trocar a chave ou desconectar</summary><div className="mt-3 space-y-5"><KeyForm /><ActionForm action={disconnectAlertsAction} submit="Desconectar" submitClass="btn-secondary text-red-600" confirm="Desconectar? Nenhum aviso sai mais." /></div></details>}
    </div>
  );
}

function KeyCard() {
  return (
    <section className="card grid gap-6 lg:grid-cols-2 lg:!p-6">
      <div><h2 className="fn-h">Conectar o WhatsApp Renowa Nutra</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-forest-700">
          <li>Na Meta, abra <b>Configurações › Usuários do sistema</b> da empresa Renowa e crie um usuário com o nome <b>Nutra avisos</b>.</li>
          <li>Em <b>Atribuir ativos</b>, dê a ele o app <b>Renowa Nutra</b> e a conta de mensagens <b>Renowa Nutra</b>, com controle total.</li>
          <li>Clique em <b>Gerar token</b>, escolha o app <b>Renowa Nutra</b>, sem data de expiração, e marque <b>whatsapp_business_messaging</b> e <b>whatsapp_business_management</b>.</li>
          <li>Copie a chave e cole aqui. Ela aparece uma vez só.</li>
        </ol></div>
      <KeyForm />
    </section>
  );
}
function KeyForm() {
  return (
    <ActionForm action={connectAlertsAction} submit="Conectar" reset className="space-y-3">
      <label className="label">Chave da Meta<input name="token" type="password" autoComplete="off" spellCheck={false} required minLength={40} maxLength={4000} placeholder="Cole aqui" className="input mt-1" /></label>
      <label className="label">Identificação da conta de mensagens (só se o Nutra pedir)<input name="waba" inputMode="numeric" pattern="[0-9]{5,30}" autoComplete="off" className="input mt-1" /></label>
      <p className="text-xs text-forest-500">A chave é testada na hora, vai para o cofre do banco e não aparece mais.</p>
    </ActionForm>
  );
}
