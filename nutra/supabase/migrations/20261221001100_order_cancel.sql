-- =====================================================================
-- Cancelar o pedido antes do envio: quem vendeu cancela o próprio; a gestão, qualquer um. Só enquanto aguarda envio e
-- sem dinheiro recebido; depois disso vale o caminho da gestão. O gatilho orders_log123 para o envio na 123log.
-- =====================================================================
create or replace function public.order_cancel(p_org uuid, p_order uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.orders; r text := trim(coalesce(p_reason, ''));
begin
  select * into o from public.orders where id = p_order and organization_id = p_org for update;
  if not (private.has_permission(p_org, 'orders.manage') or (private.has_permission(p_org, 'orders.create') and o.seller_user_id = auth.uid())) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if o.id is null then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  if length(r) < 3 or length(r) > 255 then raise exception 'escreva o motivo (3 a 255 letras)' using errcode = '23514'; end if;
  if o.commercial_status = 'canceled' then raise exception 'o pedido já está cancelado' using errcode = '23514'; end if;
  if o.logistics_status <> 'awaiting_shipment' then raise exception 'o pedido já foi enviado e não pode mais ser cancelado aqui' using errcode = '23514'; end if;
  if o.received_cents > 0 then raise exception 'o pedido já tem pagamento recebido; fale com a gestão' using errcode = '23514'; end if;
  perform set_config('nutra.cancel_reason', r, true); -- vai no aviso à gestão
  update public.orders set commercial_status = 'canceled', canceled_at = now() where id = p_order;
  perform set_config('nutra.cancel_reason', '', true);
  insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note)
  values (p_org, p_order, 'commercial', o.commercial_status, 'canceled', r);
  perform private.emit_event(p_org, 'order.commercial_status_changed', 'orders', p_order::text,
    jsonb_build_object('order_id', p_order, 'from', o.commercial_status, 'to', 'canceled', 'actor_user_id', auth.uid()),
    'order-status:' || p_order || ':' || (select max(id) from public.order_status_history where order_id = p_order));
end $$;
revoke execute on function public.order_cancel(uuid, uuid, text) from public, anon;
grant execute on function public.order_cancel(uuid, uuid, text) to authenticated, service_role;

-- Aviso de cancelamento (sino, aparelho e Pushcut): diz quem cancelou e o motivo. O resto da função é igual à anterior.
create or replace function private.orders_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text; cust text; n record; k text; actor text; rk text;
begin
  select c.name into cust from public.customers c where c.id = new.customer_id;
  select coalesce(nullif(trim(p.full_name), ''), p.email) into who from public.profiles p where p.id = new.seller_user_id;

  if new.commercial_status = 'confirmed' and old.commercial_status <> 'confirmed' then
    n := private.order_notice('order.confirmed', new.number, new.total_cents, new.received_cents, 0, cust, who, new.tracking_code, new.carrier);
    perform private.notify_order_team(new, 'order.confirmed', n.title, n.body);
  elsif new.commercial_status = 'canceled'
        and (old.commercial_status = 'confirmed' or old.commercial_status = 'draft' and auth.uid() = new.seller_user_id) then
    n := private.order_notice('order.canceled', new.number, new.total_cents, new.received_cents, 0, cust, who, null, null);
    -- quem cancelou e por quê; sem pessoa (veio da 123log) fica o texto de sempre
    select coalesce(nullif(trim(p.full_name), ''), p.email), m.role_key into actor, rk from public.profiles p
      left join public.memberships m on m.user_id = p.id and m.organization_id = new.organization_id where p.id = auth.uid();
    if actor is not null then
      n.title := 'Pedido #' || new.number || ' cancelado por ' || case when rk = 'seller' then 'vendedora ' else '' end || actor;
      n.body := left(coalesce(nullif(trim(cust), ''), 'Cliente') || ' · ' || private.brl(new.total_cents)
        || coalesce(' · motivo: ' || nullif(current_setting('nutra.cancel_reason', true), ''), ''), 1000);
    end if;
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
