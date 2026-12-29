-- Mapa de vendas: em quais estados já houve venda (qualquer data), para colorir o mapa. Só a sigla e a contagem.
create or replace function public.sales_states(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'reports.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (select coalesce(jsonb_object_agg(uf, n), '{}'::jsonb) from (
    select upper(trim(o.shipping_address ->> 'state')) as uf, count(*) as n from public.orders o
     where o.organization_id = p_org and o.commercial_status = 'confirmed' and nullif(trim(o.shipping_address ->> 'state'), '') is not null
     group by 1) x);
end $$;
revoke execute on function public.sales_states(uuid) from public, anon;
grant execute on function public.sales_states(uuid) to authenticated, service_role;
