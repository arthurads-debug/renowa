-- =====================================================================
-- 123log, segunda parte: os pedidos lançados direto no painel deles entram no Nutra, o estoque de lá vira o
-- saldo do Nutra e a situação de todos os envios é conferida a cada 5 minutos pela listagem.
-- - Pedido vindo de lá: orders.external_source = '123log', external_code = número deles; ganha um envio já "sent",
--   então rastreio, entrega, nota fiscal e cancelamento seguem o mesmo caminho dos pedidos enviados pelo Nutra.
-- - Pedido enviado pelo Nutra (NUTRA-...) nunca volta como pedido novo.
-- - Pagamento: a API não informa. O pedido entra "a receber".
-- - Estoque: a 123log já desconta o pedido ao separar; o que ainda não foi descontado lá é abatido aqui.
-- =====================================================================

alter table public.orders drop constraint orders_external_source_check;
alter table public.orders add constraint orders_external_source_check check (external_source is null or external_source in ('afterpay', '123log'));
alter table public.orders drop constraint orders_external_code_check;
alter table public.orders add constraint orders_external_code_check check (external_code is null or external_code ~ '^[A-Z0-9][A-Z0-9-]{2,40}$'
  or (external_source = '123log' and external_code ~ '^[A-Za-z0-9][A-Za-z0-9 ._#/-]{2,59}$'));

alter table private.log123_links add column orders_at timestamptz, add column history_done_at timestamptz,
  add column import_issue text check (import_issue is null or length(import_issue) <= 300);
-- Oferta com um único produto de estoque: quantas unidades dele saem por unidade vendida
alter table public.log123_offers add column stock_code text check (stock_code is null or length(stock_code) <= 255),
  add column stock_units int check (stock_units is null or stock_units between 1 and 10000),
  -- a quantidade enviada no pedido é a de unidades do produto (oferta "integration")
  add column per_unit boolean not null default false;
alter table public.log123_shipments add column last_event jsonb;

-- ---------------------------------------------------------------------
-- Estoque
-- ---------------------------------------------------------------------
create or replace function private.log123_stock_map(p_org uuid) returns table (product_id uuid, available int)
language sql stable security definer set search_path = '' as $$
  select m.product_id, floor(s.quantity::numeric / f.stock_units)::int
    from public.log123_items m
    join public.log123_offers f on f.organization_id = m.organization_id and f.code = m.offer_code and f.stock_units is not null
    join public.log123_stock s on s.organization_id = m.organization_id and s.code = f.stock_code
   where m.organization_id = p_org and m.product_id is not null;
$$;

