-- =====================================================================
-- Nutra · Avisos da jornada do pedido (com valor) + simulação
-- Gestores e a vendedora passam a receber: venda fechada, pedido enviado, saiu para entrega, entregue e dinheiro recebido.
-- Os textos saem de uma só função (private.order_notice), usada pelos avisos reais e pela simulação,
-- para a simulação mostrar exatamente o que vai chegar no celular/webhook.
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
    else
      title := 'Pedido #' || num; body := cust;
  end case;
  body := left(body, 1000);
end $$;

-- gestores + vendedora, com link opcional (entregue abre o atendimento de origem quando houver)
drop function private.notify_order_team(public.orders, text, text, text);
create or replace function private.notify_order_team(o public.orders, k text, t text, b text, l text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select distinct m.user_id from public.memberships m
            where m.organization_id = o.organization_id and m.status = 'active'
              and (m.role_key in ('owner', 'admin', 'manager') or m.user_id = o.seller_user_id)
              and m.user_id is distinct from auth.uid() loop
    perform private.notify(o.organization_id, r.user_id, k, t, b, coalesce(l, '/pedidos/' || o.id));
  end loop;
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
  end if;

  if new.logistics_status is distinct from old.logistics_status then
    k := case new.logistics_status when 'posted' then 'order.posted' when 'out_for_delivery' then 'order.out_for_delivery'
                                   when 'delivered' then 'order.delivered' end;
    if k is not null then
      n := private.order_notice(k, new.number, new.total_cents, new.received_cents, 0, cust, who, new.tracking_code, new.carrier);
      perform private.notify_order_team(new, k, n.title, n.body,
        case when k = 'order.delivered' and new.conversation_id is not null then '/atendimentos/' || new.conversation_id || '?order=' || new.id end);
    elsif new.logistics_status = 'incident' then
      perform private.notify(new.organization_id, new.seller_user_id, 'order.incident', 'Ocorrência no pedido #' || new.number, null, '/pedidos/' || new.id);
    end if;
  end if;

  if new.received_cents > old.received_cents then
    n := private.order_notice('order.received', new.number, new.total_cents, new.received_cents, new.received_cents - old.received_cents, cust, who, null, null);
    perform private.notify_order_team(new, 'order.received', n.title, n.body);
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- Simulação: a própria pessoa recebe um passo da jornada (texto igual ao real, marcado como simulação).
-- Não cria pedido, cliente nem lançamento: só a notificação dela (e o envio ao celular/webhooks).
-- ---------------------------------------------------------------------
create or replace function public.notification_simulate(p_org uuid, p_step text, p_number bigint, p_total bigint, p_received bigint, p_diff bigint,
  p_customer text, p_seller text) returns void
language plpgsql security definer set search_path = '' as $$
declare n record;
begin
  if auth.uid() is null or not private.is_active_member(p_org, auth.uid()) then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_step not in ('order.confirmed', 'order.posted', 'order.out_for_delivery', 'order.delivered', 'order.received') then
    raise exception 'passo inválido' using errcode = '23514';
  end if;
  if p_total not between 1 and 100000000 or p_received not between 0 and p_total or p_number not between 1 and 99999999 then
    raise exception 'valores inválidos' using errcode = '23514';
  end if;
  n := private.order_notice(p_step, p_number, p_total, p_received, p_diff, left(p_customer, 80), left(p_seller, 80), 'SIM' || p_number || 'BR', 'Correios');
  perform private.notify(p_org, auth.uid(), 'simulation.' || substr(p_step, 7), left('Simulação · ' || n.title, 200), n.body, '/notificacoes');
end $$;

revoke execute on function private.order_notice(text, bigint, bigint, bigint, bigint, text, text, text, text),
  private.notify_order_team(public.orders, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.notification_simulate(uuid, text, bigint, bigint, bigint, bigint, text, text) from public, anon;
grant execute on function public.notification_simulate(uuid, text, bigint, bigint, bigint, bigint, text, text) to authenticated;
