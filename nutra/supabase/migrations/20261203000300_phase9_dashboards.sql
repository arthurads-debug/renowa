-- =====================================================================
-- Nutra · Fase 9 · Visão geral, tempo real e relatórios
-- Tudo calculado no banco, ao vivo, no fuso da organização. Sem dados de clientes.
-- =====================================================================

create or replace function public.dashboard_summary(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  tz text := private.org_tz(p_org);
  today date := (now() at time zone tz)::date;
  m1 date := date_trunc('month', (now() at time zone tz))::date;
  out jsonb;
begin
  if not private.has_permission(p_org, 'dashboard.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  with conf as (
    select o.*, (o.confirmed_at at time zone tz)::date as d from public.orders o
     where o.organization_id = p_org and o.commercial_status = 'confirmed'
  )
  select jsonb_build_object(
    'today', jsonb_build_object(
      'orders', (select count(*) from conf where d = today),
      'cents', (select coalesce(sum(total_cents), 0) from conf where d = today)),
    'month', jsonb_build_object(
      'orders', (select count(*) from conf where d >= m1),
      'cents', (select coalesce(sum(total_cents), 0) from conf where d >= m1),
      'delivered', (select count(*) from conf where logistics_status = 'delivered' and (delivered_at at time zone tz)::date >= m1),
      'received_cents', (select coalesce(sum(received_cents), 0) from conf where financial_status in ('received', 'partially_received')
                           and (coalesce(received_at, updated_at) at time zone tz)::date >= m1),
      'canceled', (select count(*) from public.orders o where o.organization_id = p_org and o.commercial_status = 'canceled'
                     and (o.canceled_at at time zone tz)::date >= m1)),
    'drafts', (select count(*) from public.orders o where o.organization_id = p_org and o.commercial_status = 'draft'),
    'to_receive_cents', (select coalesce(sum(total_cents - received_cents), 0) from conf where financial_status in ('to_receive', 'partially_received')),
    'logistics', (select coalesce(jsonb_object_agg(logistics_status, n), '{}'::jsonb)
                    from (select logistics_status, count(*) n from conf group by 1) x),
    'financial', (select coalesce(jsonb_object_agg(financial_status, n), '{}'::jsonb)
                    from (select financial_status, count(*) n from conf group by 1) x),
    'series', (select coalesce(jsonb_agg(jsonb_build_object('day', g::date, 'orders', coalesce(s.n, 0), 'cents', coalesce(s.c, 0)) order by g), '[]'::jsonb)
                 from generate_series(today - 29, today, interval '1 day') g
                 left join (select d, count(*) n, sum(total_cents) c from conf where d >= today - 29 group by d) s on s.d = g::date),
    'top_products', (select coalesce(jsonb_agg(t order by t.cents desc), '[]'::jsonb) from (
                       select i.description as name, sum(i.quantity) as qty, sum(i.total_cents) as cents
                         from public.order_items i join conf on conf.id = i.order_id
                        where conf.d >= m1 group by i.description order by 3 desc limit 5) t),
    'sellers', (select coalesce(jsonb_agg(t order by t.cents desc), '[]'::jsonb) from (
                  select coalesce(p.full_name, split_part(p.email, '@', 1)) as name, count(*) as orders, sum(conf.total_cents) as cents
                    from conf join public.profiles p on p.id = conf.seller_user_id
                   where conf.d >= m1 group by p.full_name, p.email order by 3 desc limit 5) t),
    'pipeline_open_cents', (select coalesce(sum(value_cents), 0) from public.deals where organization_id = p_org and status = 'open'),
    'pipeline_open', (select count(*) from public.deals where organization_id = p_org and status = 'open'),
    'tasks_open', (select count(*) from public.tasks where organization_id = p_org and status = 'open'),
    'tasks_overdue', (select count(*) from public.tasks where organization_id = p_org and status = 'open' and due_at < now()),
    'customers', (select count(*) from public.customers where organization_id = p_org),
    'timezone', tz, 'today_date', today, 'month_start', m1
  ) into out;
  return out;
end $$;

-- Painel ao vivo. Modo TV (realtime.tv sem realtime.read) não recebe nomes.
create or replace function public.realtime_snapshot(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  tz text := private.org_tz(p_org);
  today date := (now() at time zone tz)::date;
  full_view boolean := private.has_permission(p_org, 'realtime.read');
begin
  if not (full_view or private.has_permission(p_org, 'realtime.tv')) then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (
    with conf as (
      select o.* from public.orders o
       where o.organization_id = p_org and o.commercial_status = 'confirmed' and (o.confirmed_at at time zone tz)::date = today
    )
    select jsonb_build_object(
      'generated_at', now(),
      'orders', (select count(*) from conf),
      'cents', (select coalesce(sum(total_cents), 0) from conf),
      'last_hour', (select count(*) from conf where confirmed_at > now() - interval '1 hour'),
      'delivered_today', (select count(*) from public.orders o where o.organization_id = p_org and (o.delivered_at at time zone tz)::date = today),
      'hourly', (select coalesce(jsonb_agg(jsonb_build_object('hour', h, 'orders', coalesce(x.n, 0), 'cents', coalesce(x.c, 0)) order by h), '[]'::jsonb)
                   from generate_series(0, 23) h
                   left join (select extract(hour from confirmed_at at time zone tz)::int hr, count(*) n, sum(total_cents) c from conf group by 1) x on x.hr = h),
      'recent', (select coalesce(jsonb_agg(r), '[]'::jsonb) from (
                   select number, total_cents, confirmed_at, logistics_status from conf order by confirmed_at desc limit 8) r),
      'ranking', case when full_view then (select coalesce(jsonb_agg(r), '[]'::jsonb) from (
                   select split_part(coalesce(p.full_name, p.email), ' ', 1) as name, count(*) as orders, sum(conf.total_cents) as cents
                     from conf join public.profiles p on p.id = conf.seller_user_id
                    group by p.full_name, p.email order by 3 desc limit 6) r) else '[]'::jsonb end
    ));
end $$;

-- Relatório de vendas (pedidos confirmados no período)
create or replace function public.sales_report(p_org uuid, p_from date, p_to date, p_group text)
returns table (key text, label text, orders bigint, quantity bigint, total_cents bigint, received_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
begin
  if not private.has_permission(p_org, 'reports.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  if p_group = 'day' then
    return query
      select d::text, to_char(d, 'DD/MM/YYYY'), count(*)::bigint,
             (select coalesce(sum(i.quantity), 0) from public.order_items i where i.order_id = any(array_agg(o.id)))::bigint,
             sum(o.total_cents)::bigint, sum(o.received_cents)::bigint
        from (select o.*, (o.confirmed_at at time zone tz)::date d from public.orders o
               where o.organization_id = p_org and o.commercial_status = 'confirmed') o
       where o.d between p_from and p_to group by d order by d;
  elsif p_group = 'seller' then
    return query
      select coalesce(o.seller_user_id::text, '-'), coalesce(p.full_name, p.email, 'Sem vendedor'), count(*)::bigint,
             (select coalesce(sum(i.quantity), 0) from public.order_items i where i.order_id = any(array_agg(o.id)))::bigint,
             sum(o.total_cents)::bigint, sum(o.received_cents)::bigint
        from public.orders o left join public.profiles p on p.id = o.seller_user_id
       where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
       group by o.seller_user_id, p.full_name, p.email order by 5 desc;
  elsif p_group = 'product' then
    return query
      select coalesce(i.product_id, i.kit_id)::text, i.description, count(distinct o.id)::bigint, sum(i.quantity)::bigint,
             sum(i.total_cents)::bigint, null::bigint
        from public.order_items i join public.orders o on o.id = i.order_id
       where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
       group by coalesce(i.product_id, i.kit_id), i.description order by 5 desc;
  else
    raise exception 'agrupamento inválido' using errcode = '23514';
  end if;
end $$;

revoke execute on function public.dashboard_summary(uuid) from public, anon;
revoke execute on function public.realtime_snapshot(uuid) from public, anon;
revoke execute on function public.sales_report(uuid, date, date, text) from public, anon;
grant execute on function public.dashboard_summary(uuid) to authenticated, service_role;
grant execute on function public.realtime_snapshot(uuid) to authenticated, service_role;
grant execute on function public.sales_report(uuid, date, date, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Endurecimento: funções internas (schema private) não são chamáveis por usuários.
-- Ficam liberadas só as usadas diretamente pelas políticas RLS e pela checagem do backend.
-- (Gatilhos e funções security definer continuam funcionando: rodam como o dono.)
-- ---------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema private to service_role;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.has_permission(uuid, text) to authenticated;
grant execute on function private.my_rank(uuid) to authenticated;
grant execute on function private.shares_org(uuid) to authenticated;
