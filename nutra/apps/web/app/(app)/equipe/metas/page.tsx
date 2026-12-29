import { goalProgress, listActiveMembers, sellerTargetsOverview } from '@nutra/domain';
import { GOAL_METRICS, businessDate, formatBRL, type GoalMetric } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { brDate, isoDay } from '@/lib/period';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Progress } from '@/components/ui/bars';
import { TeamNav } from '../nav';
import { createGoalAction, deleteGoalAction, saveSellerTargetsAction, saveTeamTargetsAction } from '../actions';

export const metadata = { title: 'Metas' };

export default async function Page() {
  const ctx = await requirePermission('goals.manage');
  const org = ctx.org.organizationId;
  const [goals, members, targets] = await asCurrentUser((tx) => Promise.all([goalProgress(tx, org), listActiveMembers(tx, org), sellerTargetsOverview(tx, org)]));
  const withTargets = new Set(targets.map((t) => t.userId));
  const sellers = members.filter((m) => m.role === 'seller' || withTargets.has(m.userId));
  const today = businessDate();
  const fmt = (metric: string, v: number) => (GOAL_METRICS[metric as GoalMetric]?.money ? formatBRL(v) : v.toLocaleString('pt-BR'));
  // metas da equipe que se repetem e valem hoje: a mais recente de cada ritmo
  const team = Object.fromEntries((['daily', 'weekly', 'monthly'] as const).map((r) => [r,
    goals.find((g) => !g.userId && g.recurrence === r && isoDay(g.periodStart) <= today && isoDay(g.periodEnd) >= today) ?? null]));
  const teamIds = new Set(Object.values(team).filter(Boolean).map((g) => g!.id));
  const campaigns = goals.filter((g) => !teamIds.has(g.id));
  const RHYTHM = { daily: { label: 'Meta do dia', when: 'hoje', def: 'orders_confirmed_count' }, weekly: { label: 'Meta da semana', when: 'de segunda até hoje', def: 'orders_confirmed_count' },
    monthly: { label: 'Meta do mês', when: 'do dia 1º até hoje', def: 'orders_confirmed_cents' } } as const;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Equipe" title="Metas" description="O progresso é medido ao vivo pelo banco a partir dos pedidos. Meta sem colaborador vale para a equipe toda.">
        <TeamNav current="/equipe/metas" perms={ctx.permissions} />
      </PageHeader>
      <section className="card">
        <h2 className="text-lg font-bold text-forest-900">Metas da equipe</h2>
        <p className="mb-4 mt-1 text-sm text-forest-400">Valem para a equipe toda, se renovam sozinhas e aparecem no modo TV (a do dia em destaque). Campo vazio = sem meta.</p>
        <ActionForm action={saveTeamTargetsAction} submit="Salvar metas da equipe" className="space-y-3">
          <div className="grid gap-3 lg:grid-cols-3">{(['daily', 'weekly', 'monthly'] as const).map((r) => {
            const g = team[r];
            const metric = (g?.metric ?? RHYTHM[r].def) as GoalMetric;
            const pct = g ? Math.round((g.actual / Math.max(1, g.target)) * 100) : 0;
            return (
              <fieldset key={r} className="space-y-2 rounded-2xl border border-forest-100 p-4">
                <legend className="px-1 text-sm font-bold text-forest-900">{RHYTHM[r].label}</legend>
                <label className="label">Indicador<select name={`${r}Metric`} defaultValue={metric} className="input mt-1">
                  {Object.entries(GOAL_METRICS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
                <label className="label">Alvo (número ou R$)
                  <input name={r} inputMode="decimal" placeholder="—" defaultValue={g ? (GOAL_METRICS[metric].money ? formatBRL(g.target) : String(g.target)) : ''} className="input mt-1" /></label>
                {g ? (<div>
                  <Progress value={g.actual} max={g.target} />
                  <p className="mt-1 text-[11px] text-forest-400">{RHYTHM[r].when}: <b className="text-forest-700">{fmt(g.metric, g.actual)}</b> de {fmt(g.metric, g.target)} ({pct}%)</p>
                </div>) : <p className="text-[11px] text-forest-400">Sem meta {r === 'daily' ? 'do dia' : r === 'weekly' ? 'da semana' : 'do mês'}.</p>}
              </fieldset>);
          })}</div>
        </ActionForm>
      </section>
      <section className="card">
        <h2 className="text-lg font-bold text-forest-900">Metas de cada vendedor</h2>
        <p className="mb-4 mt-1 text-sm text-forest-400">Diária, semanal (segunda a domingo) e mensal. Valem todo dia, semana e mês e aparecem no painel do vendedor. Campo vazio = sem meta.</p>
        {sellers.length === 0 ? <p className="text-sm text-forest-400">Nenhum vendedor ativo. Convide em Permissões com o cargo Vendedor.</p> : (
          <ul className="space-y-3">{sellers.map((m) => {
            const mine = targets.filter((t) => t.userId === m.userId);
            const metric = (mine[0]?.metric ?? 'orders_confirmed_cents') as GoalMetric;
            const val = (p: string) => { const t = mine.find((x) => x.period === p); return t ? (GOAL_METRICS[metric].money ? formatBRL(t.target) : String(t.target)) : ''; };
            return (
              <li key={m.userId} className="rounded-2xl border border-forest-100 p-4">
                <ActionForm action={saveSellerTargetsAction} submit="Salvar metas" className="grid items-end gap-3 sm:grid-cols-12">
                  <input type="hidden" name="userId" value={m.userId} />
                  <p className="font-semibold text-forest-900 sm:col-span-12">{m.name}</p>
                  <label className="label sm:col-span-3">Indicador<select name="metric" defaultValue={metric} className="input mt-1">{Object.entries(GOAL_METRICS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
                  {(['day', 'week', 'month'] as const).map((p) => {
                    const t = mine.find((x) => x.period === p);
                    return (
                      <label key={p} className="label sm:col-span-3">{p === 'day' ? 'Meta diária' : p === 'week' ? 'Meta semanal' : 'Meta mensal'}
                        <input name={p} defaultValue={val(p)} inputMode="decimal" placeholder="—" className="input mt-1" />
                        {t && <span className="mt-1 block text-[11px] font-normal text-forest-400">agora: {fmt(t.metric, t.actual)} ({Math.round((t.actual / Math.max(1, t.target)) * 100)}%)</span>}
                      </label>);
                  })}
                </ActionForm>
              </li>);
          })}</ul>
        )}
      </section>
      <details className="card group">
        <summary className="flex cursor-pointer list-none items-center justify-between font-bold text-forest-900">Nova meta de período (campanha) <span className="text-leaf-500 transition group-open:rotate-45">＋</span></summary>
        <ActionForm action={createGoalAction} submit="Criar meta" reset className="mt-4 grid gap-3 sm:grid-cols-6">
          <label className="label sm:col-span-3">Nome<input name="name" required minLength={2} className="input mt-1" /></label>
          <label className="label sm:col-span-3">Indicador<select name="metric" className="input mt-1">{Object.entries(GOAL_METRICS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
          <label className="label sm:col-span-2">Alvo (número ou R$)<input name="target" required inputMode="decimal" className="input mt-1" /></label>
          <label className="label sm:col-span-2">Colaborador<select name="userId" defaultValue="" className="input mt-1"><option value="">Equipe toda</option>{members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>
          <label className="label sm:col-span-2">Contagem<select name="recurrence" defaultValue="none" className="input mt-1"><option value="none">Soma do período</option><option value="daily">Todo dia (alvo diário)</option></select></label>
          <label className="label sm:col-span-1">Início<input type="date" name="periodStart" required defaultValue={`${today.slice(0, 8)}01`} className="input mt-1" /></label>
          <label className="label sm:col-span-1">Fim<input type="date" name="periodEnd" required className="input mt-1" /></label>
        </ActionForm>
      </details>
      {campaigns.length === 0 ? <EmptyState title="Nenhuma meta de período" text="Campanhas com início e fim (ex.: Black Friday) aparecem aqui." /> : (
        <ul className="grid gap-4 md:grid-cols-2">{campaigns.map((g) => {
          const pct = Math.round((g.actual / Math.max(1, g.target)) * 100);
          const end = isoDay(g.periodEnd);
          return (
            <li key={g.id} className="card">
              <div className="flex items-start justify-between gap-3">
                <div><p className="font-semibold text-forest-900">{g.name}</p>
                  <p className="text-xs text-forest-400">{GOAL_METRICS[g.metric as GoalMetric]?.label} · {g.userName ?? 'Equipe toda'} · {g.recurrence === 'daily' ? 'todo dia · ' : g.recurrence === 'weekly' ? 'toda semana · ' : g.recurrence === 'monthly' ? 'todo mês · ' : ''}{brDate(g.periodStart)} a {brDate(g.periodEnd)}{end < today ? ' · encerrada' : ''}</p></div>
                <span className={`text-2xl font-extrabold ${pct >= 100 ? 'text-leaf-600' : 'text-forest-900'}`}>{pct}%</span>
              </div>
              <div className="mt-3"><Progress value={g.actual} max={g.target} /></div>
              <div className="mt-2 flex items-center justify-between text-xs text-forest-400">
                <span>{fmt(g.metric, g.actual)} de {fmt(g.metric, g.target)}{g.recurrence === 'daily' ? ' hoje' : ''}</span>
                <ActionForm action={deleteGoalAction} submit="Remover" submitClass="max-lg:-my-2 max-lg:py-3 font-semibold text-red-600 hover:underline" inline confirm={`Remover a meta ${g.name}?`}><input type="hidden" name="id" value={g.id} /></ActionForm>
              </div>
            </li>);
        })}</ul>
      )}
    </div>
  );
}
