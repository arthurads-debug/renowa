-- =====================================================================
-- Perdas na entrega e base da frustração esperada.
-- Devolvido: perde frete e logística; o produto volta. Roubado ou extraviado (stolen): perde também o produto.
-- Voltando (returning) já conta como perdido: o cliente não ficou com o pedido.
-- =====================================================================
alter table public.orders drop constraint orders_logistics_status_check;
alter table public.orders add constraint orders_logistics_status_check check (logistics_status in (
  'awaiting_shipment', 'posted', 'in_transit', 'out_for_delivery', 'delivered', 'awaiting_pickup', 'returning', 'returned', 'incident', 'stolen'));

insert into public.order_transitions (axis, from_status, to_status, permission)
select 'logistics', f, t, 'logistics.manage' from (values
  ('posted', 'returned'), ('in_transit', 'returned'), ('out_for_delivery', 'returned'), ('awaiting_pickup', 'returned'), ('incident', 'returned'),
  ('posted', 'stolen'), ('in_transit', 'stolen'), ('out_for_delivery', 'stolen'), ('awaiting_pickup', 'stolen'), ('incident', 'stolen'), ('returning', 'stolen'),
  ('stolen', 'in_transit'), ('stolen', 'delivered'), ('stolen', 'returning')) x(f, t);

-- Roubado não vai ser pago: sai de "a receber". Se for achado, volta.
create or replace function private.orders_stolen_financial() returns trigger
language plpgsql security definer set search_path = '' as $$
declare st text;
begin
  if new.logistics_status = 'stolen' and new.financial_status in ('to_receive', 'partially_received') then st := 'frustrated';
  elsif old.logistics_status = 'stolen' and new.financial_status = 'frustrated' then st := case when new.received_cents > 0 then 'partially_received' else 'to_receive' end;
  else return new; end if;
  insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note)
  values (new.organization_id, new.id, 'financial', new.financial_status, st, case when st = 'frustrated' then 'Pedido roubado ou extraviado' else 'Pedido localizado' end);
  new.financial_status := st;
  return new;
end $$;
revoke execute on function private.orders_stolen_financial() from public, anon, authenticated;
create trigger orders_stolen_financial before update of logistics_status on public.orders for each row
  when (old.logistics_status is distinct from new.logistics_status and (new.logistics_status = 'stolen' or old.logistics_status = 'stolen'))
  execute function private.orders_stolen_financial();

