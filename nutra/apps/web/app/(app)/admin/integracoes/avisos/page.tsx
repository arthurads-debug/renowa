import Link from 'next/link';
import { waAlertScreen, waAlertStatus, waAlertTexts, type WaAlertPerson, type WaAlertRule, type WaAlertStatus } from '@nutra/domain';
import { formatDateTime, formatWa, minutesLabel, WA_CUSTOM_FIELDS, waAlertItems, waSamples, waShow, type WaAlertItem } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { ActionForm } from '@/components/ui/action-form';
import { Icon } from '@/components/ui/icons';
import { PageHeader } from '@/components/ui/page-header';
import { Tone } from '@/components/ui/status-badge';
import { connectAlertsAction, disconnectAlertsAction, discardTextAction, removeNoticeAction, removeRuleAction, saveRuleAction, submitTemplatesAction, testRuleAction } from './actions';
import { Bubble, rich } from './bubble';
import { TextEditor } from './text-editor';

export const metadata = { title: 'Avisos no WhatsApp' };
export const dynamic = 'force-dynamic';

const TEXT: Record<string, [string, 'ok' | 'warn' | 'bad' | 'muted']> = { APPROVED: ['Texto aprovado', 'ok'], PENDING: ['Meta analisando', 'warn'], IN_APPEAL: ['Meta analisando', 'warn'], REJECTED: ['Texto recusado', 'bad'], PAUSED: ['Pausado pela Meta', 'bad'], DISABLED: ['Desativado pela Meta', 'bad'] };
const LOG: Record<string, [string, 'ok' | 'warn' | 'bad' | 'muted']> = { queued: ['Na fila', 'muted'], sending: ['Enviando', 'muted'], sent: ['Enviado', 'ok'], delivered: ['Entregue', 'ok'], read: ['Lido', 'ok'], failed: ['Não saiu', 'bad'] };
const HOURS = Array.from({ length: 17 }, (_, i) => i + 6); const MINUTES = [30, 60, 120, 180];

