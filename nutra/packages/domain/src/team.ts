import type { Tx } from '@nutra/database';
import {
  awardInput, commissionPlanInput, commissionVersionInput, goalInput, periodInput, taskInput, taskStatusInput, teamTargetsInput, uuid,
} from '@nutra/validation';
import { requirePermission } from './access';
import { DomainError, guard } from './errors';

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const orgTz = async (tx: Tx, org: string) => (await tx.query<{ tz: string }>('select timezone as tz from public.organizations where id = $1', [org])).rows[0]?.tz ?? 'America/Belem';

// =====================================================================
// Tarefas
// =====================================================================
export interface TaskRow { id: string; title: string; description: string | null; priority: 'low' | 'normal' | 'high'; status: 'open' | 'done' | 'canceled'; dueAt: Date | null; assigneeUserId: string | null; assigneeName: string | null; createdBy: string | null; customerId: string | null; customerName: string | null; orderId: string | null; orderNumber: number | null; completedAt: Date | null; createdAt: Date }

export async function listTasks(tx: Tx, org: string, filter: { scope?: 'mine' | 'all'; status?: 'open' | 'done' | 'canceled' } = {}): Promise<TaskRow[]> {
  await requirePermission(tx, org, 'tasks.read');
  const { rows } = await tx.query(`
    select t.*, coalesce(p.full_name, p.email) as assignee_name, c.name as customer_name, o.number as order_number
      from public.tasks t left join public.profiles p on p.id = t.assignee_user_id
      left join public.customers c on c.id = t.customer_id left join public.orders o on o.id = t.order_id
     where t.organization_id = $1 and ($2::text is null or t.status = $2) and ($3 = false or t.assignee_user_id = auth.uid())
     order by (t.status = 'open') desc, t.due_at nulls last, t.created_at desc limit 300`, [org, filter.status ?? null, filter.scope === 'mine']);
  return rows.map((r) => ({ id: r.id, title: r.title, description: r.description, priority: r.priority, status: r.status, dueAt: r.due_at, assigneeUserId: r.assignee_user_id, assigneeName: r.assignee_name,
    createdBy: r.created_by, customerId: r.customer_id, customerName: r.customer_name, orderId: r.order_id, orderNumber: r.order_number === null ? null : n(r.order_number), completedAt: r.completed_at, createdAt: r.created_at }));
}

/** Tarefas abertas da própria pessoa: quantas, quantas atrasadas e a próxima (para a Nina avisar). */
export async function myOpenTasks(tx: Tx, org: string): Promise<{ count: number; overdue: number; next: string | null }> {
  await requirePermission(tx, org, 'tasks.read');
  const { rows } = await tx.query(`
    select count(*)::int as c, count(*) filter (where due_at < now())::int as late,
           (array_agg(title order by due_at nulls last, created_at))[1] as next
      from public.tasks where organization_id = $1 and status = 'open' and assignee_user_id = auth.uid()`, [org]);
  return { count: rows[0]?.c ?? 0, overdue: rows[0]?.late ?? 0, next: rows[0]?.next ?? null };
}

export async function createTask(tx: Tx, org: string, raw: unknown): Promise<string> {
  const t = taskInput.parse(raw);
  await requirePermission(tx, org, 'tasks.manage');
  const tz = await orgTz(tx, org);
  const { rows } = await guard(tx.query<{ id: string }>(`insert into public.tasks (organization_id, title, description, priority, due_at, assignee_user_id, customer_id, order_id, deal_id)
    values ($1,$2,$3,$4, case when $5::text is null then null when length($5) = 10 then ($5 || 'T23:59')::timestamp at time zone $10 else $5::timestamp at time zone $10 end,
            coalesce($6, auth.uid()), $7, $8, $9) returning id`,
    [org, t.title, t.description ?? null, t.priority, t.dueAt ?? null, t.assigneeId ?? null, t.customerId ?? null, t.orderId ?? null, t.dealId ?? null, tz]));
  return rows[0]!.id;
}

export async function setTaskStatus(tx: Tx, org: string, raw: unknown): Promise<void> {
  const s = taskStatusInput.parse(raw);
  await requirePermission(tx, org, 'tasks.read');
  const r = await guard(tx.query('update public.tasks set status = $3 where organization_id = $1 and id = $2', [org, s.taskId, s.status]));
  if (!r.rowCount) throw new DomainError('forbidden', 'Tarefa não encontrada ou sem permissão.');
}

// =====================================================================
// Notificações
// =====================================================================
export async function listNotifications(tx: Tx, org: string, limit = 100) {
  await requirePermission(tx, org, 'notifications.read');
  const { rows } = await tx.query('select id, kind, title, body, link, read_at, created_at from public.notifications where organization_id = $1 and user_id = auth.uid() order by created_at desc limit $2', [org, limit]);
  return rows.map((r) => ({ id: r.id as string, kind: r.kind as string, title: r.title as string, body: r.body as string | null, link: r.link as string | null, readAt: r.read_at as Date | null, createdAt: r.created_at as Date }));
}

