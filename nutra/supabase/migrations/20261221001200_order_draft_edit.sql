-- =====================================================================
-- Editar rascunho: troca cliente, itens, desconto, endereço e observações do mesmo pedido (mesmo número). Só rascunho feito
-- no Nutra; confirmado já pode estar na 123log. Preço sempre do cadastro; o valor fechado entra por order_set_agreed.
-- =====================================================================
create or replace function public.order_draft_update(p_org uuid, p_order uuid, p_customer uuid, p_items jsonb, p_discount_cents bigint,
  p_shipping_cents bigint, p_notes text, p_address_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.orders; it jsonb; qty int; pid uuid; kid uuid; pname text; price bigint; subtotal bigint := 0; addr jsonb;
begin
  select * into o from public.orders where id = p_order and organization_id = p_org for update;
  if not (private.has_permission(p_org, 'orders.manage') or (private.has_permission(p_org, 'orders.create') and o.seller_user_id = auth.uid())) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if o.id is null then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  if o.commercial_status <> 'draft' then raise exception 'só dá para editar enquanto o pedido é rascunho' using errcode = '23514'; end if;
  if o.external_source is not null then raise exception 'esse pedido veio de outra plataforma e não pode ser editado aqui' using errcode = '23514'; end if;
  if not exists (select 1 from public.customers where id = p_customer and organization_id = p_org) then
    raise exception 'cliente não encontrado' using errcode = 'P0002';
  end if;
  if p_customer <> o.customer_id and (o.conversation_id is not null or o.deal_id is not null) then
    raise exception 'esse rascunho pertence a um atendimento: o WhatsApp do cliente não pode mudar' using errcode = '23514';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 100 then
    raise exception 'o pedido precisa de 1 a 100 itens' using errcode = '23514';
  end if;
  select jsonb_build_object('zip', zip, 'street', street, 'number', number, 'complement', complement,
                            'district', district, 'city', city, 'state', state)
    into addr from public.customer_addresses where id = p_address_id and customer_id = p_customer and organization_id = p_org;
  if addr is null then raise exception 'endereço não encontrado' using errcode = 'P0002'; end if;

  delete from public.order_items where order_id = p_order and organization_id = p_org;
  for it in select * from jsonb_array_elements(p_items) loop
    qty := (it->>'quantity')::int; pid := nullif(it->>'product_id', '')::uuid; kid := nullif(it->>'kit_id', '')::uuid; pname := null;
    if qty is null or qty < 1 or qty > 1000 then raise exception 'quantidade inválida' using errcode = '23514'; end if;
    if (pid is null) = (kid is null) then raise exception 'item precisa de produto ou kit' using errcode = '23514'; end if;
    if pid is not null then
      select name, price_cents into pname, price from public.products where id = pid and organization_id = p_org and active;
    else
      select name, price_cents into pname, price from public.kits where id = kid and organization_id = p_org and active;
    end if;
    if pname is null then raise exception 'produto ou kit inexistente ou inativo' using errcode = 'P0002'; end if;
    insert into public.order_items (organization_id, order_id, product_id, kit_id, description, quantity, unit_price_cents, total_cents)
    values (p_org, p_order, pid, kid, pname, qty, price, qty::bigint * price);
    subtotal := subtotal + qty::bigint * price;
  end loop;

  if coalesce(p_discount_cents, 0) < 0 or coalesce(p_shipping_cents, 0) < 0 then raise exception 'valores negativos não são permitidos' using errcode = '23514'; end if;
  if coalesce(p_discount_cents, 0) > subtotal then raise exception 'desconto maior que o subtotal' using errcode = '23514'; end if;
  update public.orders set customer_id = p_customer, shipping_address = addr, notes = nullif(trim(p_notes), ''), subtotal_cents = subtotal,
         discount_cents = coalesce(p_discount_cents, 0), shipping_cents = coalesce(p_shipping_cents, 0),
         total_cents = subtotal - coalesce(p_discount_cents, 0) + coalesce(p_shipping_cents, 0)
   where id = p_order;
end $$;
revoke execute on function public.order_draft_update(uuid, uuid, uuid, jsonb, bigint, bigint, text, uuid) from public, anon;
grant execute on function public.order_draft_update(uuid, uuid, uuid, jsonb, bigint, bigint, text, uuid) to authenticated, service_role;