-- ---------------------------------------------------------------------
-- Estoque: o que o pedido baixou volta uma vez só. Produto guardado na 123log fica de fora: o saldo dele é o de lá, e a 123log
-- lança o "Retorno de Estoque" quando a mercadoria chega (somar aqui contaria duas vezes).
-- ---------------------------------------------------------------------
create or replace function private.restock_order(p_order uuid, p_return uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; o public.orders; n int := 0;
begin
  select * into o from public.orders where id = p_order and commercial_status = 'confirmed';
  if o.id is null then return 0; end if;
  for r in select m.product_id, -sum(m.quantity)::int as qty from public.stock_movements m
            where m.order_id = p_order
              and not (exists (select 1 from public.log123_shipments s where s.order_id = p_order)
                       and exists (select 1 from private.log123_stock_map(o.organization_id) k where k.product_id = m.product_id))
            group by m.product_id having sum(m.quantity) < 0 loop
    perform private.stock_apply(o.organization_id, r.product_id, r.qty, 'return', p_order, p_return, null, 'Devolução do pedido #' || o.number);
    n := n + r.qty;
  end loop;
  return n;
end $$;
revoke execute on function private.restock_order(uuid, uuid) from public, anon, authenticated;

-- Pedido devolvido: produto de volta ao estoque e devolução registrada, à espera de alguém dizer se veio inteiro
create or replace function private.orders_returned() returns trigger
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  update public.order_returns set status = 'received', received_at = coalesce(received_at, now())
   where order_id = new.id and status in ('requested', 'in_transit');
  select id into rid from public.order_returns where order_id = new.id and status <> 'canceled' order by created_at desc limit 1;
  if rid is null then
    insert into public.order_returns (organization_id, order_id, reason, status, received_at, notes)
    values (new.organization_id, new.id, 'other', 'received', now(), 'Registrada sozinha quando o pedido foi marcado como devolvido') returning id into rid;
  end if;
  perform private.restock_order(new.id, rid);
  return null;
end $$;
revoke execute on function private.orders_returned() from public, anon, authenticated;
create trigger orders_returned after update of logistics_status on public.orders for each row
  when (old.logistics_status is distinct from new.logistics_status and new.logistics_status = 'returned' and new.commercial_status = 'confirmed'
        and coalesce(current_setting('nutra.quiet', true), '') <> 'on') -- histórico importado não mexe no estoque
  execute function private.orders_returned();

-- Conclusão da devolução: "voltou ao estoque" repõe o que faltar; descartado ou reenviado tira de novo o que tinha voltado
create or replace function private.returns_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record; num bigint;
begin
  if new.status <> 'closed' or old.status = 'closed' then return null; end if;
  if new.outcome = 'restocked' then
    perform private.restock_order(new.order_id, new.id);
  elsif new.outcome in ('discarded', 'resent') then
    select number into num from public.orders where id = new.order_id;
    for r in select m.product_id, sum(m.quantity)::int as qty from public.stock_movements m
              where m.order_id = new.order_id and m.kind = 'return' group by m.product_id having sum(m.quantity) > 0 loop
      perform private.stock_apply(new.organization_id, r.product_id, -r.qty, case when new.outcome = 'discarded' then 'loss' else 'sale' end, new.order_id, new.id, null,
        case when new.outcome = 'discarded' then 'Devolução descartada · pedido #' else 'Reenviado · pedido #' end || num);
    end loop;
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------
-- Funções que já existem: trocas pontuais. Se algum trecho não bater, nada muda.
-- ---------------------------------------------------------------------
do $mig$
declare r record; def text;
begin
  for r in select * from (values
    -- lucro: devolvido e voltando não serão pagos e não perdem o produto (a não ser que ele tenha sido descartado)
    ('private.profit_orders(uuid,date,date)', $q$x.logistics_status = 'returned' then x.received_cents$q$, $q$x.logistics_status in ('returning', 'returned', 'stolen') then x.received_cents$q$, 1),
    ('private.profit_orders(uuid,date,date)', $q$case when o.logistics_status = 'returned' then 0 else coalesce(i.cost, 0) end$q$,
      $q$case when o.logistics_status in ('returning', 'returned') and not exists (select 1 from public.order_returns rt
           where rt.order_id = o.id and rt.status = 'closed' and rt.outcome = 'discarded') then 0 else coalesce(i.cost, 0) end$q$, 1),
    ('public.profit_report(uuid,date,date)', $q$      'configured', to_jsonb($q$, $q$      -- base da frustração esperada: pedidos que ainda podem ser pagos ou perdidos
      'open', (select jsonb_build_object('orders', count(*), 'net', coalesce(sum(net - received), 0), 'product', coalesce(sum(product), 0), 'commission', coalesce(sum(commission), 0), 'tax', coalesce(sum(tax), 0))
                 from o where financial in ('to_receive', 'partially_received') and logistics not in ('returning', 'returned', 'stolen')),
      -- prejuízo de cada perda: o que se gastou no pedido e o cliente não pagou
      'losses', (select coalesce(jsonb_agg(to_jsonb(l) order by l.kind), '[]'::jsonb) from (
          select k as kind, count(*) as orders, sum(sold) as sold, sum(product) as product, sum(freight) as freight, sum(coalesce(handling, 0)) as handling,
                 sum(greatest(0, product + freight + coalesce(handling, 0) - received)) as loss, count(*) filter (where freight_state <> 'ok') as no_freight
            from (select o.*, case when logistics = 'stolen' then 'stolen' when logistics in ('returning', 'returned') then 'returned' when financial = 'frustrated' then 'unpaid' end as k from o) y
           where k is not null group by k) l),
      'configured', to_jsonb($q$, 1),
    ('public.dre(uuid,date,date)', $q$where logistics_status = 'returned' and financial_status not in$q$, $q$where logistics_status in ('returning', 'returned') and financial_status not in$q$, 1),
    ('public.dre(uuid,date,date)', $q$where o.logistics_status <> 'returned'),$q$, $q$where o.logistics_status not in ('returning', 'returned')
                          or exists (select 1 from public.order_returns rt where rt.order_id = o.id and rt.status = 'closed' and rt.outcome = 'discarded')),$q$, 1),
    ('public.logistics_summary(uuid,integer)', $q$logistics_status not in ('delivered', 'returned')$q$, $q$logistics_status not in ('delivered', 'returned', 'stolen')$q$, 1),
    ('public.logistics_summary(uuid,integer)', $q$('awaiting_shipment', 'delivered', 'returned')$q$, $q$('awaiting_shipment', 'delivered', 'returned', 'stolen')$q$, 1),
    ('private.orders_notify()', $q$when 'returned' then 'order.returned' end$q$, $q$when 'returned' then 'order.returned' when 'stolen' then 'order.stolen' end$q$, 1),
    ('private.order_notice(text,bigint,bigint,bigint,bigint,text,text,text,text)', $q$    when 'order.canceled' then$q$, $q$    when 'order.stolen' then
      title := 'Pedido #' || num || ' roubado ou extraviado · ' || private.brl(total);
      body := cust || coalesce(' · rastreio ' || tracking || coalesce(' (' || carrier || ')', ''), '') || ' · avise o cliente e cobre a transportadora';
    when 'order.canceled' then$q$, 1),
    ('public.log123_apply(uuid,jsonb)', $q$'delivered', 'returning', 'returned')$q$, $q$'delivered', 'returning', 'returned', 'stolen')$q$, 1),
    ('public.log123_import(uuid,jsonb,boolean)', $q$'delivered', 'returning', 'returned')$q$, $q$'delivered', 'returning', 'returned', 'stolen')$q$, 1)
  ) t(f, a, b, c) loop
    def := pg_get_functiondef(r.f::regprocedure);
    if (length(def) - length(replace(def, r.a, ''))) / length(r.a) <> r.c then raise exception 'trecho não encontrado em %: %', r.f, r.a; end if;
    execute replace(def, r.a, r.b);
  end loop;
end $mig$;