export async function unreadCount(tx: Tx, org: string): Promise<number> {
  const { rows } = await tx.query('select count(*) as c from public.notifications where organization_id = $1 and user_id = auth.uid() and read_at is null', [org]);
  return n(rows[0]?.c);
}

export async function markNotificationsRead(tx: Tx, org: string, id?: string): Promise<void> {
  if (id) uuid.parse(id);
  await guard(tx.query('update public.notifications set read_at = now() where organization_id = $1 and user_id = auth.uid() and read_at is null and ($2::uuid is null or id = $2)', [org, id ?? null]));
}

// =====================================================================
// Metas e premiações
// =====================================================================
export type GoalRecurrence = 'none' | 'daily' | 'weekly' | 'monthly';
export const TEAM_GOAL_NAME: Record<Exclude<GoalRecurrence, 'none'>, string> = { daily: 'Meta do dia', weekly: 'Meta da semana', monthly: 'Meta do mês' };

/**
 * Metas da equipe do dia, da semana e do mês. Cada ritmo tem uma meta em vigor (sem colaborador): salvar com valor
 * atualiza a que vale hoje ou cria uma nova a partir de hoje; salvar vazio encerra a meta ontem (o histórico fica).
 */
export async function saveTeamTargets(tx: Tx, org: string, raw: unknown): Promise<void> {
  const rows = teamTargetsInput.parse(raw);
  await requirePermission(tx, org, 'goals.manage');
  const today = `(now() at time zone (select timezone from public.organizations where id = $1))::date`;
  for (const r of rows) {
    const { rows: cur } = await guard(tx.query<{ id: string; started_today: boolean }>(
      `select id, period_start = ${today} as started_today from public.goals
        where organization_id = $1 and user_id is null and recurrence = $2 and ${today} between period_start and period_end
        order by created_at desc`, [org, r.recurrence]));
    if (r.target === null) {
      for (const c of cur) {
        await guard(c.started_today ? tx.query('delete from public.goals where organization_id = $1 and id = $2', [org, c.id])
          : tx.query(`update public.goals set period_end = ${today} - 1 where organization_id = $1 and id = $2`, [org, c.id]));
      }
    } else if (cur[0]) {
      await guard(tx.query('update public.goals set metric = $3, target = $4, name = $5 where organization_id = $1 and id = $2',
        [org, cur[0].id, r.metric, r.target, TEAM_GOAL_NAME[r.recurrence]]));
      // outras metas do mesmo ritmo em vigor hoje ficariam repetidas na TV: encerram ontem
      for (const c of cur.slice(1)) {
        await guard(c.started_today ? tx.query('delete from public.goals where organization_id = $1 and id = $2', [org, c.id])
          : tx.query(`update public.goals set period_end = ${today} - 1 where organization_id = $1 and id = $2`, [org, c.id]));
      }
    } else {
      await guard(tx.query(`insert into public.goals (organization_id, name, metric, user_id, period_start, period_end, target, recurrence)
        values ($1, $2, $3, null, ${today}, '2099-12-31', $4, $5)`, [org, TEAM_GOAL_NAME[r.recurrence], r.metric, r.target, r.recurrence]));
    }
  }
}

export async function goalProgress(tx: Tx, org: string) {
  const { rows } = await guard(tx.query('select * from public.goal_progress($1)', [org]));
  return rows.map((r) => ({ id: r.goal_id as string, name: r.name as string, metric: r.metric as string, userId: r.user_id as string | null, userName: r.user_name as string | null,
    periodStart: r.period_start as Date, periodEnd: r.period_end as Date, target: n(r.target), actual: n(r.actual), recurrence: (r.recurrence ?? 'none') as GoalRecurrence }));
}

export async function createGoal(tx: Tx, org: string, raw: unknown): Promise<string> {
  const g = goalInput.parse(raw);
  await requirePermission(tx, org, 'goals.manage');
  const { rows } = await guard(tx.query<{ id: string }>('insert into public.goals (organization_id, name, metric, user_id, period_start, period_end, target, recurrence) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id',
    [org, g.name, g.metric, g.userId ?? null, g.periodStart, g.periodEnd, g.target, g.recurrence]));
  return rows[0]!.id;
}

export async function deleteGoal(tx: Tx, org: string, id: string): Promise<void> {
  uuid.parse(id);
  await requirePermission(tx, org, 'goals.manage');
  const r = await guard(tx.query('delete from public.goals where organization_id = $1 and id = $2', [org, id]));
  if (!r.rowCount) throw new DomainError('not_found', 'Meta não encontrada.');
}

