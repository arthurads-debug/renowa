import type { Tx } from '@nutra/database';
import { businessDate, formatBRL, GOAL_METRICS, IMPORTANT_NOTIFICATION_KINDS, type GoalMetric } from '@nutra/shared';
import { myPermissions } from './access';
import { goalProgress } from './team';
import { stockOverview } from './inventory';

/**
 * Nina: avisos calculados por regras no banco (sem IA, sem custo). Cada aviso tem uma chave que muda quando o número cresce;
 * a Nina só aparece sozinha quando há aviso novo e no máximo a cada 30 minutos (assistant_insight_seen).
 * Cada regra só roda se o cargo da pessoa vê aquela área (e o RLS limita os dados ao que ela vê).
 */
export type NinaInsightLevel = 'alert' | 'warn' | 'good' | 'info';
export interface NinaInsight { key: string; kind: string; n: number; level: NinaInsightLevel; title: string; body: string; href: string }

export const NINA_POPUP_COOLDOWN_MIN = 30;
const LEVEL_ORDER: Record<NinaInsightLevel, number> = { alert: 0, warn: 1, good: 2, info: 3 };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const num = (v: unknown) => Number(v ?? 0);

function insight(kind: string, n: number, level: NinaInsightLevel, title: string, body: string, href: string): NinaInsight {
  return { key: `${kind}:${n}`, kind, n, level, title, body, href };
}

export async function ninaInsights(tx: Tx, org: string, now = new Date()): Promise<NinaInsight[]> {
  const perms = await myPermissions(tx, org);
  const out: NinaInsight[] = [];

  if (perms.has('finance.read') || perms.has('orders.read')) {
    const r = (await tx.query(`
      with o as (select logistics_status, financial_status, delivered_at, total_cents - received_cents as bal
                   from public.orders where organization_id = $1 and commercial_status = 'confirmed')
      select count(*) filter (where late) as late_n, coalesce(sum(bal) filter (where late), 0) as late_c,
             count(*) filter (where logistics_status = 'returning' and open) as ret_n, coalesce(sum(bal) filter (where logistics_status = 'returning' and open), 0) as ret_c,
             count(*) filter (where logistics_status = 'awaiting_pickup') as pick_n,
             count(*) filter (where logistics_status = 'incident') as inc_n
        from (select *, financial_status in ('to_receive', 'partially_received') as open,
                     financial_status in ('to_receive', 'partially_received') and logistics_status = 'delivered' and delivered_at < now() - interval '7 days' as late from o) x`, [org])).rows[0]!;
    const finance = perms.has('finance.read');
    if (num(r.late_n) > 0 && finance) out.push(insight('late_payment', num(r.late_n), 'alert',
      `${plural(num(r.late_n), 'pedido entregue', 'pedidos entregues')} há mais de 7 dias sem pagamento`,
      `${formatBRL(num(r.late_c))} esperando. Vale cobrar hoje ou confirmar se pagaram no Pix.`, '/financeiro/receber?bucket=overdue'));
    if (num(r.inc_n) > 0) out.push(insight('incident', num(r.inc_n), 'alert',
      `${plural(num(r.inc_n), 'pedido', 'pedidos')} com ocorrência na entrega`, 'A transportadora não conseguiu entregar. Fale com o cliente antes que volte.', '/pedidos?logistics=incident'));
    if (num(r.pick_n) > 0) out.push(insight('pickup', num(r.pick_n), 'warn',
      `${plural(num(r.pick_n), 'pedido aguardando', 'pedidos aguardando')} retirada na agência`, 'Avise o cliente para retirar, senão volta ao remetente.', '/pedidos?logistics=awaiting_pickup'));
    if (num(r.ret_n) > 0 && finance) out.push(insight('returning', num(r.ret_n), 'warn',
      `${plural(num(r.ret_n), 'pedido voltando', 'pedidos voltando')} ao remetente`,
      `${formatBRL(num(r.ret_c))} que provavelmente não entra. Registre a devolução quando a mercadoria chegar.`, '/financeiro/receber?bucket=returning'));
  }

  if (perms.has('finance.read')) {
    const r = (await tx.query(`select count(*) as n, coalesce(sum(amount_cents), 0) as c from public.payables
       where organization_id = $1 and status = 'open' and due_date < (now() at time zone 'America/Belem')::date`, [org])).rows[0]!;
    if (num(r.n) > 0) out.push(insight('overdue_expense', num(r.n), 'alert', `${plural(num(r.n), 'despesa vencida', 'despesas vencidas')}`,
      `${formatBRL(num(r.c))} em aberto. Pague ou marque como paga em Despesas.`, '/financeiro/pagar'));
  }

  if (perms.has('products.read')) {
    const low = (await stockOverview(tx, org, now)).filter((p) => p.active && ['out', 'critical', 'low'].includes(p.status));
    if (low.length) {
      const out0 = low.filter((p) => p.status === 'out').length;
      out.push(insight('stock_low', low.length, out0 ? 'alert' : 'warn',
        out0 ? `${plural(out0, 'produto sem estoque', 'produtos sem estoque')}` : `${plural(low.length, 'produto acabando', 'produtos acabando')}`,
        `${low.slice(0, 3).map((p) => p.name).join(', ')}${low.length > 3 ? ` e mais ${low.length - 3}` : ''}. Hora de comprar.`, '/estoque'));
    }
  }

  // ritmo da meta do dia da equipe (a mesma do modo TV)
  const today = businessDate(now);
  const goal = (await goalProgress(tx, org)).find((g) => !g.userId && g.recurrence === 'daily'
    && String(g.periodStart instanceof Date ? g.periodStart.toISOString() : g.periodStart).slice(0, 10) <= today
    && String(g.periodEnd instanceof Date ? g.periodEnd.toISOString() : g.periodEnd).slice(0, 10) >= today);
  if (goal && goal.target > 0) {
    const money = GOAL_METRICS[goal.metric as GoalMetric]?.money;
    const fmt = (v: number) => (money ? formatBRL(v) : plural(v, 'pedido', 'pedidos'));
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Belem', hour: '2-digit', hourCycle: 'h23' }).format(now));
    if (goal.actual >= goal.target) {
      out.push({ ...insight(`goal_hit_${today}`, 1, 'good', 'Meta do dia batida!', `${money ? `${fmt(goal.actual)} de ${fmt(goal.target)}` : `${goal.actual} de ${fmt(goal.target)}`}. Parabéns à equipe.`, '/tv'), key: `goal_hit:${today}` });
    } else if (hour >= 14 && hour < 21) {
      // das 8h às 20h: esperado proporcional às horas passadas; aviso se estiver abaixo de 70% do esperado
      const expected = goal.target * Math.min(1, (hour - 8) / 12);
      if (goal.actual < expected * 0.7) out.push({ ...insight(`goal_behind_${today}`, 1, 'warn', 'Meta do dia atrasada',
        `${money ? fmt(goal.actual) : goal.actual} de ${fmt(goal.target)} até agora. Faltam ${fmt(goal.target - goal.actual)}.`, '/tv'), key: `goal_behind:${today}` });
    }
  }

  return out.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
}

