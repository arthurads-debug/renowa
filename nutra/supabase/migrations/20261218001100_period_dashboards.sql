-- =====================================================================
-- Painéis com período escolhido na tela (ontem, esta semana, este mês, últimos 3/6 meses, este ano, personalizado).
-- Versões com (p_from, p_to) de dashboard_summary e finance_summary: os blocos "do mês" passam a valer para o período,
-- a série diária cobre o período inteiro (no máximo 400 dias). Os números "de hoje" e as fotos do momento
-- (a receber, atrasados, tarefas, funil) continuam iguais. As versões de um argumento (mês atual) continuam valendo.
-- =====================================================================

create or replace function public.dashboard_summary(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  tz text := private.org_tz(p_org);
  today date := (now() at time zone tz)::date;
  f date := least(p_from, p_to);
  t date := greatest(p_from, p_to);
  out jsonb;
begin
  if not private.has_permission(p_org, 'dashboard.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if f is null or t is null then raise exception 'período inválido' using errcode = '22023'; end if;
  if t - f > 400 then f := t - 400; end if;
  with conf as (
    select o.*, (o.confirmed_at at time zone tz)::date as d from public.orders o
     where o.organization_id = p_org and o.commercial_status = 'confirmed'
  )
  select jsonb_build_object(
    'today', jsonb_build_object(
      'orders', (select count(*) from conf where d = today),
      'cents', (select coalesce(sum(total_cents), 0) from conf where d = today)),
    'month', jsonb_build_object(
      'orders', (select count(*) from conf where d between f and t),
      'cents', (select coalesce(sum(total_cents), 0) from conf where d between f and t),
      'delivered', (select count(*) from conf where logistics_status = 'delivered' and (delivered_at at time zone tz)::date between f and t),
      'received_cents', (select coalesce(sum(received_cents), 0) from conf where financial_status in ('received', 'partially_received')
                           and (coalesce(received_at, updated_at) at time zone tz)::date between f and t),
      'canceled', (select count(*) from public.orders o where o.organization_id = p_org and o.commercial_status = 'canceled'
                     and (o.canceled_at at time zone tz)::date between f and t)),
    'drafts', (select count(*) from public.orders o where o.organization_id = p_org and o.commercial_status = 'draft'),
    'to_receive_cents', (select coalesce(sum(total_cents - received_cents), 0) from conf where financial_status in ('to_receive', 'partially_received')),
    'logistics', (select coalesce(jsonb_object_agg(logistics_status, n), '{}'::jsonb)
                    from (select logistics_status, count(*) n from conf where d between f and t group by 1) x),
    'financial', (select coalesce(jsonb_object_agg(financial_status, n), '{}'::jsonb)
                    from (select financial_status, count(*) n from conf where d between f and t group by 1) x),
    'series', (select coalesce(jsonb_agg(jsonb_build_object('day', g::date, 'orders', coalesce(s.n, 0), 'cents', coalesce(s.c, 0)) order by g), '[]'::jsonb)
                 from generate_series(f, t, interval '1 day') g
                 left join (select d, count(*) n, sum(total_cents) c from conf where d between f and t group by d) s on s.d = g::date),
    'top_products', (select coalesce(jsonb_agg(x order by x.cents desc), '[]'::jsonb) from (
                       select i.description as name, sum(i.quantity) as qty, sum(i.total_cents) as cents
                         from public.order_items i join conf on conf.id = i.order_id
                        where conf.d between f and t group by i.description order by 3 desc limit 5) x),
    'sellers', (select coalesce(jsonb_agg(x order by x.cents desc), '[]'::jsonb) from (
                  select coalesce(p.full_name, split_part(p.email, '@', 1)) as name, count(*) as orders, sum(conf.total_cents) as cents
                    from conf join public.profiles p on p.id = conf.seller_user_id
                   where conf.d between f and t group by p.full_name, p.email order by 3 desc limit 5) x),
    'pipeline_open_cents', (select coalesce(sum(value_cents), 0) from public.deals where organization_id = p_org and status = 'open'),
    'pipeline_open', (select count(*) from public.deals where organization_id = p_org and status = 'open'),
    'tasks_open', (select count(*) from public.tasks where organization_id = p_org and status = 'open'),
    'tasks_overdue', (select count(*) from public.tasks where organization_id = p_org and status = 'open' and due_at < now()),
    'customers', (select count(*) from public.customers where organization_id = p_org),
    'timezone', tz, 'today_date', today, 'month_start', f, 'period_end', t
  ) into out;
  return out;
end $$;

create or replace function public.finance_summary(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  tz text := private.org_tz(p_org);
  today date := (now() at time zone tz)::date;
  f date := least(p_from, p_to);
  t date := greatest(p_from, p_to);
begin
  if not private.has_permission(p_org, 'finance.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if f is null or t is null then raise exception 'período inválido' using errcode = '22023'; end if;
  if t - f > 400 then f := t - 400; end if;
  return (
    with conf as (select * from public.orders where organization_id = p_org and commercial_status = 'confirmed'),
    pay as (select *, (paid_at at time zone tz)::date as d from public.order_payments where organization_id = p_org),
    pb as (select * from public.payables where organization_id = p_org and status <> 'canceled')
    select jsonb_build_object(
      'to_receive_cents', (select coalesce(sum(total_cents - received_cents), 0) from conf where financial_status in ('to_receive', 'partially_received')),
      'to_receive_delivered_cents', (select coalesce(sum(total_cents - received_cents), 0) from conf
                                      where financial_status in ('to_receive', 'partially_received') and logistics_status = 'delivered'),
      'overdue_cents', (select coalesce(sum(total_cents - received_cents), 0) from conf
                         where financial_status in ('to_receive', 'partially_received') and logistics_status = 'delivered' and delivered_at < now() - interval '7 days'),
      'overdue_count', (select count(*) from conf where financial_status in ('to_receive', 'partially_received') and logistics_status = 'delivered' and delivered_at < now() - interval '7 days'),
      'received_today_cents', (select coalesce(sum(amount_cents), 0) from pay where d = today),
      'received_month_cents', (select coalesce(sum(amount_cents), 0) from pay where d between f and t),
      'paid_month_cents', (select coalesce(sum(paid_cents), 0) from pb where status = 'paid' and (paid_at at time zone tz)::date between f and t),
      'payables_open_cents', (select coalesce(sum(amount_cents), 0) from pb where status = 'open'),
      'payables_overdue_cents', (select coalesce(sum(amount_cents), 0) from pb where status = 'open' and due_date < today),
      'payables_overdue_count', (select count(*) from pb where status = 'open' and due_date < today),
      'payables_next7_cents', (select coalesce(sum(amount_cents), 0) from pb where status = 'open' and due_date between today and today + 7),
      'frustrated_month_cents', (select coalesce(sum(o.total_cents - o.received_cents), 0) from conf o
                                  where o.financial_status = 'frustrated' and exists (select 1 from public.order_status_history h where h.order_id = o.id
                                    and h.axis = 'financial' and h.to_status = 'frustrated' and (h.occurred_at at time zone tz)::date between f and t)),
      'frustration_rate', (select case when count(*) = 0 then null else round(100.0 * count(*) filter (where financial_status = 'frustrated') / count(*), 1) end
                             from conf where logistics_status = 'delivered' and delivered_at between now() - interval '60 days' and now() - interval '7 days'),
      'unreconciled_count', (select count(*) from pay where reconciled_at is null),
      'unreconciled_cents', (select coalesce(sum(amount_cents), 0) from pay where reconciled_at is null),
      'by_method', (select coalesce(jsonb_object_agg(method, c), '{}'::jsonb) from (select method, sum(amount_cents) c from pay where d between f and t group by 1) x),
      'series', (select coalesce(jsonb_agg(jsonb_build_object('day', g.day,
                    'in', coalesce(pi.c, 0), 'out', coalesce(po.c, 0)) order by g.day), '[]'::jsonb)
                   from (select gs::date as day from generate_series(f, t, interval '1 day') gs) g
                   left join (select d, sum(amount_cents) c from pay where d between f and t group by d) pi on pi.d = g.day
                   left join (select (paid_at at time zone tz)::date as d, sum(paid_cents) c from pb
                               where status = 'paid' and (paid_at at time zone tz)::date between f and t group by 1) po on po.d = g.day),
      'today', today, 'month_start', f, 'period_end', t
    ));
end $$;

revoke execute on function public.dashboard_summary(uuid, date, date), public.finance_summary(uuid, date, date) from public, anon;
grant execute on function public.dashboard_summary(uuid, date, date), public.finance_summary(uuid, date, date) to authenticated, service_role;
