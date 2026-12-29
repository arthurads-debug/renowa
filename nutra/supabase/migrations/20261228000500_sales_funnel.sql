-- Funil de vendas: quantos pedidos de cada dia estão em cada situação.
-- Função própria porque há cargo (Marketing) que vê relatórios sem ver a tabela de pedidos; devolve só contagens e somas.
create or replace function public.sales_funnel_orders(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
begin
  if not private.has_permission(p_org, 'reports.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 1500 then raise exception 'período inválido' using errcode = '23514'; end if;
  return (
    with o as (
      select (x.confirmed_at at time zone tz)::date as day, x.total_cents,
             case when x.logistics_status in ('returning', 'returned', 'stolen') then 'back'
                  when x.financial_status = 'received' then 'paid'
                  when x.logistics_status = 'delivered' then case when x.financial_status in ('frustrated', 'refunded') then 'unpaid' else 'collect' end
                  when x.financial_status in ('frustrated', 'refunded') then 'back'
                  when x.logistics_status = 'awaiting_shipment' then 'waiting'
                  else 'transit' end as stage
        from public.orders x
       where x.organization_id = p_org and x.commercial_status = 'confirmed'
         and (x.confirmed_at at time zone tz)::date between p_from and p_to
    ), g as (select day, stage, count(*) as n, sum(total_cents) as cents from o group by day, stage)
    select coalesce(jsonb_agg(jsonb_build_object('day', to_char(day, 'YYYY-MM-DD'), 'stage', stage, 'n', n, 'cents', cents) order by day, stage), '[]'::jsonb) from g
  );
end $$;
revoke execute on function public.sales_funnel_orders(uuid, date, date) from public, anon;
grant execute on function public.sales_funnel_orders(uuid, date, date) to authenticated, service_role;
