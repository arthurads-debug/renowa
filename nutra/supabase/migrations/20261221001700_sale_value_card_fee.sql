-- =====================================================================
-- Valor da venda × taxa do parcelamento no cartão.
-- orders.total_cents = o que a empresa recebe (4 frascos R$ 488, 6 frascos R$ 688: o preço vem do kit cadastrado).
-- orders.card_fee_cents = o que o cliente paga a mais pelo parcelamento: aparece no pedido e não entra em nenhuma conta.
-- Cliente paga = total_cents + card_fee_cents.
-- =====================================================================
alter table public.orders add column card_fee_cents bigint not null default 0 check (card_fee_cents between 0 and 100000000);

-- Toda troca de valor fica guardada, com o valor de antes
create table public.order_value_changes (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  order_id uuid not null,
  old_total_cents bigint not null, new_total_cents bigint not null,
  old_card_fee_cents bigint not null, new_card_fee_cents bigint not null,
  reason text not null check (length(trim(reason)) between 3 and 255),
  actor_user_id uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete cascade
);
create index order_value_changes_order on public.order_value_changes (order_id, id desc);
alter table public.order_value_changes enable row level security;
create policy order_value_changes_select on public.order_value_changes for select to authenticated using (private.has_permission(organization_id, 'orders.read'));
revoke all on public.order_value_changes from anon, authenticated;
grant select on public.order_value_changes to authenticated;

