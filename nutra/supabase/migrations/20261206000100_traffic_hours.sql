-- Dashboard de tráfego: conversas e pedidos confirmados por hora do dia e por dia da semana
-- (no fuso do negócio), no período. Só leitura, por permissão marketing.read.
create or replace function public.traffic_hours(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  return (
    with cv as (
      select (c.created_at at time zone tz) as t from public.conversations c
       where c.organization_id = p_org and (c.created_at at time zone tz)::date between p_from and p_to
    ), od as (
      select (o.confirmed_at at time zone tz) as t, o.total_cents from public.orders o
       where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
    )
    select jsonb_build_object(
      'hours', (select jsonb_agg(jsonb_build_object(
          'h', h,
          'conversations', (select count(*) from cv where extract(hour from cv.t) = h),
          'orders', (select count(*) from od where extract(hour from od.t) = h),
          'revenue_cents', (select coalesce(sum(total_cents), 0) from od where extract(hour from od.t) = h)) order by h)
        from generate_series(0, 23) h),
      'weekdays', (select jsonb_agg(jsonb_build_object(
          'd', d,
          'conversations', (select count(*) from cv where extract(dow from cv.t) = d),
          'orders', (select count(*) from od where extract(dow from od.t) = d)) order by d)
        from generate_series(0, 6) d)
    )
  );
end $$;

revoke execute on function public.traffic_hours(uuid, date, date) from public, anon;
grant execute on function public.traffic_hours(uuid, date, date) to authenticated, service_role;
