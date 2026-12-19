-- =====================================================================
-- O convite entrega só as vendas sem vendedora confirmadas até uma data: depois dela, pedido é de quem o lançou no Nutra.
-- =====================================================================
alter table public.invitations add column takes_orders_until timestamptz;
-- convite já marcado: vale para as vendas feitas até 18/12/2026, 19h (Belém)
update public.invitations set takes_orders_until = '2026-12-18 19:00:00-03' where takes_orders;

create or replace function private.membership_takes_orders() returns trigger
language plpgsql security definer set search_path = '' as $$
declare lim timestamptz;
begin
  select max(takes_orders_until) into lim from public.invitations
   where organization_id = new.organization_id and accepted_by = new.user_id and accepted_at is not null;
  if lim is null then return new; end if;
  update public.invitations set takes_orders_until = null where organization_id = new.organization_id and accepted_by = new.user_id;
  update public.orders set seller_user_id = new.user_id
   where organization_id = new.organization_id and external_source = '123log' and seller_user_id is null and confirmed_at <= lim;
  return new;
end $$;
alter table public.invitations drop column takes_orders;