-- ---------------------------------------------------------------------
-- Preço do kit cadastrado com exatamente os mesmos frascos do pedido (avulsos, kit ou oferta da 123log). Sem kit igual: null.
-- ---------------------------------------------------------------------
create or replace function private.order_table_price(p_org uuid, p_order uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  with units as (
    select coalesce(i.product_id, k.product_id) as pid, sum(case when i.product_id is not null then coalesce(i.kit_units, i.quantity) else i.quantity * k.quantity end)::bigint as n
      from public.order_items i left join public.kit_items k on k.kit_id = i.kit_id where i.order_id = p_order group by 1
  ), want as (select jsonb_object_agg(coalesce(pid::text, 'sem composição'), n) as c from units)
  select k.price_cents from public.kits k, want
   where k.organization_id = p_org and k.active and k.price_cents > 0
     and want.c = (select jsonb_object_agg(x.product_id::text, x.quantity::bigint) from public.kit_items x where x.kit_id = k.id)
   order by exists (select 1 from public.order_items i where i.order_id = p_order and i.kit_id = k.id) desc, k.created_at, k.id limit 1
$$;
revoke execute on function private.order_table_price(uuid, uuid) from public, anon, authenticated;

-- Reparte um valor pelos itens; devolve a soma deles (o unitário arredonda para cima: a sobra de centavos vira desconto)
create or replace function private.order_reprice(p_order uuid, p_goods bigint) returns bigint
language plpgsql security definer set search_path = '' as $$
declare lines bigint; cnt int; i int := 0; used bigint := 0; share bigint; unit bigint; sub bigint := 0; it record;
begin
  select coalesce(sum(total_cents), 0), count(*) into lines, cnt from public.order_items where order_id = p_order;
  for it in select id, quantity, total_cents from public.order_items where order_id = p_order order by total_cents, id loop
    i := i + 1;
    share := case when i = cnt then p_goods - used when lines > 0 then floor(p_goods::numeric * it.total_cents / lines) else p_goods / cnt end;
    used := used + share; unit := ceil(share::numeric / it.quantity);
    update public.order_items set unit_price_cents = unit, total_cents = unit * it.quantity where id = it.id;
    sub := sub + unit * it.quantity;
  end loop;
  return sub;
end $$;
revoke execute on function private.order_reprice(uuid, bigint) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Rascunho recém-lançado: o que passa do preço do kit vira taxa do cartão (p_extra_is_fee) ou só volta ao preço do kit
-- (frascos avulsos somados pela tabela). p_card_total: quanto o cliente paga no cartão, já com a taxa.
-- ---------------------------------------------------------------------
create or replace function public.order_settle_value(p_org uuid, p_order uuid, p_card_total bigint, p_extra_is_fee boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.orders; tbl bigint; goods bigint; charged bigint; sub bigint; sale bigint; fee bigint;
begin
  select * into o from public.orders where id = p_order and organization_id = p_org for update;
  if not (private.has_permission(p_org, 'orders.manage') or (private.has_permission(p_org, 'orders.create') and o.seller_user_id = auth.uid())) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if o.id is null then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  if o.commercial_status <> 'draft' then raise exception 'só dá para mudar o valor antes de confirmar' using errcode = '23514'; end if;
  if p_card_total is not null and p_card_total < o.total_cents then
    raise exception 'o total no cartão não pode ser menor que o valor da venda' using errcode = '23514';
  end if;
  tbl := private.order_table_price(p_org, p_order); goods := o.total_cents - o.shipping_cents; sale := o.total_cents; charged := o.total_cents;
  if tbl is not null and goods > tbl then
    sale := tbl + o.shipping_cents;
    if not p_extra_is_fee then charged := sale; end if;
  end if;
  charged := greatest(charged, coalesce(p_card_total, 0)); fee := charged - sale;
  if fee > 0 and o.payment_method is not null and o.payment_method <> 'card' then
    raise exception '%', case when sale < o.total_cents then 'esse kit vale ' || private.brl(sale) || ': valor maior só no cartão, como taxa do parcelamento'
      else 'taxa de parcelamento só existe no cartão' end using errcode = '23514';
  end if;
  if sale <> o.total_cents then
    sub := private.order_reprice(p_order, tbl);
    update public.orders set subtotal_cents = sub, discount_cents = sub - tbl, total_cents = sale, card_fee_cents = fee where id = p_order;
  elsif fee <> o.card_fee_cents then
    update public.orders set card_fee_cents = fee where id = p_order;
  end if;
end $$;
revoke execute on function public.order_settle_value(uuid, uuid, bigint, boolean) from public, anon;
grant execute on function public.order_settle_value(uuid, uuid, bigint, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Alterar o valor de um pedido (desconto, kit personalizado). Depois de confirmado, só a gestão; no rascunho, também quem vendeu.
-- O valor escrito aqui vale como está: nenhuma regra automática mexe nele depois.
-- ---------------------------------------------------------------------
create or replace function public.order_change_value(p_org uuid, p_order uuid, p_total bigint, p_card_fee bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.orders; r text := trim(coalesce(p_reason, '')); ship bigint; goods bigint; sub bigint;
begin
  select * into o from public.orders where id = p_order and organization_id = p_org for update;
  if not (private.has_permission(p_org, 'orders.manage')
          or (private.has_permission(p_org, 'orders.create') and o.seller_user_id = auth.uid() and o.commercial_status = 'draft')) then
    raise exception 'só a gestão muda o valor de um pedido confirmado' using errcode = '42501';
  end if;
  if o.id is null then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  if p_total is null or p_total <= 0 or p_total > 100000000 then raise exception 'informe o valor da venda' using errcode = '23514'; end if;
  if p_card_fee is null or p_card_fee < 0 or p_card_fee > 100000000 then raise exception 'taxa do cartão inválida' using errcode = '23514'; end if;
  if length(r) < 3 or length(r) > 255 then raise exception 'escreva o motivo (3 a 255 letras)' using errcode = '23514'; end if;
  if o.commercial_status = 'canceled' then raise exception 'o pedido está cancelado' using errcode = '23514'; end if;
  if o.financial_status in ('received', 'refunded') then raise exception 'o pedido já foi pago ou estornado: o valor não muda mais' using errcode = '23514'; end if;
  if p_total <= o.received_cents then raise exception 'o valor precisa ser maior que o já recebido (%)', private.brl(o.received_cents) using errcode = '23514'; end if;
  if exists (select 1 from public.invoices where order_id = p_order and status = 'issued') then
    raise exception 'o pedido já tem nota fiscal: cancele a nota antes de mudar o valor' using errcode = '23514';
  end if;
  if exists (select 1 from public.log123_shipments where order_id = p_order and status = 'sending') then
    raise exception 'o pedido está sendo enviado para a 123log agora: tente de novo em alguns minutos' using errcode = '23514';
  end if;
  if p_total = o.total_cents and p_card_fee = o.card_fee_cents then raise exception 'o valor já é esse' using errcode = '23514'; end if;

  if p_total <> o.total_cents then
    ship := case when p_total > o.shipping_cents then o.shipping_cents else 0 end; goods := p_total - ship;
    -- abaixo da soma dos itens é desconto; acima, o preço dos itens sobe
    sub := case when goods <= o.subtotal_cents then o.subtotal_cents else private.order_reprice(p_order, goods) end;
    update public.orders set subtotal_cents = sub, discount_cents = sub - goods, shipping_cents = ship, total_cents = p_total, card_fee_cents = p_card_fee where id = p_order;
  else
    update public.orders set card_fee_cents = p_card_fee where id = p_order;
  end if;
  insert into public.order_value_changes (organization_id, order_id, old_total_cents, new_total_cents, old_card_fee_cents, new_card_fee_cents, reason)
  values (p_org, p_order, o.total_cents, p_total, o.card_fee_cents, p_card_fee, r);
end $$;
revoke execute on function public.order_change_value(uuid, uuid, bigint, bigint, text) from public, anon;
grant execute on function public.order_change_value(uuid, uuid, bigint, bigint, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Pedido importado (123log ou AfterPay): o total de lá inclui a taxa. Separa quando a importação grava o total pela primeira vez,
-- antes de confirmar, para avisos, metas e relatórios já nascerem certos. Abaixo do preço do kit é desconto e fica como veio.
-- ---------------------------------------------------------------------
create or replace function private.orders_split_card_fee() returns trigger
language plpgsql security definer set search_path = '' as $$
declare tbl bigint; sub bigint;
begin
  tbl := private.order_table_price(new.organization_id, new.id);
  if tbl is null or new.total_cents <= tbl then return new; end if;
  sub := private.order_reprice(new.id, tbl);
  new.card_fee_cents := new.total_cents - tbl;
  new.subtotal_cents := sub; new.discount_cents := sub - tbl; new.shipping_cents := 0; new.total_cents := tbl;
  return new;
end $$;
create trigger orders_split_card_fee before update of total_cents on public.orders for each row
  when (new.external_source is not null and old.total_cents = 0 and new.total_cents > 0) execute function private.orders_split_card_fee();

-- ---------------------------------------------------------------------
-- Para a 123log continua indo o que o cliente paga (venda + taxa), como antes: é o valor cobrado dele.
-- ---------------------------------------------------------------------
create or replace function private.log123_lines(p_org uuid, p_order uuid) returns table (code text, name text, quantity int, total_cents bigint)
language sql stable security definer set search_path = '' as $$
  with raw as (
    select m.offer_code as code, i.description as name, i.quantity::int as quantity, i.total_cents::numeric as weight, i.id, null::uuid as part
      from public.order_items i left join public.log123_items m on m.organization_id = p_org and (m.product_id = i.product_id or m.kit_id = i.kit_id)
     where i.order_id = p_order and (i.product_id is not null or m.offer_code is not null)
    union all
    select m.offer_code, p.name, (i.quantity * k.quantity)::int, i.total_cents::numeric * k.quantity / sum(k.quantity) over (partition by i.id), i.id, k.product_id
      from public.order_items i join public.kit_items k on k.kit_id = i.kit_id join public.products p on p.id = k.product_id
      left join public.log123_items m on m.organization_id = p_org and m.product_id = k.product_id
     where i.order_id = p_order and not exists (select 1 from public.log123_items x where x.organization_id = p_org and x.kit_id = i.kit_id)
  ), grouped as (
    select r.code, min(r.name) as name, sum(r.quantity)::int as quantity, sum(r.weight) as weight, min(r.id::text || coalesce(r.part::text, '')) as k
      from raw r group by r.code, case when r.code is null then r.name end
  ), split as (
    select g.*, sum(g.weight) over (order by g.k) as upto, sum(g.weight) over () as whole, row_number() over (order by g.k) as rn, count(*) over () as n, o.total_cents + o.card_fee_cents as t
      from grouped g cross join (select total_cents, card_fee_cents from public.orders where id = p_order) o
  )
  -- diferença entre acumulados arredondados: nenhum centavo some nem sobra
  select s.code, s.name, s.quantity,
         (case when s.whole > 0 then round(s.t * s.upto / s.whole) - round(s.t * (s.upto - s.weight) / s.whole) else case when s.rn = s.n then s.t else 0 end end)::bigint
    from split s order by s.rn;
$$;

create or replace function public.log123_claim(p_org uuid, p_limit int) returns setof jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.log123_shipments; o public.orders; c public.customers; doc text; prob text; nkey text; kind text; pay boolean;
begin
  perform private.log123_service();
  select after_pay into pay from private.log123_links where organization_id = p_org;
  for s in select * from public.log123_shipments where organization_id = p_org and closed_at is null and next_at <= now()
            and status in ('queued', 'sending', 'suspending', 'sent')
            order by case status when 'suspending' then 0 when 'queued' then 1 when 'sending' then 1 else 2 end, next_at
            limit p_limit for update skip locked loop
    select * into o from public.orders where id = s.order_id;
    nkey := null;
    if s.status in ('queued', 'sending') then
      kind := 'send';
      -- confere de novo só antes da primeira tentativa: depois dela o pedido pode já estar lá
      if s.attempts = 0 then
        prob := private.log123_problem(p_org, s.order_id);
        if prob is not null then
          update public.log123_shipments set status = 'error', message = prob where id = s.id;
          perform private.log123_warn(s.id);
          continue;
        end if;
      end if;
      update public.log123_shipments set status = 'sending', attempts = attempts + 1, next_at = now() + interval '5 minutes' where id = s.id;
    elsif s.status = 'suspending' then
      kind := 'suspend';
      update public.log123_shipments set attempts = attempts + 1, next_at = now() + interval '5 minutes' where id = s.id;
    else
      kind := 'check';
      update public.log123_shipments set next_at = now() + interval '5 minutes' where id = s.id;
    end if;
    select access_key into nkey from public.invoices where order_id = s.order_id and status = 'issued' and access_key is not null;
    if kind <> 'send' then
      return next jsonb_build_object('id', s.id, 'kind', kind, 'number', s.remote_number, 'reason', s.suspend_reason, 'attempts', s.attempts,
        'nfe', case when kind = 'check' and nkey is not null and s.nfe_key is null and s.nfe_next_at <= now() then nkey end);
      continue;
    end if;
    select * into c from public.customers where id = o.customer_id;
    select cpf into doc from public.customer_private where customer_id = o.customer_id;
    return next jsonb_build_object('id', s.id, 'kind', kind, 'number', s.remote_number, 'attempts', s.attempts + 1, 'nfe', nkey,
      'after_pay', pay and o.received_cents < o.total_cents, 'total_cents', o.total_cents + o.card_fee_cents, 'address', o.shipping_address,
      'customer', jsonb_build_object('name', c.name, 'phone', c.phone, 'email', c.email, 'cpf', doc),
      'items', (select jsonb_agg(jsonb_build_object('code', l.code, 'name', l.name, 'quantity', l.quantity, 'total_cents', l.total_cents)) from private.log123_lines(p_org, o.id) l));
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Pedidos já feitos: separa a taxa. Comissão, metas, a receber e relatórios são calculados destes campos, então se corrigem juntos.
-- Pedido com pagamento já registrado fica de fora (nenhum na data desta migration).
-- ---------------------------------------------------------------------
do $$
declare o record; tbl bigint; sub bigint;
begin
  for o in select x.* from public.orders x join public.organizations g on g.id = x.organization_id
            where not g.is_demo and x.commercial_status <> 'canceled' and x.received_cents = 0 and x.financial_status = 'to_receive'
              and (x.payment_method is null or x.payment_method = 'card') order by x.number for update of x loop
    tbl := private.order_table_price(o.organization_id, o.id);
    if tbl is null or o.total_cents - o.shipping_cents <= tbl then continue; end if;
    sub := private.order_reprice(o.id, tbl);
    update public.orders set subtotal_cents = sub, discount_cents = sub - tbl, total_cents = tbl + o.shipping_cents,
           card_fee_cents = o.total_cents - o.shipping_cents - tbl where id = o.id;
    insert into public.order_value_changes (organization_id, order_id, old_total_cents, new_total_cents, old_card_fee_cents, new_card_fee_cents, reason, actor_user_id)
    values (o.organization_id, o.id, o.total_cents, tbl + o.shipping_cents, 0, o.total_cents - o.shipping_cents - tbl, 'Taxa do parcelamento separada do valor da venda', null);
  end loop;
end $$;
