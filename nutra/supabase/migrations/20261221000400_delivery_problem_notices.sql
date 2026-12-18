-- =====================================================================
-- Avisos que faltavam na jornada do pedido: aguardando retirada, ocorrência, voltando, devolvido e cancelado.
-- Pedido criado na 123log não tem vendedora nem quem pediu o envio: os avisos de problema passam a ir também para
-- proprietário, administrador e gerente (antes ninguém os recebia).
-- =====================================================================

create or replace function private.order_notice(k text, num bigint, total bigint, received bigint, diff bigint,
  customer text, seller text, tracking text, carrier text, out title text, out body text)
language plpgsql immutable set search_path = '' as $$
declare
  cust text := coalesce(nullif(trim(customer), ''), 'Cliente');
  falta text := case when received >= total then 'pedido quitado' else 'falta receber ' || private.brl(total - received) end;
begin
  case k
    when 'order.confirmed' then
      title := 'Venda fechada · #' || num || ' · ' || private.brl(total);
      body := cust || coalesce(' · vendedora ' || nullif(trim(seller), ''), '');
    when 'order.posted' then
      title := 'Pedido #' || num || ' enviado · ' || private.brl(total);
      body := cust || coalesce(' · rastreio ' || tracking || coalesce(' (' || carrier || ')', ''), '');
    when 'order.out_for_delivery' then
      title := 'Pedido #' || num || ' saiu para entrega · ' || private.brl(total);
      body := cust || ' · ' || falta;
    when 'order.delivered' then
      title := 'Pedido #' || num || ' entregue · ' || private.brl(total);
      body := cust || ' recebeu o pedido · ' || case when received >= total then 'pedido quitado' else falta || ': hora de cobrar' end;
    when 'order.received' then
      title := 'Dinheiro recebido · ' || private.brl(diff) || ' · pedido #' || num;
      body := cust || ' · ' || falta;
    when 'order.awaiting_pickup' then
      title := 'Pedido #' || num || ' aguardando retirada · ' || private.brl(total);
      body := cust || ' precisa buscar o pedido' || coalesce(' · rastreio ' || tracking, '') || ' · avise antes que volte';
    when 'order.incident' then
      title := 'Ocorrência no pedido #' || num || ' · ' || private.brl(total);
      body := cust || coalesce(' · rastreio ' || tracking, '') || ' · confira o rastreio e fale com o cliente';
    when 'order.returning' then
      title := 'Pedido #' || num || ' está voltando · ' || private.brl(total);
      body := cust || ' não recebeu' || coalesce(' · rastreio ' || tracking, '') || ' · ' || falta;
    when 'order.returned' then
      title := 'Pedido #' || num || ' devolvido · ' || private.brl(total);
      body := cust || ' · o pedido voltou ao remetente';
    when 'order.canceled' then
      title := 'Pedido #' || num || ' cancelado · ' || private.brl(total);
      body := cust || coalesce(' · vendedora ' || nullif(trim(seller), ''), '');
    else
      title := 'Pedido #' || num; body := cust;
  end case;
  body := left(body, 1000);
end $$;

create or replace function private.orders_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text; cust text; n record; k text;
begin
  select c.name into cust from public.customers c where c.id = new.customer_id;
  select coalesce(nullif(trim(p.full_name), ''), p.email) into who from public.profiles p where p.id = new.seller_user_id;

  if new.commercial_status = 'confirmed' and old.commercial_status <> 'confirmed' then
    n := private.order_notice('order.confirmed', new.number, new.total_cents, new.received_cents, 0, cust, who, new.tracking_code, new.carrier);
    perform private.notify_order_team(new, 'order.confirmed', n.title, n.body);
  elsif new.commercial_status = 'canceled' and old.commercial_status = 'confirmed' then
    n := private.order_notice('order.canceled', new.number, new.total_cents, new.received_cents, 0, cust, who, null, null);
    perform private.notify_order_team(new, 'order.canceled', n.title, n.body);
  end if;

  if new.logistics_status is distinct from old.logistics_status then
    k := case new.logistics_status when 'posted' then 'order.posted' when 'out_for_delivery' then 'order.out_for_delivery'
                                   when 'delivered' then 'order.delivered' when 'awaiting_pickup' then 'order.awaiting_pickup' when 'incident' then 'order.incident'
                                   when 'returning' then 'order.returning' when 'returned' then 'order.returned' end;
    if k is not null then
      n := private.order_notice(k, new.number, new.total_cents, new.received_cents, 0, cust, who, new.tracking_code, new.carrier);
      perform private.notify_order_team(new, k, n.title, n.body,
        case when k = 'order.delivered' and new.conversation_id is not null then '/atendimentos/' || new.conversation_id || '?order=' || new.id end);
    end if;
  end if;

  if new.received_cents > old.received_cents then
    n := private.order_notice('order.received', new.number, new.total_cents, new.received_cents, new.received_cents - old.received_cents, cust, who, null, null);
    perform private.notify_order_team(new, 'order.received', n.title, n.body);
  end if;
  return new;
end $$;

-- Envio parado na 123log: quem pediu, quem vendeu e quem gerencia
create or replace function private.log123_warn(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.log123_shipments; o public.orders; u uuid;
begin
  select * into s from public.log123_shipments where id = p_id;
  select * into o from public.orders where id = s.order_id;
  for u in select x from unnest(array[s.requested_by, o.seller_user_id]) x where x is not null
           union select m.user_id from public.memberships m
            where m.organization_id = s.organization_id and m.status = 'active' and m.role_key in ('owner', 'admin', 'manager') loop
    perform private.notify(s.organization_id, u, 'logistics.log123', 'Pedido #' || o.number || ' parado na 123log',
      left(coalesce(s.message, 'Confira o envio do pedido.'), 200), '/pedidos/' || o.id);
  end loop;
end $$;