/** Aviso novo = de um tipo ainda não visto ou com número maior que o último visto (diminuir não é novidade). */
export async function ninaInsightFeed(tx: Tx, org: string, now = new Date()): Promise<{ insights: NinaInsight[]; fresh: NinaInsight | null; cooling: boolean }> {
  const insights = await ninaInsights(tx, org, now);
  const seen = (await tx.query<{ key: string; seen_at: Date }>(
    `select key, seen_at from public.assistant_insight_seen where organization_id = $1 and user_id = auth.uid() and seen_at > now() - interval '30 days'`, [org])).rows;
  const last = seen.reduce((m, s) => Math.max(m, new Date(s.seen_at).getTime()), 0);
  const cooling = now.getTime() - last < NINA_POPUP_COOLDOWN_MIN * 60_000;
  const isNew = (i: NinaInsight) => !seen.some((s) => {
    const [k, v] = s.key.split(':');
    return s.key === i.key || (k === i.kind && Number(v) >= i.n);
  });
  return { insights, fresh: cooling ? null : insights.find(isNew) ?? null, cooling };
}

/** Marca avisos como vistos (a Nina apareceu com eles ou a pessoa abriu a lista). */
export async function ninaMarkSeen(tx: Tx, org: string, keys: string[]): Promise<void> {
  const clean = [...new Set(keys.filter((k) => typeof k === 'string' && k.length > 0 && k.length <= 200))].slice(0, 30);
  if (!clean.length) return;
  await tx.query(`insert into public.assistant_insight_seen (organization_id, user_id, key)
      select $1, auth.uid(), k from unnest($2::text[]) k
      on conflict (organization_id, user_id, key) do update set seen_at = now()`, [org, clean]);
}

