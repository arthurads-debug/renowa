-- =====================================================================
-- Forma de pagamento combinada na venda (só controle: não cobra nem muda o saldo). A forma em que o dinheiro
-- realmente entrou continua em order_payments.method, escolhida ao registrar o recebimento.
-- =====================================================================
alter table public.orders add column payment_method text
  check (payment_method is null or payment_method in ('pix', 'boleto', 'card', 'cash', 'transfer', 'other'));

-- Quem vendeu ajusta o próprio pedido; gestão e financeiro, qualquer um.
create or replace function public.order_payment_method(p_org uuid, p_order uuid, p_method text) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order and organization_id = p_org for update;
  if not (private.has_permission(p_org, 'orders.manage') or private.has_permission(p_org, 'finance.manage')
          or (private.has_permission(p_org, 'orders.create') and o.seller_user_id = auth.uid())) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if o.id is null then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  if p_method is not null and p_method not in ('pix', 'boleto', 'card', 'cash', 'transfer', 'other') then
    raise exception 'forma de pagamento inválida' using errcode = '23514';
  end if;
  update public.orders set payment_method = p_method where id = p_order and payment_method is distinct from p_method;
end $$;
revoke execute on function public.order_payment_method(uuid, uuid, text) from public, anon;
grant execute on function public.order_payment_method(uuid, uuid, text) to authenticated, service_role;

-- Valor fechado com o cliente vira o preço dos itens (sem desconto nem frete inventados). Só em rascunho.
-- O unitário arredonda para cima e a sobra de centavos vai para o desconto, como nos pedidos trazidos da 123log.
create or replace function public.order_set_agreed(p_org uuid, p_order uuid, p_total bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.orders; lines bigint; cnt int; i int := 0; used bigint := 0; share bigint; unit bigint; sub bigint := 0; it record;
begin
  select * into o from public.orders where id = p_order and organization_id = p_org for update;
  if not (private.has_permission(p_org, 'orders.manage') or (private.has_permission(p_org, 'orders.create') and o.seller_user_id = auth.uid())) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if o.id is null then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  if o.commercial_status <> 'draft' then raise exception 'só dá para mudar o valor antes de confirmar' using errcode = '23514'; end if;
  if p_total is null or p_total <= 0 then raise exception 'valor inválido' using errcode = '23514'; end if;
  select coalesce(sum(total_cents), 0), count(*) into lines, cnt from public.order_items where order_id = p_order;
  for it in select id, quantity, total_cents from public.order_items where order_id = p_order order by total_cents, id loop
    i := i + 1;
    share := case when i = cnt then p_total - used when lines > 0 then floor(p_total::numeric * it.total_cents / lines) else p_total / cnt end;
    used := used + share; unit := ceil(share::numeric / it.quantity);
    update public.order_items set unit_price_cents = unit, total_cents = unit * it.quantity where id = it.id;
    sub := sub + unit * it.quantity;
  end loop;
  update public.orders set subtotal_cents = sub, discount_cents = sub - p_total, shipping_cents = 0, total_cents = p_total where id = p_order;
end $$;
revoke execute on function public.order_set_agreed(uuid, uuid, bigint) from public, anon;
grant execute on function public.order_set_agreed(uuid, uuid, bigint) to authenticated, service_role;