function Steps({ st, approved, total, rules }: { st: WaAlertStatus | null; approved: number; total: number; rules: number }) {
  const live = st?.phoneStatus === 'CONNECTED';
  const rows: [string, boolean, string][] = [
    ['Chave da Meta', !!st, st ? `${st.name ?? 'Conectado'}${st.display ? ` · ${st.display}` : ''}` : 'cole abaixo'],
    ['Número liberado', live, !st ? 'depois da chave' : live ? 'pronto para enviar' : 'a Meta ainda está analisando o nome'],
    ['Textos aprovados', approved === total, `${approved} de ${total}`],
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

function Recipient({ r, d, ready }: { r: WaAlertRule; d: WaAlertItem; ready: boolean }) {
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

function AlertCard({ d, st, rules, people }: { d: WaAlertItem; st: WaAlertStatus | null; rules: WaAlertRule[]; people: WaAlertPerson[] }) {
  const chip = (state: string | null) => (state ? TEXT[state] ?? [state, 'muted' as const] : ['Texto não enviado à Meta', 'muted' as const]) as [string, 'ok' | 'warn' | 'bad' | 'muted'];
  const shown = d.live ?? d.latest; const [label, tone] = chip(shown.status); const next = d.live && d.latest.version !== d.live.version ? d.latest : null; const samples = waSamples(d.fields);
  const free = people.filter((p) => !rules.some((r) => r.userId === p.userId));
  return (
    <section className="card lg:!p-6" aria-labelledby={`a-${d.kind}`}>
     <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h2 id={`a-${d.kind}`} className="fn-h">{d.title}</h2><Tone tone={tone}>{label}</Tone></div>
        <p className="mt-1 text-sm text-forest-500">{d.about}</p>
        {rules.length > 0 ? <ul className="mt-2 divide-y divide-forest-100">{rules.map((r) => <Recipient key={r.id} r={r} d={d} ready={!!d.live && st?.phoneStatus === 'CONNECTED'} />)}</ul> : <p className="mt-3 text-sm text-forest-500">Ninguém recebe ainda.</p>}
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
      <Bubble text={waShow(shown.body, samples)} />
     </div>
      {next && (
        <div className="mt-4 rounded-2xl bg-forest-50/60 p-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><b className="text-sm text-forest-900">Texto novo</b><Tone tone={chip(next.status)[1]}>{chip(next.status)[0]}</Tone>
            <span className="ml-auto"><ActionForm action={discardTextAction} submit="Descartar" submitClass="text-xs font-semibold text-red-600 hover:underline" inline confirm="Descartar o texto novo e ficar com o atual?"><input type="hidden" name="kind" value={d.kind} /><input type="hidden" name="version" value={next.version} /></ActionForm></span></div>
          <p className="mt-1 text-[13px] text-forest-500">{next.status === 'REJECTED' ? 'A Meta recusou este texto. O atual continua saindo; ajuste e envie de novo.' : 'O texto atual continua saindo até a Meta aprovar este.'}</p>
          <p className="mt-2 whitespace-pre-wrap text-sm text-forest-700">{rich(waShow(next.body, samples))}</p>
        </div>)}
      <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
        <details className="min-w-0 flex-1 [&[open]]:basis-full"><summary className="cursor-pointer !py-2 text-sm font-semibold text-leaf-700">Editar texto</summary>
          <div className="mt-3"><TextEditor key={d.latest.version} kind={d.kind} title={d.custom ? d.title : undefined} body={d.latest.body} fields={d.fields} /></div>
        </details>
        {d.custom && <ActionForm action={removeNoticeAction} submit="Excluir aviso" submitClass="!py-2 text-sm font-semibold text-red-600 hover:underline" inline confirm={`Excluir o aviso "${d.title}"? Ele para de sair para todos.`}><input type="hidden" name="kind" value={d.kind} /></ActionForm>}
      </div>
    </section>
  );
}

export default async function Page() {
  const ctx = await requirePermission('integrations.manage'); const org = ctx.org.organizationId;
  const [st, data, texts] = await asCurrentUser(async (tx) => [await waAlertStatus(tx, org), await waAlertScreen(tx, org), await waAlertTexts(tx, org)] as const);
  const items = waAlertItems(texts, st?.templates ?? {});
  const approved = items.filter((a) => a.live).length; const missing = items.filter((a) => !a.latest.status).length; const pending = items.some((a) => a.latest.status !== 'APPROVED');
  const noPhone = data.people.filter((p) => !p.phone);
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Integrações" title="Avisos no WhatsApp" description="O Nutra manda relatórios e avisos no WhatsApp de quem você escolher. Cada pessoa recebe só o que pode ver no sistema.">
        <Link href="/admin/integracoes" className="btn-secondary max-lg:hidden">← Integrações</Link>
      </PageHeader>
      <Steps st={st} approved={approved} total={items.length} rules={data.rules.length} />
      {st?.lastError && <p role="alert" className="card border-red-100 bg-red-50 text-sm text-red-700">{st.lastError}</p>}
      {st && (
        <section className="card flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 text-sm text-forest-600">{missing ? 'Fora de uma conversa aberta, o WhatsApp só aceita textos aprovados pela Meta. Confira os textos abaixo e mande para análise.' : !pending ? 'Todos os textos estão aprovados.' : 'A Meta está analisando os textos. O Nutra confere sozinho a cada 30 minutos.'}{st.checkedAt && <span className="block text-xs text-forest-500">Última conferência: {formatDateTime(st.checkedAt)}</span>}</p>
          <ActionForm action={submitTemplatesAction} submit={missing ? 'Enviar textos para a Meta' : 'Conferir agora'} submitClass={missing ? 'btn' : 'btn-secondary'} confirm={missing ? 'Enviar os textos para a análise da Meta?' : undefined} />
        </section>)}
      {!st && <KeyCard />}
      {noPhone.length > 0 && <p className="rounded-2xl bg-forest-50 px-4 py-3 text-sm text-forest-700"><b>Falta o WhatsApp de {noPhone.map((p) => p.name.split(' ')[0]).join(', ')}.</b> Cada pessoa coloca o seu em Ver perfil, no canto do menu. Sem ele, não dá para escolher a pessoa.</p>}
      {items.map((d) => <AlertCard key={d.kind} d={d} st={st} people={data.people} rules={data.rules.filter((r) => r.kind === d.kind)} />)}
      <details className="card lg:!p-6"><summary className="cursor-pointer"><span className="fn-h">Criar novo aviso</span><span className="mt-1 block text-sm text-forest-500">Escreva a mensagem, escolha os dados que entram e depois quem recebe e a que horas.</span></summary>
        <div className="mt-5"><TextEditor key={items.length} title="" body="" fields={WA_CUSTOM_FIELDS} /></div>
      </details>
      <section className="card">
        <h2 className="fn-h">Últimos envios</h2>
        {data.log.length === 0 ? <p className="mt-2 text-sm text-forest-500">Nenhum aviso enviado ainda.</p> : (
          <ul className="mt-2 divide-y divide-forest-100">{data.log.map((l) => { const [t, tone] = LOG[l.status] ?? [l.status, 'muted' as const]; return (
            <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm"><span className="min-w-0 flex-1"><b className="text-forest-900">{items.find((i) => i.kind === l.kind)?.title ?? 'Aviso excluído'}</b><span className="text-forest-500"> para {l.name.split(' ')[0]} · {formatDateTime(l.at)}</span>{l.error && <span className="block text-xs text-red-600">{l.error}</span>}</span><Tone tone={tone}>{t}</Tone></li>); })}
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