create or replace function private.log123_stock_sync(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r record; cur int; target int; wait int;
begin
  for r in select * from private.log123_stock_map(p_org) loop
    -- vendido e ainda não descontado na 123log (não enviado, ou enviado e ainda não separado)
    select coalesce(sum(q.qty), 0)::int into wait
      from public.orders o
      left join public.log123_shipments s on s.order_id = o.id
      cross join lateral private.order_product_qty(o.id) q
     where o.organization_id = p_org and o.commercial_status = 'confirmed' and o.logistics_status = 'awaiting_shipment' and q.product_id = r.product_id
       and (s.id is null and o.external_source is null or s.status in ('queued', 'sending', 'error')
         or s.status = 'sent' and coalesce(s.remote_status, 'pending') in ('draft', 'awaiting_approval', 'validation_error', 'pending', 'in_delay', 'processing'));
    target := greatest(0, r.available - wait);
    select quantity into cur from public.stock_items where product_id = r.product_id for update;
    if cur is null then
      insert into public.stock_items (organization_id, product_id, quantity, counted_at) values (p_org, r.product_id, target, now()) on conflict (product_id) do nothing;
      insert into public.stock_movements (organization_id, product_id, kind, quantity, balance_after, note)
      values (p_org, r.product_id, 'count', target, target, 'Saldo lido da 123log');
    else
      if cur <> target then
        perform private.stock_apply(p_org, r.product_id, target - cur, 'adjustment', null, null, null, 'Saldo lido da 123log');
      end if;
      update public.stock_items set counted_at = now() where product_id = r.product_id;
    end if;
  end loop;
end $$;

create or replace function public.log123_status(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare l private.log123_links;
begin
  if not (private.has_permission(p_org, 'integrations.read') or private.has_permission(p_org, 'orders.read')) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  select * into l from private.log123_links where organization_id = p_org;
  return jsonb_build_object('has_token', l.token_id is not null, 'after_pay', coalesce(l.after_pay, false), 'auto_send', coalesce(l.auto_send, false),
    'last_ok_at', l.last_ok_at, 'last_error', l.last_error, 'catalog_at', l.catalog_at, 'orders_at', l.orders_at, 'history_done', l.history_done_at is not null, 'import_issue', l.import_issue,
    'imported', (select count(*) from public.orders where organization_id = p_org and external_source = '123log'),
    'stock_products', (select coalesce(jsonb_agg(x.product_id), '[]'::jsonb) from private.log123_stock_map(p_org) x),
    'open', (select count(*) from public.log123_shipments where organization_id = p_org and status = 'sent' and closed_at is null),
    'queued', (select count(*) from public.log123_shipments where organization_id = p_org and status in ('queued', 'sending')),
    'errors', (select count(*) from public.log123_shipments where organization_id = p_org and (status = 'error' or remote_status = 'validation_error')));
end $$;

create or replace function public.log123_map(p_org uuid, p_product uuid, p_kit uuid, p_code text) returns void
language plpgsql security definer set search_path = '' as $$
declare c text := nullif(trim(coalesce(p_code, '')), '');
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if (p_product is null) = (p_kit is null) then raise exception 'produto inválido' using errcode = '23514'; end if;
  if c is not null and not exists (select 1 from public.log123_offers where organization_id = p_org and code = c) then
    raise exception 'essa oferta não existe na 123log' using errcode = '23514';
  end if;
  if p_kit is not null and exists (select 1 from public.log123_offers where organization_id = p_org and code = c and per_unit) then
    raise exception 'essa oferta conta por unidade: ligue só o produto, e o kit vai com a quantidade certa' using errcode = '23514';
  end if;
  delete from public.log123_items where organization_id = p_org and (product_id = p_product or kit_id = p_kit);
  if c is not null then
    insert into public.log123_items (organization_id, product_id, kit_id, offer_code) values (p_org, p_product, p_kit, c);
  end if;
  perform private.log123_stock_sync(p_org);
end $$;

-- Linhas do pedido como a 123log entende. Kit com oferta própria vai como está; kit sem oferta vai pelos produtos dele, com a
-- quantidade multiplicada (a oferta do produto é por unidade). O total do pedido é repartido: a soma das linhas é o valor cobrado.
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
    select g.*, sum(g.weight) over (order by g.k) as upto, sum(g.weight) over () as whole, row_number() over (order by g.k) as rn, count(*) over () as n, o.total_cents as t
      from grouped g cross join (select total_cents from public.orders where id = p_order) o
  )
  -- diferença entre acumulados arredondados: nenhum centavo some nem sobra
  select s.code, s.name, s.quantity,
         (case when s.whole > 0 then round(s.t * s.upto / s.whole) - round(s.t * (s.upto - s.weight) / s.whole) else case when s.rn = s.n then s.t else 0 end end)::bigint
    from split s order by s.rn;
$$;

create or replace function private.log123_problem(p_org uuid, p_order uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare o public.orders; a jsonb; faltam text;
begin
  select * into o from public.orders where id = p_order and organization_id = p_org;
  if o.id is null then return 'pedido não encontrado'; end if;
  if o.external_source = '123log' then return 'esse pedido já nasceu na 123log'; end if;
  if o.external_source is not null then return 'pedido da AfterPay: a entrega já é cuidada por lá'; end if;
  if o.commercial_status <> 'confirmed' then return 'confirme o pedido antes de enviar'; end if;
  if o.logistics_status <> 'awaiting_shipment' then return 'esse pedido já saiu de "Aguardando envio"'; end if;
  a := coalesce(o.shipping_address, '{}'::jsonb);
  if coalesce(a ->> 'street', '') = '' or coalesce(a ->> 'number', '') = '' or coalesce(a ->> 'district', '') = '' or coalesce(a ->> 'city', '') = ''
     or coalesce(a ->> 'state', '') !~ '^[A-Za-z]{2}$' or regexp_replace(coalesce(a ->> 'zip', ''), '\D', '', 'g') !~ '^[0-9]{8}$' then
    return 'falta o endereço completo de entrega (CEP, rua, número, bairro, cidade e UF)';
  end if;
  if not exists (select 1 from public.order_items where order_id = o.id) then return 'pedido sem itens'; end if;
  select string_agg(distinct l.name, ', ') into faltam from private.log123_lines(p_org, o.id) l where l.code is null;
  if faltam is not null then return left('ligue o produto a uma oferta da 123log em Integrações › 123log: ' || faltam, 400); end if;
  return null;
end $$;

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
      'after_pay', pay and o.received_cents < o.total_cents, 'total_cents', o.total_cents, 'address', o.shipping_address,
      'customer', jsonb_build_object('name', c.name, 'phone', c.phone, 'email', c.email, 'cpf', doc),
      'items', (select jsonb_agg(jsonb_build_object('code', l.code, 'name', l.name, 'quantity', l.quantity, 'total_cents', l.total_cents)) from private.log123_lines(p_org, o.id) l));
  end loop;
end $$;

create or replace function public.log123_catalog_save(p_org uuid, p_offers jsonb, p_stock jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.log123_service();
  if not exists (select 1 from private.log123_links where organization_id = p_org for update) then return; end if;
  delete from public.log123_offers where organization_id = p_org;
  insert into public.log123_offers (organization_id, code, name, price_cents, contents, stock_code, stock_units, per_unit)
  select distinct on (x ->> 'code') p_org, x ->> 'code', left(x ->> 'name', 255), coalesce((x ->> 'price_cents')::bigint, 0), left(x ->> 'contents', 500),
         left(x ->> 'stock_code', 255), (x ->> 'stock_units')::int, coalesce((x ->> 'per_unit')::boolean, false)
    from jsonb_array_elements(p_offers) x where length(x ->> 'code') between 1 and 100 and coalesce(x ->> 'name', '') <> '';
  delete from public.log123_stock where organization_id = p_org;
  insert into public.log123_stock (organization_id, code, name, quantity)
  select distinct on (x ->> 'code') p_org, x ->> 'code', left(x ->> 'name', 255), (x ->> 'quantity')::int
    from jsonb_array_elements(p_stock) x where length(x ->> 'code') between 1 and 255 and coalesce(x ->> 'name', '') <> '';
  update private.log123_links set catalog_at = now() where organization_id = p_org;
  perform private.log123_stock_sync(p_org);
end $$;

-- ---------------------------------------------------------------------
-- Somente serviço: leitura dos pedidos de lá
-- ---------------------------------------------------------------------
drop function public.log123_targets();
create or replace function public.log123_targets() returns table (organization_id uuid, token text, catalog_due boolean, history boolean)
language plpgsql security definer set search_path = '' as $$
begin
  perform private.log123_service();
  return query select l.organization_id, d.decrypted_secret::text, (l.catalog_at is null or l.catalog_at < now() - interval '5 minutes' or l.history_done_at is null), l.history_done_at is null
    from private.log123_links l join vault.decrypted_secrets d on d.id = l.token_id
    join public.organizations g on g.id = l.organization_id where not g.is_demo;
end $$;

-- Números que o Nutra ainda não tem
create or replace function public.log123_unknown(p_org uuid, p_numbers text[]) returns setof text
language plpgsql security definer set search_path = '' as $$
begin
  perform private.log123_service();
  return query select distinct n from unnest(p_numbers) n
   where n !~ '^NUTRA-' and not exists (select 1 from public.log123_shipments s where s.organization_id = p_org and s.remote_number = n);
end $$;

create or replace function public.log123_orders_done(p_org uuid, p_history boolean, p_issue text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.log123_service();
  update private.log123_links set orders_at = now(), history_done_at = case when p_history then coalesce(history_done_at, now()) else history_done_at end,
         import_issue = left(p_issue, 300) where organization_id = p_org;
end $$;

create or replace function public.log123_apply(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.log123_shipments; o public.orders; st text := left(p ->> 'status', 40); code text; ekey text; d text; tz text; at timestamptz; problem text; tgt text := p ->> 'target'; ls text;
begin
  perform private.log123_service();
  select * into s from public.log123_shipments where id = p_id for update;
  if s.id is null or s.status <> 'sent' then return; end if;
  select * into o from public.orders where id = s.order_id for update;
  -- pedido nascido na 123log: sai do rascunho quando aprovado lá e é cancelado junto
  if o.external_source = '123log' then
    if st = 'cancelled' and o.commercial_status <> 'canceled' then
      -- fecha o envio antes: o gatilho do pedido cancelado não deve pedir a suspensão de volta
      update public.log123_shipments set status = 'canceled', remote_status = st, message = null, checked_at = now(), closed_at = now() where id = p_id;
      update public.orders set commercial_status = 'canceled', canceled_at = now(), external_status = st where id = o.id;
      insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note, actor_user_id)
      values (o.organization_id, o.id, 'commercial', o.commercial_status, 'canceled', '123log: pedido cancelado', null);
      return;
    elsif o.commercial_status = 'draft' and st not in ('draft', 'awaiting_approval', 'sample', 'suspended', 'cancelled') then
      update public.orders set commercial_status = 'confirmed', confirmed_at = now() where id = o.id;
      insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note, actor_user_id)
      values (o.organization_id, o.id, 'commercial', 'draft', 'confirmed', '123log: pedido aprovado', null);
    end if;
    update public.orders set external_status = st where id = o.id and external_status is distinct from st;
  end if;
  code := upper(trim(coalesce(p ->> 'tracking_code', '')));
  update public.orders set tracking_code = case when code ~ '^[A-Z0-9-]{4,40}$' then code else tracking_code end,
         carrier = case when length(trim(coalesce(p ->> 'carrier', ''))) between 2 and 60 then trim(p ->> 'carrier') else carrier end
   where id = s.order_id and ((code ~ '^[A-Z0-9-]{4,40}$' and tracking_code is distinct from code)
     or (length(trim(coalesce(p ->> 'carrier', ''))) between 2 and 60 and carrier is distinct from trim(p ->> 'carrier')));

  d := left(trim(coalesce(p ->> 'event', '')), 300);
  if length(d) >= 2 then
    ekey := md5(coalesce(p ->> 'event_date', '') || '|' || coalesce(p ->> 'event_code', '') || '|' || d);
    if ekey is distinct from s.last_event_key then
      tz := private.org_tz(s.organization_id);
      at := now();
      if p ->> 'event_date' ~ '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$' then
        begin at := least((p ->> 'event_date')::timestamp at time zone tz, now()); exception when others then at := now(); end;
      end if;
      insert into public.tracking_events (organization_id, order_id, description, location, source, occurred_at, created_by)
      values (s.organization_id, s.order_id, d, nullif(left(trim(coalesce(p ->> 'location', '')), 120), ''), '123log', at, null);
      update public.orders set last_tracking_at = greatest(coalesce(last_tracking_at, at), at) where id = s.order_id;
    end if;
  end if;
  if tgt in ('posted', 'in_transit', 'out_for_delivery', 'awaiting_pickup', 'delivered', 'returning', 'returned')
     and (ekey is distinct from s.last_event_key or st is distinct from s.remote_status) then
    perform private.log123_move(s.organization_id, s.order_id, tgt, '123log: ' || coalesce(nullif(d, ''), st));
  end if;

  problem := left(nullif(trim(coalesce(p ->> 'problem', '')), ''), 500);
  select logistics_status into ls from public.orders where id = s.order_id;
  update public.log123_shipments set remote_status = st, last_event_key = coalesce(ekey, last_event_key),
    last_event = case when ekey is not null then jsonb_build_object('type', left(p ->> 'event_type', 60), 'code', left(p ->> 'event_code', 60), 'description', d, 'date', left(p ->> 'event_date', 30)) else last_event end, checked_at = now(),
    message = case when problem is not null then problem when message like 'Nota fiscal:%' or message like 'Não foi possível cancelar:%' then message end,
    next_at = now() + interval '30 minutes',
    closed_at = case when ls in ('delivered', 'returned') or st in ('cancelled', 'returned')
      or sent_at < now() - interval '120 days' then now() end
   where id = p_id;
  if problem is not null and problem is distinct from s.message then perform private.log123_warn(p_id); end if;
end $$;

-- Uma página da listagem: atualiza os envios em andamento que aparecem nela
create or replace function public.log123_apply_list(p_org uuid, p_list jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  perform private.log123_service();
  for r in select s.id, s.next_at, x.v from jsonb_array_elements(p_list) x(v)
            join public.log123_shipments s on s.organization_id = p_org and s.remote_number = x.v ->> 'number'
           where s.status = 'sent' and s.closed_at is null order by s.id loop
    perform public.log123_apply(r.id, r.v);
    -- nota a informar: quem faz isso é a consulta individual, então a listagem não a adia
    update public.log123_shipments s set next_at = r.next_at where s.id = r.id and s.nfe_key is null and s.closed_at is null
       and exists (select 1 from public.invoices i where i.order_id = s.order_id and i.status = 'issued' and i.access_key is not null);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Traz um pedido criado na 123log. p = detalhe já lido: number, date, status, target, total_cents, customer{}, address{}, items[], ...
-- p_quiet: carga do histórico (sem avisos nem baixa de estoque).
create or replace function public.log123_import(p_org uuid, p jsonb, p_quiet boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare
  num text := trim(coalesce(p ->> 'number', '')); st text := left(p ->> 'status', 40); tgt text := p ->> 'target';
  cu jsonb := coalesce(p -> 'customer', '{}'::jsonb); ad jsonb := coalesce(p -> 'address', '{}'::jsonb);
  at timestamptz;
  evat timestamptz; com text; lg text; nm text; ph text; doc text; mail text; cid uuid; addr jsonb; o public.orders; sid uuid;
  it jsonb; pid uuid; kid uuid; code text; iname text; qty int; unit bigint; share bigint; lines bigint; cnt int; sub bigint := 0; total bigint;
begin
  perform private.log123_service();
  if num !~ '^[A-Za-z0-9][A-Za-z0-9 ._#/-]{2,59}$' or num ~ '^NUTRA-' then return 'número não aceito'; end if;
  if st is null or st = 'sample' then return 'ignorado'; end if;
  -- data sem fuso é a hora local da organização
  at := case when p ->> 'date' is null then now() when p ->> 'date' ~ '(Z|[+-]\d{2}:?\d{2})$' then (p ->> 'date')::timestamptz
             else (p ->> 'date')::timestamp at time zone private.org_tz(p_org) end;
  at := least(at, now());
  if not exists (select 1 from private.log123_links where organization_id = p_org for update) then return 'desconectada'; end if;
  if exists (select 1 from public.log123_shipments where organization_id = p_org and remote_number = num) then return 'já existe'; end if;

  com := case when st = 'cancelled' then 'canceled' when st in ('draft', 'awaiting_approval') then 'draft' else 'confirmed' end;
  lg := case when com = 'confirmed' and tgt in ('posted', 'in_transit', 'out_for_delivery', 'awaiting_pickup', 'delivered', 'returning', 'returned') then tgt else 'awaiting_shipment' end;
  evat := at;
  if p ->> 'event_date' ~ '^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$' then
    begin evat := greatest(at, least((p ->> 'event_date')::timestamp at time zone private.org_tz(p_org), now())); exception when others then evat := at; end;
  end if;

  -- Cliente: pelo telefone ou CPF (o e-mail da 123log pode ser genérico e não serve para juntar pessoas)
  nm := left(trim(coalesce(cu ->> 'name', '')), 160); if length(nm) < 2 then nm := 'Cliente ' || num; end if;
  ph := regexp_replace(coalesce(cu ->> 'phone', ''), '[^0-9]', '', 'g');
  ph := case when length(ph) in (10, 11) then '+55' || ph when length(ph) in (12, 13) and ph like '55%' then '+' || ph end;
  doc := regexp_replace(coalesce(cu ->> 'cpf', ''), '[^0-9]', '', 'g'); if length(doc) <> 11 then doc := null; end if;
  mail := lower(nullif(trim(cu ->> 'email'), ''));
  if length(mail) > 254 or mail !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then mail := null; end if;
  if ph is not null then select id into cid from public.customers where organization_id = p_org and phone = ph; end if;
  if cid is null and doc is not null then select customer_id into cid from public.customer_private where organization_id = p_org and cpf = doc limit 1; end if;
  if cid is null then
    insert into public.customers (organization_id, name, phone, email, tags, created_by) values (p_org, nm, ph, mail, array['123log'], null) returning id into cid;
  end if;
  if doc is not null then insert into public.customer_private (customer_id, organization_id, cpf) values (cid, p_org, doc) on conflict do nothing; end if;
  addr := jsonb_strip_nulls(jsonb_build_object('zip', nullif(left(regexp_replace(coalesce(ad ->> 'zip', ''), '[^0-9]', '', 'g'), 8), ''),
    'street', left(nullif(trim(ad ->> 'street'), ''), 200), 'number', left(nullif(trim(ad ->> 'number'), ''), 20),
    'complement', left(nullif(trim(ad ->> 'complement'), ''), 120), 'district', left(nullif(trim(ad ->> 'district'), ''), 120),
    'city', left(nullif(trim(ad ->> 'city'), ''), 120), 'state', left(nullif(upper(trim(ad ->> 'state')), ''), 2)));

  perform set_config('nutra.quiet', case when p_quiet then 'on' else 'off' end, true);
  insert into public.orders (organization_id, number, customer_id, seller_user_id, subtotal_cents, discount_cents, shipping_cents, total_cents,
                             shipping_address, notes, created_by, created_at, external_source, external_code, external_status)
  values (p_org, private.next_number(p_org, 'order'), cid, null, 0, 0, 0, 0, addr, 'Pedido lançado na 123log (' || num || ')', null, at, '123log', num, st)
  returning * into o;

  -- Itens: o valor que vale é o total do pedido, repartido pelas linhas
  total := greatest(0, coalesce((p ->> 'total_cents')::bigint, 0));
  select coalesce(sum(greatest(0, (x ->> 'total_cents')::bigint)), 0), count(*) into lines, cnt from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) x;
  for it in select * from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) loop
    code := left(trim(coalesce(it ->> 'code', '')), 100); iname := left(coalesce(nullif(trim(it ->> 'name'), ''), code), 160);
    pid := null; kid := null;
    select product_id, kit_id into pid, kid from public.log123_items where organization_id = p_org and offer_code = code order by product_id nulls last limit 1;
    -- a 123log pode devolver o código do produto de estoque em vez do código da oferta
    if pid is null and kid is null then
      select m.product_id into pid from public.log123_items m join public.log123_offers f on f.organization_id = m.organization_id and f.code = m.offer_code
       where m.organization_id = p_org and m.product_id is not null and f.stock_code = it ->> 'code' limit 1;
    end if;
    if pid is null and kid is null then select id into pid from public.products where organization_id = p_org and (sku = code or lower(name) = lower(iname)) order by created_at limit 1; end if;
    if pid is null and kid is null then
      insert into public.products (organization_id, sku, name, price_cents, active)
      values (p_org, case when code ~ '^[A-Za-z0-9._-]{1,40}$' then code else 'L123-' || substr(md5(code || iname), 1, 10) end,
              case when length(iname) >= 2 then iname else 'Produto da 123log' end, 0, true)
      on conflict (organization_id, sku) do update set name = public.products.name returning id into pid;
      if exists (select 1 from public.log123_offers where organization_id = p_org and log123_offers.code = it ->> 'code') then
        insert into public.log123_items (organization_id, product_id, offer_code) values (p_org, pid, code) on conflict do nothing;
      end if;
    end if;
    qty := greatest(1, least(1000, coalesce((it ->> 'quantity')::int, 1)));
    share := case when lines > 0 then round(total::numeric * greatest(0, (it ->> 'total_cents')::bigint) / lines) else total / greatest(cnt, 1) end;
    unit := ceil(share::numeric / qty);
    insert into public.order_items (organization_id, order_id, product_id, kit_id, description, quantity, unit_price_cents, total_cents)
    values (p_org, o.id, pid, kid, case when length(iname) > 0 then iname else 'Item da 123log' end, qty, unit, qty * unit);
    sub := sub + qty * unit;
  end loop;
  update public.orders set subtotal_cents = sub, discount_cents = greatest(0, sub - total), shipping_cents = greatest(0, total - sub), total_cents = total where id = o.id;

  -- O envio já existe lá; daqui em diante a listagem e a consulta cuidam dele
  insert into public.log123_shipments (organization_id, order_id, remote_number, status, remote_status, sent_at, requested_by, closed_at)
  values (p_org, o.id, num, case when com = 'canceled' then 'canceled' else 'sent' end, null, at, null, case when com = 'canceled' then now() end) returning id into sid;

  if com = 'confirmed' then
    update public.orders set commercial_status = 'confirmed', confirmed_at = at where id = o.id;
    insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note, actor_user_id, occurred_at)
    values (p_org, o.id, 'commercial', 'draft', 'confirmed', 'Pedido lançado na 123log', null, at);
    if lg <> 'awaiting_shipment' then
      update public.orders set logistics_status = lg, posted_at = coalesce(posted_at, evat), delivered_at = case when lg = 'delivered' then evat else delivered_at end where id = o.id;
      insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note, actor_user_id, occurred_at)
      values (p_org, o.id, 'logistics', 'awaiting_shipment', lg, '123log: ' || left(coalesce(nullif(p ->> 'event', ''), st), 280), null, evat);
    end if;
    perform public.log123_apply(sid, p);
  elsif com = 'canceled' then
    update public.orders set commercial_status = 'canceled', canceled_at = at where id = o.id;
    insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note, actor_user_id, occurred_at)
    values (p_org, o.id, 'commercial', 'draft', 'canceled', '123log: pedido cancelado', null, at);
  else
    update public.log123_shipments set remote_status = st, checked_at = now() where id = sid;
  end if;
  perform set_config('nutra.quiet', 'off', true);
  return 'importado';
end $$;

do $$
declare f text;
begin
  foreach f in array array['log123_targets()', 'log123_unknown(uuid, text[])', 'log123_orders_done(uuid, boolean, text)', 'log123_apply_list(uuid, jsonb)',
      'log123_import(uuid, jsonb, boolean)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['log123_stock_map(uuid)', 'log123_stock_sync(uuid)', 'log123_lines(uuid, uuid)'] loop
    execute format('revoke execute on function private.%s from public, anon, authenticated', f);
    execute format('grant execute on function private.%s to service_role', f);
  end loop;
end $$;
