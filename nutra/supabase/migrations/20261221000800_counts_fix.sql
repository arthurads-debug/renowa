-- =====================================================================
-- Contagens corrigidas:
-- 1. metas da semana e do mês contavam só a partir do dia em que a meta foi criada;
-- 2. tráfego por dia tratava todo pedido como vindo de anúncio;
-- 3. cliente trazido da 123log nascia com a hora da importação, não a da compra.
-- =====================================================================

-- A meta que se repete mede o dia, a semana (desde segunda) ou o mês (desde o dia 1º) inteiros. Só a campanha usa início e fim.
create or replace function public.goal_progress(p_org uuid)
returns table (goal_id uuid, name text, metric text, user_id uuid, user_name text, period_start date, period_end date, target bigint, actual bigint, recurrence text)
language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone private.org_tz(p_org))::date;
begin
  if not private.is_member(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query
    select g.id, g.name, g.metric, g.user_id, coalesce(p.full_name, p.email), g.period_start, g.period_end, g.target,
           case when g.recurrence = 'none' then private.metric_value(p_org, g.metric, g.user_id, g.period_start, g.period_end)
                when today not between g.period_start and g.period_end then 0
                else private.metric_value(p_org, g.metric, g.user_id,
                       case g.recurrence when 'weekly' then date_trunc('week', today)::date
                                         when 'monthly' then date_trunc('month', today)::date
                                         else today end,
                       today) end,
           g.recurrence
      from public.goals g left join public.profiles p on p.id = g.user_id
     where g.organization_id = p_org
       and (g.user_id is null or g.user_id = auth.uid() or private.has_permission(p_org, 'team.read') or private.has_permission(p_org, 'goals.manage'))
     order by g.period_end desc, g.name;
end $$;

-- Trocas pontuais em funções longas; cada trecho precisa existir exatamente o número esperado de vezes.
do $$
declare d text; r record;
begin
  d := pg_get_functiondef('public.marketing_report(uuid, date, date, text, uuid[])'::regprocedure);
  for r in select * from (values
    (1, 'null::text as fs, null::text as ls' || chr(10), 'null::text as fs, null::text as ls, false as ad' || chr(10), 1),
    (2, '''cv'', 0, 0, 0, 0, null, null from cv', '''cv'', 0, 0, 0, 0, null, null, false from cv', 1),
    (3, 'received_cents, financial_status, logistics_status from od' || chr(10) || '    ), agg', 'received_cents, financial_status, logistics_status, campaign_id is not null from od' || chr(10) || '    ), agg', 1),
    (4, 'count(*) filter (where t = ''od'') as orders,', 'count(*) filter (where t = ''od'') as orders, count(*) filter (where t = ''od'' and ad) as ad_orders, coalesce(sum(v1) filter (where t = ''od'' and ad), 0) as ad_revenue, coalesce(sum(v4) filter (where t = ''od'' and ad), 0) as ad_received,', 1),
    (5, 'sum(orders) filter (where k <> ''none'')', 'sum(ad_orders)', 3),
    (6, 'sum(revenue) filter (where k <> ''none'')', 'sum(ad_revenue)', 2),
    (7, 'sum(received) filter (where k <> ''none'')', 'sum(ad_received)', 2),
    (8, 'when a.orders > 0 and coalesce(a.spend, 0) > 0 then round(a.spend::numeric / a.orders)', 'when a.ad_orders > 0 and coalesce(a.spend, 0) > 0 then round(a.spend::numeric / a.ad_orders)', 1),
    (9, 'round(coalesce(a.received, 0)::numeric / a.spend, 2)', 'round(a.ad_received::numeric / a.spend, 2)', 1),
    (10, 'round(coalesce(a.revenue, 0)::numeric / a.spend, 2)', 'round(a.ad_revenue::numeric / a.spend, 2)', 1)
  ) x(i, a, b, n) order by i loop
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> r.n then raise exception 'marketing_report: trecho % não confere', r.i; end if;
    d := replace(d, r.a, r.b);
  end loop;
  execute d;

  d := pg_get_functiondef('public.log123_import(uuid, jsonb, boolean)'::regprocedure);
  for r in select * from (values
    (1, 'insert into public.customers (organization_id, name, phone, email, tags, created_by) values (p_org, nm, ph, mail, array[''123log''], null) returning id into cid;' || chr(10) || '  end if;',
        'insert into public.customers (organization_id, name, phone, email, tags, created_by, created_at) values (p_org, nm, ph, mail, array[''123log''], null, at) returning id into cid;' || chr(10) || '  else' || chr(10) || '    update public.customers set created_at = at where id = cid and ''123log'' = any(tags) and created_at > at;' || chr(10) || '  end if;', 1)
  ) x(i, a, b, n) loop
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> r.n then raise exception 'log123_import: trecho % não confere', r.i; end if;
    d := replace(d, r.a, r.b);
  end loop;
  execute d;
end $$;

-- Clientes que a 123log já trouxe: a data passa a ser a da primeira compra
update public.customers c set created_at = f.first
  from (select organization_id, customer_id, min(created_at) as first from public.orders where external_source = '123log' group by 1, 2) f
 where f.organization_id = c.organization_id and f.customer_id = c.id and '123log' = any(c.tags) and c.created_at > f.first;
