-- =====================================================================
-- Nutra · Organização de demonstração
-- Pedido do usuário (03/12/2026): ver o sistema "como se a operação já estivesse rodando".
-- Os dados fictícios ficam SÓ em uma organização marcada is_demo, separada das reais,
-- com faixa "Dados de demonstração" em todas as telas e botão para apagá-la por inteiro.
-- Nenhum dado fictício entra em organização real.
-- =====================================================================

alter table public.organizations add column is_demo boolean not null default false;

-- is_demo é imutável (só nasce pela função de demonstração)
create or replace function private.organizations_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.is_demo is distinct from old.is_demo then
    raise exception 'não é permitido mudar o tipo da organização' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger organizations_guard before update on public.organizations
  for each row execute function private.organizations_guard();

-- Remoção em andamento de uma organização de demonstração (variável local da transação,
-- definida só por public.delete_demo_organization; vale apenas para organizações is_demo).
create or replace function private.purging(org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(current_setting('nutra.demo_purge', true), '') = org::text
     and exists (select 1 from public.organizations where id = org and is_demo);
$$;

create or replace function private.orders_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' and not private.purging(old.organization_id) then
    raise exception 'pedidos não são apagados; cancele o pedido' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

create or replace function private.commission_versions_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' and private.purging(old.organization_id) then return old; end if;
  raise exception 'registro imutável: crie uma nova versão' using errcode = '42501';
end $$;
drop trigger commission_versions_immutable on public.commission_plan_versions;
create trigger commission_versions_immutable before update or delete on public.commission_plan_versions
  for each row execute function private.commission_versions_guard();

-- Guarda dos vínculos: igual à da migration de convites + remoção da demonstração.
create or replace function private.guard_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  actor_rank smallint;
  target_rank smallint;
  old_rank smallint;
  owners int;
begin
  if tg_op = 'DELETE' and private.purging(old.organization_id) then return old; end if;

  if tg_op in ('UPDATE', 'DELETE') and old.role_key = 'owner' and old.status = 'active' then
    select count(*) into owners from public.memberships
     where organization_id = old.organization_id and role_key = 'owner' and status = 'active' and id <> old.id;
    if owners = 0 and (tg_op = 'DELETE' or new.role_key <> 'owner' or new.status <> 'active') then
      raise exception 'a organização precisa de ao menos um proprietário ativo' using errcode = '42501';
    end if;
  end if;

  if auth.uid() is null then return coalesce(new, old); end if;

  if tg_op = 'INSERT' and new.user_id = auth.uid() and exists (
       select 1 from public.invitations i
        where i.organization_id = new.organization_id and i.role_key = new.role_key
          and i.accepted_by = auth.uid() and i.accepted_at = now()) then
    return new;
  end if;

  if tg_op = 'INSERT' and new.user_id = auth.uid() and new.role_key = 'owner'
     and not exists (select 1 from public.memberships where organization_id = new.organization_id) then
    return new;
  end if;

  actor_rank := private.my_rank(coalesce(new.organization_id, old.organization_id));

  if tg_op in ('INSERT', 'UPDATE') then
    select rank into target_rank from public.roles where key = new.role_key;
    if target_rank > actor_rank then
      raise exception 'não é permitido atribuir cargo acima do seu' using errcode = '42501';
    end if;
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    select rank into old_rank from public.roles where key = old.role_key;
    if old_rank > actor_rank then
      raise exception 'não é permitido alterar membro com cargo acima do seu' using errcode = '42501';
    end if;
    if old.user_id = auth.uid() and (tg_op = 'DELETE' or new.role_key <> old.role_key or new.status <> old.status) then
      raise exception 'não é permitido alterar o próprio vínculo' using errcode = '42501';
    end if;
  end if;

  if tg_op = 'UPDATE' and (new.organization_id <> old.organization_id or new.user_id <> old.user_id) then
    raise exception 'organização e usuário do vínculo são imutáveis' using errcode = '42501';
  end if;

  return coalesce(new, old);
end $$;

-- ---------------------------------------------------------------------
-- Povoamento fictício (45 dias de operação). Tudo marcado na organização is_demo.
-- ---------------------------------------------------------------------
create or replace function private.seed_demo(org uuid, uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  tz text := 'America/Belem';
  today date := (now() at time zone tz)::date;
  fn text[] := array['Ana','Bruno','Carla','Diego','Eduarda','Felipe','Gabriela','Henrique','Isabela','João','Karina','Lucas',
                     'Mariana','Nicolas','Olívia','Paulo','Queila','Rafael','Sabrina','Thiago','Úrsula','Vinícius','Wesley','Yasmin',
                     'Larissa','Marcos','Patrícia','Renata','Sérgio','Tatiane'];
  ln text[] := array['Silva','Souza','Oliveira','Santos','Pereira','Lima','Costa','Ferreira','Rodrigues','Almeida','Nascimento',
                     'Carvalho','Araújo','Ribeiro','Gomes','Barbosa','Rocha','Dias','Monteiro','Cardoso','Teixeira','Moreira',
                     'Correia','Mendes','Freitas','Pinto','Cavalcante','Batista','Campos','Farias'];
  cities text[] := array['Belém','Ananindeua','Santarém','Marabá','Castanhal','Manaus','São Luís','Macapá','Fortaleza','Teresina'];
  states text[] := array['PA','PA','PA','PA','PA','AM','MA','AP','CE','PI'];
  zips int[] := array[66010000, 67010000, 68005000, 68500000, 68740000, 69005000, 65010000, 68900000, 60010000, 64000000];
  ddds text[] := array['91','91','93','94','91','92','98','96','85','86'];
  streets text[] := array['Av. Almirante Barroso','Rua dos Mundurucus','Travessa 14 de Março','Av. Nazaré','Rua Boaventura da Silva',
                          'Av. Governador José Malcher','Rua Ó de Almeida','Travessa Quintino Bocaiúva','Av. Pedro Miranda','Rua Diogo Móia'];
  districts text[] := array['Centro','Nazaré','Marco','Umarizal','Pedreira','Batista Campos','Cremação','Jurunas','Guamá','Sacramenta'];
  carriers text[] := array['Correios','Correios','Correios','Jadlog','Loggi','Total Express'];

  pids uuid[]; cat_pid uuid[] := '{}'; cat_kid uuid[] := '{}'; cat_name text[] := '{}'; cat_price bigint[] := '{}';
  kid1 uuid; kid2 uuid;
  cust uuid[] := '{}'; cust_addr jsonb[] := '{}'; cust_city text[] := '{}';
  c uuid; i int; d int; k int; j int; n int; idx int; ci int;
  ts timestamptz; created timestamptz;
  oid uuid; onum bigint;
  it_idx int[]; it_qty int[];
  subtotal bigint; disc bigint; ship bigint; total bigint;
  cstatus text; lstatus text; fstatus text;
  fate text;
  post_at timestamptz; transit_at timestamptz; out_at timestamptz; deliver_at timestamptz; event_at timestamptz;
  delivered timestamptz; received timestamptz; recv bigint; last_trk timestamptz;
  carrier text; code text;
  pip uuid; st uuid[];
  month_start date := date_trunc('month', today)::date;
  month_end date := (date_trunc('month', today) + interval '1 month - 1 day')::date;
  so_far bigint; elapsed int; plan uuid;
  r float8;
begin
  perform setseed(0.4242);

  -- Catálogo
  insert into public.products (organization_id, sku, name, description, price_cents, cost_cents, weight_grams) values
    (org, 'COL-300', 'Colágeno Hidrolisado 300g', 'Pó sabor frutas vermelhas.', 8990, 3100, 350),
    (org, 'WHEY-900', 'Whey Protein Isolado 900g', 'Sabor baunilha.', 15990, 7200, 980),
    (org, 'OMEGA-120', 'Ômega 3 · 120 cápsulas', 'Óleo de peixe concentrado.', 6990, 2200, 180),
    (org, 'CREA-300', 'Creatina Monohidratada 300g', 'Pura, sem sabor.', 9990, 3800, 330),
    (org, 'MULTI-60', 'Multivitamínico A-Z · 60 cápsulas', null, 4990, 1500, 90),
    (org, 'MAG-60', 'Magnésio Dimalato · 60 cápsulas', null, 5490, 1700, 90),
    (org, 'VITD-60', 'Vitamina D3 2000UI · 60 cápsulas', null, 3990, 900, 60),
    (org, 'SONO-30', 'Melatonina + Camomila · 30 cápsulas', null, 4490, 1300, 50);
  select array_agg(id order by sku) into pids from public.products where organization_id = org;
  -- ordem por sku: COL, CREA, MAG, MULTI, OMEGA, SONO, VITD, WHEY
  insert into public.kits (organization_id, sku, name, description, price_cents) values
    (org, 'KIT-BELEZA', 'Kit Beleza (Colágeno + Ômega 3)', 'Combo mais vendido.', 13990) returning id into kid1;
  insert into public.kits (organization_id, sku, name, description, price_cents) values
    (org, 'KIT-TREINO', 'Kit Treino (Whey + Creatina)', null, 23990) returning id into kid2;
  insert into public.kit_items (kit_id, organization_id, product_id, quantity) values
    (kid1, org, pids[1], 1), (kid1, org, pids[5], 1), (kid2, org, pids[8], 1), (kid2, org, pids[2], 1);

  -- Itens vendáveis, do mais vendido para o menos vendido
  cat_pid := array[pids[1], null, pids[8], pids[5], null, pids[2], pids[4], pids[7], pids[3], pids[6]];
  cat_kid := array[null, kid1, null, null, kid2, null, null, null, null, null];
  cat_name := array['Colágeno Hidrolisado 300g', 'Kit Beleza (Colágeno + Ômega 3)', 'Whey Protein Isolado 900g', 'Ômega 3 · 120 cápsulas',
                    'Kit Treino (Whey + Creatina)', 'Creatina Monohidratada 300g', 'Multivitamínico A-Z · 60 cápsulas',
                    'Vitamina D3 2000UI · 60 cápsulas', 'Magnésio Dimalato · 60 cápsulas', 'Melatonina + Camomila · 30 cápsulas'];
  cat_price := array[8990, 13990, 15990, 6990, 23990, 9990, 4990, 3990, 5490, 4490]::bigint[];

  -- Clientes (e-mails no domínio reservado .local; telefones e endereços inventados)
  for i in 1..90 loop
    ci := 1 + floor(power(random(), 1.8) * 10)::int;
    insert into public.customers (organization_id, name, phone, email, tags, owner_user_id, created_at)
    values (org, fn[1 + floor(random() * 30)::int] || ' ' || ln[1 + floor(random() * 30)::int] || ' ' || ln[1 + floor(random() * 30)::int],
            '55' || ddds[ci] || '9' || lpad(((i * 104729) % 89999999 + 10000000)::text, 8, '0'),
            'cliente' || i || '@demo.nutra.local',
            case when random() < 0.25 then array['recorrente'] when random() < 0.15 then array['atacado'] else '{}'::text[] end,
            uid, now() - make_interval(days => 50 + floor(random() * 70)::int))
    returning id into c;
    insert into public.customer_addresses (organization_id, customer_id, zip, street, number, district, city, state)
    values (org, c, lpad((zips[ci] + floor(random() * 900)::int)::text, 8, '0'), streets[1 + floor(random() * 10)::int],
            (10 + floor(random() * 1800)::int)::text, districts[1 + floor(random() * 10)::int], cities[ci], states[ci]);
    cust := cust || c;
    cust_city := cust_city || (cities[ci] || '/' || states[ci]);
    cust_addr := cust_addr || (select jsonb_build_object('zip', zip, 'street', street, 'number', number, 'complement', complement,
                                  'district', district, 'city', city, 'state', state)
                                 from public.customer_addresses where customer_id = c);
  end loop;

  -- Pedidos dos últimos 45 dias
  for d in reverse 44..0 loop
    n := 5 + floor(random() * 5)::int + (44 - d) / 8;
    for k in 1..n loop
      ts := ((today - d) + make_interval(secs => 8 * 3600 + random() * 14 * 3600)) at time zone tz;
      if ts > now() then
        if d = 0 then ts := now() - make_interval(secs => random() * extract(epoch from now() - (today::timestamp at time zone tz))::float8); else continue; end if;
      end if;
      ci := 1 + floor(random() * 90)::int;

      -- itens
      it_idx := '{}'; it_qty := '{}'; subtotal := 0;
      for j in 1..(1 + (random() < 0.35)::int + (random() < 0.1)::int) loop
        idx := 1 + floor(power(random(), 1.6) * 10)::int;
        it_idx := it_idx || idx;
        it_qty := it_qty || (1 + (random() < 0.25)::int);
        subtotal := subtotal + cat_price[idx] * it_qty[j];
      end loop;
      disc := case when random() < 0.2 then round(subtotal * 0.1)::bigint else 0 end;
      ship := case when random() < 0.5 then 0 else (array[1490, 1990, 2490])[1 + floor(random() * 3)::int] end;
      total := subtotal - disc + ship;

      r := random();
      cstatus := case when d = 0 and r < 0.12 then 'draft' when r < 0.04 then 'canceled' else 'confirmed' end;
      lstatus := 'awaiting_shipment'; fstatus := 'to_receive';
      delivered := null; received := null; recv := 0; carrier := null; code := null; last_trk := null;
      post_at := null;
      created := ts - make_interval(mins => 5 + floor(random() * 35)::int);
      onum := private.next_number(org, 'order');

      if cstatus = 'confirmed' then
        post_at := ts + make_interval(hours => 6 + floor(random() * 24)::int);
        transit_at := post_at + make_interval(hours => 12 + floor(random() * 24)::int);
        deliver_at := ts + make_interval(secs => (2.5 + random() * 5) * 86400);
        out_at := deliver_at - make_interval(hours => 3 + floor(random() * 5)::int);
        r := random();
        fate := case when r < 0.05 then 'return' when r < 0.09 then 'incident' when r < 0.11 then 'pickup' else 'normal' end;
        if now() < post_at then lstatus := 'awaiting_shipment';
        elsif now() < transit_at then lstatus := 'posted';
        elsif fate = 'return' then
          lstatus := case when now() < transit_at + interval '2 days' then 'in_transit'
                          when now() < transit_at + interval '7 days' then 'returning' else 'returned' end;
        elsif fate = 'incident' then
          if now() < transit_at + interval '1 day' then lstatus := 'in_transit';
          elsif d > 14 then lstatus := 'delivered'; delivered := deliver_at + interval '3 days';
          else lstatus := 'incident'; end if;
        elsif fate = 'pickup' then
          if now() < out_at then lstatus := 'in_transit';
          elsif d > 12 then lstatus := 'delivered'; delivered := deliver_at + interval '2 days';
          else lstatus := 'awaiting_pickup'; end if;
        else
          if now() < out_at then lstatus := 'in_transit';
          elsif now() < deliver_at then lstatus := 'out_for_delivery';
          else lstatus := 'delivered'; delivered := deliver_at; end if;
        end if;
        if delivered is not null and delivered > now() then delivered := now() - interval '1 hour'; end if;

        if lstatus <> 'awaiting_shipment' then
          carrier := carriers[1 + floor(random() * 6)::int];
          code := case when carrier = 'Correios' then 'DM' || lpad((onum * 7919 % 999999999)::text, 9, '0') || 'BR'
                       else upper(left(carrier, 3)) || '-DEMO-' || onum end;
        end if;

        last_trk := case lstatus when 'posted' then post_at when 'in_transit' then transit_at when 'out_for_delivery' then out_at
                      when 'delivered' then delivered when 'incident' then transit_at + interval '1 day' when 'awaiting_pickup' then out_at
                      when 'returning' then transit_at + interval '2 days' when 'returned' then transit_at + interval '7 days' end;
        if lstatus = 'delivered' then
          r := random();
          if r < 0.78 then received := delivered + make_interval(secs => random() * 3 * 86400);
          elsif r < 0.83 then fstatus := 'partially_received'; recv := total / 2;
          elsif r < 0.88 and delivered < now() - interval '10 days' then fstatus := 'frustrated';
          end if;
          if received is not null and received <= now() then fstatus := 'received'; recv := total;
          else received := null; end if;
        elsif lstatus = 'returned' then fstatus := 'frustrated';
        end if;
      end if;

      insert into public.orders (organization_id, number, customer_id, seller_user_id, commercial_status, logistics_status, financial_status,
        subtotal_cents, discount_cents, shipping_cents, total_cents, received_cents, shipping_address, confirmed_at, canceled_at,
        delivered_at, received_at, created_by, created_at, updated_at, carrier, tracking_code, posted_at, last_tracking_at)
      values (org, onum, cust[ci], uid, cstatus, lstatus, fstatus, subtotal, disc, ship, total, recv, cust_addr[ci],
        case when cstatus <> 'draft' then ts end,
        case when cstatus = 'canceled' then least(ts + interval '2 hours', now()) end,
        delivered, received, uid, created, ts,
        carrier, code, case when lstatus <> 'awaiting_shipment' then post_at end, last_trk)
      returning id into oid;

      for j in 1..array_length(it_idx, 1) loop
        insert into public.order_items (organization_id, order_id, product_id, kit_id, description, quantity, unit_price_cents, total_cents)
        values (org, oid, cat_pid[it_idx[j]], cat_kid[it_idx[j]], cat_name[it_idx[j]], it_qty[j], cat_price[it_idx[j]], cat_price[it_idx[j]] * it_qty[j]);
      end loop;

      insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, actor_user_id, occurred_at)
      values (org, oid, 'commercial', null, 'draft', uid, created);
      if cstatus = 'confirmed' then
        insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, actor_user_id, occurred_at)
        values (org, oid, 'commercial', 'draft', 'confirmed', uid, ts);
      elsif cstatus = 'canceled' then
        insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note, actor_user_id, occurred_at)
        values (org, oid, 'commercial', 'draft', 'canceled', 'Cliente desistiu da compra', uid, least(ts + interval '2 hours', now()));
      end if;

      -- Rastreio: eventos e histórico logístico coerentes com o estado final
      if cstatus = 'confirmed' and lstatus <> 'awaiting_shipment' then
        insert into public.tracking_events (organization_id, order_id, description, location, occurred_at, created_by)
        values (org, oid, 'Objeto postado', 'Belém/PA', post_at, uid);
        insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, actor_user_id, occurred_at)
        values (org, oid, 'logistics', 'awaiting_shipment', 'posted', uid, post_at);
        last_trk := post_at;
        if lstatus <> 'posted' then
          insert into public.tracking_events (organization_id, order_id, description, location, occurred_at, created_by)
          values (org, oid, 'Objeto em trânsito para a unidade de distribuição', cust_city[ci], transit_at, uid);
          insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, actor_user_id, occurred_at)
          values (org, oid, 'logistics', 'posted', 'in_transit', uid, transit_at);
          last_trk := transit_at;
        end if;
        if fate = 'incident' and lstatus in ('incident', 'delivered') then
          event_at := transit_at + interval '1 day';
          insert into public.tracking_events (organization_id, order_id, description, location, occurred_at, created_by)
          values (org, oid, 'Destinatário ausente — nova tentativa será feita', cust_city[ci], event_at, uid);
          insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, actor_user_id, occurred_at)
          values (org, oid, 'logistics', 'in_transit', 'incident', uid, event_at);
          insert into public.logistics_incidents (organization_id, order_id, kind, status, description, resolution, assignee_user_id,
                                                  due_at, opened_by, opened_at, resolved_at)
          values (org, oid, (array['recipient_absent', 'address_issue', 'delayed', 'damaged'])[1 + floor(random() * 4)::int],
                  case when lstatus = 'delivered' then 'resolved' when random() < 0.5 then 'in_progress' else 'open' end,
                  'Transportadora informou problema na entrega. Confirmar endereço e melhor horário com o cliente.',
                  case when lstatus = 'delivered' then 'Cliente confirmou o endereço por WhatsApp; nova tentativa entregue.' end,
                  uid, event_at + interval '2 days', uid, event_at,
                  case when lstatus = 'delivered' then delivered end);
          last_trk := event_at;
          if lstatus = 'delivered' then
            insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, actor_user_id, occurred_at)
            values (org, oid, 'logistics', 'incident', 'delivered', uid, delivered);
          end if;
        elsif fate = 'pickup' and lstatus in ('awaiting_pickup', 'delivered') then
          insert into public.tracking_events (organization_id, order_id, description, location, occurred_at, created_by)
          values (org, oid, 'Objeto aguardando retirada na agência', cust_city[ci], out_at, uid);
          insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, actor_user_id, occurred_at)
          values (org, oid, 'logistics', 'in_transit', 'awaiting_pickup', uid, out_at);
          last_trk := out_at;
          if lstatus = 'delivered' then
            insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, actor_user_id, occurred_at)
            values (org, oid, 'logistics', 'awaiting_pickup', 'delivered', uid, delivered);
          end if;
        elsif fate = 'return' and lstatus in ('returning', 'returned') then
          event_at := transit_at + interval '2 days';
          insert into public.tracking_events (organization_id, order_id, description, location, occurred_at, created_by)
          values (org, oid, 'Entrega recusada pelo destinatário — objeto em devolução', cust_city[ci], event_at, uid);
          insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, actor_user_id, occurred_at)
          values (org, oid, 'logistics', 'in_transit', 'returning', uid, event_at);
          last_trk := event_at;
          insert into public.order_returns (organization_id, order_id, reason, status, outcome, notes, created_by, created_at, received_at, closed_at)
          values (org, oid, (array['refused', 'not_found', 'customer_request'])[1 + floor(random() * 3)::int],
                  case when lstatus = 'returned' then 'closed' else 'in_transit' end,
                  case when lstatus = 'returned' then 'restocked' end,
                  'Cliente não quis receber; produto volta ao estoque.', uid, event_at,
                  case when lstatus = 'returned' then event_at + interval '5 days' end,
                  case when lstatus = 'returned' then event_at + interval '5 days' end);
          if lstatus = 'returned' then
            insert into public.tracking_events (organization_id, order_id, description, location, occurred_at, created_by)
            values (org, oid, 'Objeto devolvido ao remetente', 'Belém/PA', event_at + interval '5 days', uid);
            insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, actor_user_id, occurred_at)
            values (org, oid, 'logistics', 'returning', 'returned', uid, event_at + interval '5 days');
            last_trk := event_at + interval '5 days';
          end if;
        elsif lstatus in ('out_for_delivery', 'delivered') then
          insert into public.tracking_events (organization_id, order_id, description, location, occurred_at, created_by)
          values (org, oid, 'Objeto saiu para entrega ao destinatário', cust_city[ci], out_at, uid);
          insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, actor_user_id, occurred_at)
          values (org, oid, 'logistics', 'in_transit', 'out_for_delivery', uid, out_at);
          last_trk := out_at;
          if lstatus = 'delivered' then
            insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, actor_user_id, occurred_at)
            values (org, oid, 'logistics', 'out_for_delivery', 'delivered', uid, delivered);
          end if;
        end if;
        if lstatus = 'delivered' then
          insert into public.tracking_events (organization_id, order_id, description, location, occurred_at, created_by)
          values (org, oid, 'Objeto entregue ao destinatário', cust_city[ci], delivered, uid);
          last_trk := delivered;
        end if;
        if fstatus in ('received', 'partially_received') then
          insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, amount_cents, actor_user_id, occurred_at)
          values (org, oid, 'financial', 'to_receive', fstatus, recv, uid, coalesce(received, least(now(), delivered + interval '1 day')));
        elsif fstatus = 'frustrated' then
          insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note, actor_user_id, occurred_at)
          values (org, oid, 'financial', 'to_receive', 'frustrated', 'Cliente não pagou após a entrega', uid, least(now(), coalesce(delivered, last_trk) + interval '7 days'));
        end if;
      end if;

    end loop;
  end loop;

  -- CRM
  select id into pip from public.pipelines where organization_id = org order by position limit 1;
  select array_agg(id order by position) into st from public.pipeline_stages where pipeline_id = pip;
  for i in 1..28 loop
    ci := 1 + floor(random() * 90)::int;
    idx := 1 + floor(power(random(), 1.2) * 10)::int;
    insert into public.deals (organization_id, pipeline_id, stage_id, customer_id, title, value_cents, owner_user_id, created_by, created_at)
    values (org, pip, st[(array[1,1,1,2,2,2,2,3,3,3,4,4,5])[1 + floor(random() * 13)::int]], cust[ci],
            cat_name[idx] || ' — ' || split_part((select name from public.customers where id = cust[ci]), ' ', 1),
            cat_price[idx] * (1 + floor(random() * 3)::int), uid, uid, now() - make_interval(hours => floor(random() * 480)::int));
  end loop;

  -- Tarefas
  insert into public.tasks (organization_id, title, description, priority, status, due_at, assignee_user_id, customer_id, created_by, created_at) values
    (org, 'Ligar para clientes com pedido "A receber" há mais de 5 dias', 'Lembrar do pagamento após a entrega (Pay After).', 'high', 'open', now() + interval '4 hours', uid, null, uid, now() - interval '1 day'),
    (org, 'Confirmar endereço de entrega com cliente', null, 'high', 'open', now() - interval '6 hours', uid, cust[3], uid, now() - interval '2 days'),
    (org, 'Enviar catálogo atualizado no grupo de revendedores', null, 'normal', 'open', now() + interval '2 days', uid, null, uid, now() - interval '3 hours'),
    (org, 'Revisar ocorrências abertas com a transportadora', null, 'normal', 'open', now() + interval '1 day', uid, null, uid, now() - interval '5 hours'),
    (org, 'Recontato: cliente pediu orçamento do Kit Treino', null, 'normal', 'open', now() + interval '3 days', uid, cust[7], uid, now() - interval '1 day'),
    (org, 'Conferir estoque de Colágeno para a semana', null, 'low', 'open', now() + interval '5 days', uid, null, uid, now() - interval '2 days'),
    (org, 'Pós-venda: perguntar satisfação com o Whey', null, 'low', 'done', now() - interval '2 days', uid, cust[11], uid, now() - interval '6 days'),
    (org, 'Atualizar preço do Ômega 3', null, 'normal', 'done', now() - interval '4 days', uid, null, uid, now() - interval '8 days'),
    (org, 'Cobrar pedido parcialmente recebido', null, 'high', 'open', now() - interval '1 day', uid, cust[15], uid, now() - interval '3 days'),
    (org, 'Montar campanha de recompra para clientes recorrentes', null, 'normal', 'canceled', null, uid, null, uid, now() - interval '10 days');

  -- Metas do mês (alvo ~10% acima do ritmo atual) e do mês passado, com premiação
  elapsed := greatest(1, today - month_start + 1);
  so_far := private.metric_value(org, 'orders_confirmed_cents', null, month_start, today);
  insert into public.goals (organization_id, name, metric, user_id, period_start, period_end, target, created_by) values
    (org, 'Faturamento do mês', 'orders_confirmed_cents', null, month_start, month_end,
     greatest(100000, round(so_far::numeric * (month_end - month_start + 1) / elapsed * 1.1 / 100000) * 100000)::bigint, uid),
    (org, 'Entregas do mês', 'orders_delivered_count', null, month_start, month_end,
     greatest(10, round(private.metric_value(org, 'orders_delivered_count', null, month_start, today)::numeric * (month_end - month_start + 1) / elapsed * 1.05))::bigint, uid),
    (org, 'Meus pedidos confirmados', 'orders_confirmed_count', uid, month_start, month_end,
     greatest(10, round(private.metric_value(org, 'orders_confirmed_count', uid, month_start, today)::numeric * (month_end - month_start + 1) / elapsed * 1.15))::bigint, uid),
    (org, 'Faturamento do mês passado', 'orders_confirmed_cents', null, (month_start - interval '1 month')::date, month_start - 1,
     greatest(100000, round(private.metric_value(org, 'orders_confirmed_cents', null, (month_start - interval '1 month')::date, month_start - 1)::numeric * 0.95 / 100000) * 100000)::bigint, uid);
  insert into public.awards (organization_id, goal_id, user_id, title, description, value_cents, granted_by, granted_at)
  select org, g.id, uid, 'Meta do mês passado batida', 'Bônus pela equipe ter superado o faturamento previsto.', 30000, uid, month_start + interval '1 day'
    from public.goals g where g.organization_id = org and g.name = 'Faturamento do mês passado';

  -- Comissão padrão de 5%
  insert into public.commission_plans (organization_id, name, user_id, created_by) values (org, 'Padrão dos vendedores', null, uid) returning id into plan;
  insert into public.commission_plan_versions (organization_id, plan_id, rate_bp, effective_from, created_by)
  values (org, plan, 500, (month_start - interval '2 months')::date, uid);

  -- Os eventos de integração gerados pelo povoamento não devem ser processados pelo worker
  delete from public.outbox_events where organization_id = org and published_at is null;