export async function listAwards(tx: Tx, org: string) {
  const { rows } = await tx.query(`select a.id, a.title, a.description, a.value_cents, a.granted_at, a.user_id, coalesce(p.full_name, p.email) as user_name,
      coalesce(g.full_name, g.email) as granted_by_name, go.name as goal_name
    from public.awards a join public.profiles p on p.id = a.user_id left join public.profiles g on g.id = a.granted_by left join public.goals go on go.id = a.goal_id
   where a.organization_id = $1 order by a.granted_at desc limit 200`, [org]);
  return rows.map((r) => ({ id: r.id as string, title: r.title as string, description: r.description as string | null, valueCents: r.value_cents === null ? null : n(r.value_cents),
    grantedAt: r.granted_at as Date, userId: r.user_id as string, userName: r.user_name as string, grantedByName: r.granted_by_name as string | null, goalName: r.goal_name as string | null }));
}

export async function grantAward(tx: Tx, org: string, raw: unknown): Promise<string> {
  const a = awardInput.parse(raw);
  await requirePermission(tx, org, 'goals.manage');
  const { rows } = await guard(tx.query<{ id: string }>('insert into public.awards (organization_id, goal_id, user_id, title, description, value_cents) values ($1,$2,$3,$4,$5,$6) returning id',
    [org, a.goalId ?? null, a.userId, a.title, a.description ?? null, a.valueCents ?? null]));
  return rows[0]!.id;
}

// =====================================================================
// Comissões
// =====================================================================
export async function listCommissionPlans(tx: Tx, org: string) {
  await requirePermission(tx, org, 'commissions.read');
  const { rows } = await tx.query(`select pl.id, pl.name, pl.user_id, pl.active, coalesce(p.full_name, p.email) as user_name,
      coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'rateBp', v.rate_bp, 'effectiveFrom', v.effective_from, 'createdAt', v.created_at) order by v.effective_from desc)
        from public.commission_plan_versions v where v.plan_id = pl.id), '[]') as versions
    from public.commission_plans pl left join public.profiles p on p.id = pl.user_id
   where pl.organization_id = $1 order by pl.active desc, (pl.user_id is not null), pl.name`, [org]);
  return rows.map((r) => ({ id: r.id as string, name: r.name as string, userId: r.user_id as string | null, userName: r.user_name as string | null, active: r.active as boolean,
    versions: r.versions as { id: string; rateBp: number; effectiveFrom: string; createdAt: string }[] }));
}

export async function createCommissionPlan(tx: Tx, org: string, raw: unknown): Promise<string> {
  const p = commissionPlanInput.parse(raw);
  await requirePermission(tx, org, 'commissions.manage');
  const { rows } = await guard(tx.query<{ id: string }>('insert into public.commission_plans (organization_id, name, user_id) values ($1,$2,$3) returning id', [org, p.name, p.userId ?? null]));
  return rows[0]!.id;
}

export async function setCommissionPlanActive(tx: Tx, org: string, planId: string, active: boolean): Promise<void> {
  uuid.parse(planId);
  await requirePermission(tx, org, 'commissions.manage');
  const r = await guard(tx.query('update public.commission_plans set active = $3 where organization_id = $1 and id = $2', [org, planId, active]));
  if (!r.rowCount) throw new DomainError('not_found', 'Plano não encontrado.');
}

export async function addCommissionVersion(tx: Tx, org: string, raw: unknown): Promise<string> {
  const v = commissionVersionInput.parse(raw);
  await requirePermission(tx, org, 'commissions.manage');
  const { rows } = await guard(tx.query<{ id: string }>('insert into public.commission_plan_versions (organization_id, plan_id, rate_bp, effective_from) values ($1,$2,$3,$4) returning id',
    [org, v.planId, v.ratePercent, v.effectiveFrom]));
  return rows[0]!.id;
}

export async function commissionReport(tx: Tx, org: string, raw: unknown) {
  const p = periodInput.parse(raw);
  const { rows } = await guard(tx.query('select * from public.commission_report($1,$2,$3)', [org, p.from, p.to]));
  return rows.map((r) => ({ userId: r.user_id as string, userName: r.user_name as string, ordersCount: n(r.orders_count), baseCents: n(r.base_cents), commissionCents: n(r.commission_cents) }));
}

// =====================================================================
// Equipe e desempenho
// =====================================================================
export async function teamPerformance(tx: Tx, org: string, raw: unknown) {
  const p = periodInput.parse(raw);
  const { rows } = await guard(tx.query('select * from public.team_performance($1,$2,$3)', [org, p.from, p.to]));
  return rows.map((r) => ({ userId: r.user_id as string, userName: r.user_name as string, role: r.role_key as string, ordersConfirmed: n(r.orders_confirmed), confirmedCents: n(r.confirmed_cents),
    ordersDelivered: n(r.orders_delivered), receivedCents: n(r.received_cents), dealsWon: n(r.deals_won), tasksDone: n(r.tasks_done), tasksOpen: n(r.tasks_open) }));
}
