import { goalProgress, listActiveMembers, listAwards, listRevenueTiers, listTierAchievements } from '@nutra/domain';
import { formatBRL, formatDateTime } from '@nutra/shared';
import { appContext, asCurrentUser } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { TeamNav } from '../nav';
import { createTierAction, grantAwardAction, suggestedTiersAction, tierActiveAction } from '../actions';

export const metadata = { title: 'Premiações' };

export default async function Page() {
  const ctx = await appContext();
  const org = ctx.org.organizationId;
  const canManage = ctx.permissions.has('goals.manage');
  const [awards, members, goals, tiers, reached] = await asCurrentUser((tx) => Promise.all([
    listAwards(tx, org), canManage ? listActiveMembers(tx, org) : Promise.resolve([]), canManage ? goalProgress(tx, org) : Promise.resolve([]),
    listRevenueTiers(tx, org), listTierAchievements(tx, org),
  ]));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Equipe" title="Premiações" description={canManage ? 'Reconheça conquistas. Quem recebe é avisado nas notificações.' : 'Suas premiações e as da equipe que você pode ver.'}>
        <TeamNav current="/equipe/premiacoes" perms={ctx.permissions} />
      </PageHeader>
      {canManage && (
        <details className="card group">
          <summary className="flex cursor-pointer list-none items-center justify-between font-bold text-forest-900">Conceder premiação <span className="text-leaf-500 transition group-open:rotate-45">＋</span></summary>
          <ActionForm action={grantAwardAction} submit="Conceder" reset className="mt-4 grid gap-3 sm:grid-cols-6">
            <label className="label sm:col-span-3">Colaborador<select name="userId" required className="input mt-1">{members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>
            <label className="label sm:col-span-3">Título<input name="title" required minLength={2} placeholder="Ex.: Vendedor do mês" className="input mt-1" /></label>
            <label className="label sm:col-span-2">Valor (R$, opcional)<input name="valueCents" inputMode="decimal" className="input mt-1" /></label>
            <label className="label sm:col-span-4">Meta relacionada<select name="goalId" defaultValue="" className="input mt-1"><option value="">Nenhuma</option>{goals.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
            <label className="label sm:col-span-6">Descrição<input name="description" className="input mt-1" /></label>
          </ActionForm>
        </details>
      )}
      <section className="card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-lg font-bold text-forest-900">Faixas de faturamento</h2>
            <p className="mt-1 text-sm text-forest-400">Como as placas dos gateways: ao atingir o valor, o vendedor conquista a faixa e o prêmio na hora (você também é avisado). O progresso aparece no painel do vendedor.</p></div>
          {canManage && <ActionForm action={suggestedTiersAction} submit="Usar faixas sugeridas (10K a 1 milhão)" submitClass="btn-secondary text-xs" inline />}
        </div>
        {tiers.length === 0 ? <p className="mt-4 text-sm text-forest-400">Nenhuma faixa ainda.</p> : (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{tiers.map((t) => (
            <li key={t.id} className={`rounded-2xl border p-4 ${t.active ? 'border-lime-300/60 bg-lime-50/40' : 'border-forest-100 opacity-60'}`}>
              <p className="font-bold text-forest-900">{t.name}</p>
              <p className="text-xl font-extrabold text-leaf-600">{formatBRL(t.threshold)}</p>
              <p className="text-xs text-forest-400">{t.metric === 'orders_received_cents' ? 'valor recebido' : 'vendas confirmadas'} · {t.scope === 'month' ? 'recomeça todo mês' : 'acumulado'} · {t.achieved} conquista{t.achieved === 1 ? '' : 's'}</p>
              {t.reward && <p className="mt-1 text-sm text-forest-600">🎁 {t.reward}</p>}
              {canManage && <ActionForm action={tierActiveAction} submit={t.active ? 'Desativar' : 'Reativar'} submitClass="mt-2 text-xs font-semibold text-forest-500 hover:underline" inline>
                <input type="hidden" name="id" value={t.id} /><input type="hidden" name="active" value={t.active ? '0' : '1'} /></ActionForm>}
            </li>))}
          </ul>
        )}
        {canManage && (
          <details className="group mt-4">
            <summary className="cursor-pointer list-none text-sm font-semibold text-leaf-600">＋ Nova faixa</summary>
            <ActionForm action={createTierAction} submit="Criar faixa" reset className="mt-3 grid gap-3 sm:grid-cols-6">
              <label className="label sm:col-span-2">Nome<input name="name" required minLength={2} placeholder="Ex.: Placa 100K" className="input mt-1" /></label>
              <label className="label sm:col-span-2">Valor (R$)<input name="threshold" required inputMode="decimal" className="input mt-1" /></label>
              <label className="label sm:col-span-2">Conta<select name="metric" className="input mt-1"><option value="orders_received_cents">Valor recebido</option><option value="orders_confirmed_cents">Vendas confirmadas</option></select></label>
              <label className="label sm:col-span-2">Período<select name="scope" className="input mt-1"><option value="all">Acumulado (desde sempre)</option><option value="month">Recomeça todo mês</option></select></label>
              <label className="label sm:col-span-4">Prêmio (opcional)<input name="reward" maxLength={300} placeholder="Ex.: placa física + R$ 500 de bônus" className="input mt-1" /></label>
            </ActionForm>
          </details>
        )}
        {reached.length > 0 && (
          <div className="mt-5 border-t border-forest-100 pt-4">
            <p className="mb-2 text-sm font-semibold text-forest-900">Conquistas recentes</p>
            <ul className="space-y-1 text-sm">{reached.slice(0, 12).map((a) => (
              <li key={a.id} className="flex flex-wrap justify-between gap-2"><span><strong className="text-forest-900">{a.userName}</strong> conquistou <strong>{a.tierName}</strong>{a.reward ? ` · prêmio: ${a.reward}` : ''}</span>
                <span className="text-xs text-forest-400">{formatDateTime(a.reachedAt)}</span></li>))}
            </ul>
          </div>
        )}
      </section>
      {awards.length === 0 ? <EmptyState title="Nenhuma premiação ainda" /> : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{awards.map((a) => (
          <li key={a.id} className="card relative overflow-hidden">
            <span className="absolute -right-6 -top-6 h-24 w-24 rounded-full bg-gradient-to-br from-lime-200 to-lime-400 opacity-40 blur-xl" />
            <p className="text-3xl">🏆</p>
            <p className="mt-2 font-bold text-forest-900">{a.title}</p>
            <p className="text-sm text-forest-600">{a.userName}</p>
            {a.description && <p className="mt-1 text-sm text-forest-400">{a.description}</p>}
            {a.valueCents !== null && <p className="mt-2 text-lg font-extrabold text-leaf-600">{formatBRL(a.valueCents)}</p>}
            <p className="mt-2 text-xs text-forest-400">{formatDateTime(a.grantedAt)}{a.goalName ? ` · meta ${a.goalName}` : ''}{a.grantedByName ? ` · por ${a.grantedByName}` : ''}</p>
          </li>))}
        </ul>
      )}
    </div>
  );
}