// ---------------------------------------------------------------------
// Resumo do dia (escrito pela IA uma vez por pessoa e dia)
// ---------------------------------------------------------------------
export async function ninaBriefOfDay(tx: Tx, org: string, now = new Date()): Promise<string | null> {
  const r = (await tx.query<{ body: string }>(`select body from public.assistant_daily_briefs where organization_id = $1 and user_id = auth.uid() and day = $2`,
    [org, businessDate(now)])).rows[0];
  return r?.body ?? null;
}

export async function ninaSaveBrief(tx: Tx, org: string, body: string, now = new Date()): Promise<void> {
  await tx.query(`insert into public.assistant_daily_briefs (organization_id, user_id, day, body) values ($1, auth.uid(), $2, $3)
      on conflict (organization_id, user_id, day) do nothing`, [org, businessDate(now), body.trim().slice(0, 4000)]);
}

/** Dados que a IA usa para escrever o resumo: só números que o cargo da pessoa vê. */
export async function ninaBriefFacts(tx: Tx, org: string, now = new Date()): Promise<Record<string, unknown>> {
  const perms = await myPermissions(tx, org);
  const facts: Record<string, unknown> = { hoje: businessDate(now) };
  if (perms.has('dashboard.read')) {
    const r = (await tx.query(`select
        count(*) filter (where confirmed_at >= (now() at time zone 'America/Belem')::date at time zone 'America/Belem') as hoje_n,
        coalesce(sum(total_cents) filter (where confirmed_at >= (now() at time zone 'America/Belem')::date at time zone 'America/Belem'), 0) as hoje_c,
        count(*) filter (where confirmed_at >= ((now() at time zone 'America/Belem')::date - 1) at time zone 'America/Belem'
                           and confirmed_at < (now() at time zone 'America/Belem')::date at time zone 'America/Belem') as ontem_n,
        coalesce(sum(total_cents) filter (where confirmed_at >= ((now() at time zone 'America/Belem')::date - 1) at time zone 'America/Belem'
                           and confirmed_at < (now() at time zone 'America/Belem')::date at time zone 'America/Belem'), 0) as ontem_c,
        count(*) filter (where confirmed_at >= date_trunc('month', (now() at time zone 'America/Belem')) at time zone 'America/Belem') as mes_n,
        coalesce(sum(total_cents) filter (where confirmed_at >= date_trunc('month', (now() at time zone 'America/Belem')) at time zone 'America/Belem'), 0) as mes_c
      from public.orders where organization_id = $1 and commercial_status = 'confirmed'`, [org])).rows[0]!;
    facts.vendas = {
      hoje: `${num(r.hoje_n)} pedidos, ${formatBRL(num(r.hoje_c))}`, ontem: `${num(r.ontem_n)} pedidos, ${formatBRL(num(r.ontem_c))}`,
      mes_ate_agora: `${num(r.mes_n)} pedidos, ${formatBRL(num(r.mes_c))}`,
    };
  }
  const goals = (await goalProgress(tx, org)).filter((g) => g.recurrence !== 'none' && !g.userId);
  if (goals.length) facts.metas_da_equipe = goals.map((g) => {
    const money = GOAL_METRICS[g.metric as GoalMetric]?.money;
    const f = (v: number) => (money ? formatBRL(v) : `${v} pedidos`);
    return `${g.name}: ${f(g.actual)} de ${f(g.target)}`;
  });
  facts.avisos = (await ninaInsights(tx, org, now)).map((i) => `${i.title}. ${i.body}`);
  return facts;
}

// ---------------------------------------------------------------------
// Notificações importantes (a Nina só fala destas; as de rotina ficam na aba Notificações)
// ---------------------------------------------------------------------
export async function importantUnread(tx: Tx, org: string): Promise<number> {
  const { rows } = await tx.query(`select count(*) as c from public.notifications where organization_id = $1 and user_id = auth.uid() and read_at is null and kind = any($2::text[])`,
    [org, IMPORTANT_NOTIFICATION_KINDS]);
  return num(rows[0]?.c);
}