end $$;

-- Cria (ou devolve) a organização de demonstração do usuário logado
create or replace function public.create_demo_organization() returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  org_id uuid;
begin
  if uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  select o.id into org_id from public.organizations o join public.memberships m on m.organization_id = o.id
   where o.is_demo and m.user_id = uid limit 1;
  if org_id is not null then return org_id; end if;
  insert into public.organizations (name, slug, is_demo)
  values ('Demonstração · Nutra', 'demo-' || left(replace(uid::text, '-', ''), 16), true) returning id into org_id;
  insert into public.memberships (organization_id, user_id, role_key) values (org_id, uid, 'owner');
  insert into public.operations (organization_id, name, slug) values (org_id, 'Operação principal', 'principal');
  insert into public.integration_connections (organization_id, provider)
  select org_id, p from unnest(array['whatsapp_cloud','meta_ads','google_ads','paylog','ai','invoice_provider']) p;
  perform private.seed_default_pipeline(org_id);
  perform private.seed_demo(org_id, uid);
  return org_id;
end $$;

-- Apaga por inteiro uma organização de demonstração (só o proprietário; nunca uma organização real).
-- O registro de auditoria é imutável e permanece.
create or replace function public.delete_demo_organization(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.organizations where id = p_org and is_demo) then
    raise exception 'só organizações de demonstração podem ser apagadas' using errcode = '42501';
  end if;
  if not exists (select 1 from public.memberships where organization_id = p_org and user_id = auth.uid()
                  and role_key = 'owner' and status = 'active') then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  perform set_config('nutra.demo_purge', p_org::text, true);
  delete from public.notifications where organization_id = p_org;
  delete from public.awards where organization_id = p_org;
  delete from public.goals where organization_id = p_org;
  delete from public.commission_plan_versions where organization_id = p_org;
  delete from public.commission_plans where organization_id = p_org;
  delete from public.tasks where organization_id = p_org;
  delete from public.order_returns where organization_id = p_org;
  delete from public.logistics_incidents where organization_id = p_org;
  delete from public.tracking_events where organization_id = p_org;
  delete from public.orders where organization_id = p_org;
  delete from public.deals where organization_id = p_org;
  delete from public.pipelines where organization_id = p_org;
  delete from public.kit_items where organization_id = p_org;
  delete from public.kits where organization_id = p_org;
  delete from public.products where organization_id = p_org;
  delete from public.customers where organization_id = p_org;
  delete from public.invitations where organization_id = p_org;
  delete from public.memberships where organization_id = p_org;
  delete from public.operations where organization_id = p_org;
  delete from public.integration_connections where organization_id = p_org;
  delete from public.org_counters where organization_id = p_org;
  delete from public.outbox_events where organization_id = p_org and published_at is null;
  delete from public.organizations where id = p_org;
  perform set_config('nutra.demo_purge', '', true);
end $$;

revoke execute on function public.create_demo_organization() from public, anon;
revoke execute on function public.delete_demo_organization(uuid) from public, anon;
grant execute on function public.create_demo_organization() to authenticated, service_role;
grant execute on function public.delete_demo_organization(uuid) to authenticated, service_role;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema private to service_role;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.has_permission(uuid, text) to authenticated;
grant execute on function private.my_rank(uuid) to authenticated;
grant execute on function private.shares_org(uuid) to authenticated;
