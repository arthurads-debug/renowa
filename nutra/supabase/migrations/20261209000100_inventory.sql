-- Estoque inteligente.
-- Saldo por produto + livro de movimentos imutável. A venda baixa o estoque na mesma transação em que o pedido
-- é confirmado (kits baixam cada produto da composição); cancelamento devolve o que saiu; devolução com destino
-- "voltou ao estoque" repõe. O produto só passa a ser controlado depois da primeira contagem, para que uma
-- organização que nunca contou o estoque não veja saldos negativos sem sentido.
-- Leitura: products.read. Contagem, entradas, perdas e configuração: products.manage.

create table public.stock_items (
  product_id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  quantity integer not null default 0,
  min_quantity integer check (min_quantity is null or min_quantity between 0 and 1000000),
  lead_days integer not null default 7 check (lead_days between 0 and 180),
  counted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, product_id),
  foreign key (organization_id, product_id) references public.products(organization_id, id) on delete cascade
);

create table public.stock_movements (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id uuid not null,
  kind text not null check (kind in ('count', 'purchase', 'adjustment', 'loss', 'sale', 'cancel', 'return')),
  quantity integer not null,
  balance_after integer not null,
  order_id uuid,
  return_id uuid,
  unit_cost_cents bigint check (unit_cost_cents is null or unit_cost_cents >= 0),
  note text check (note is null or length(note) <= 500),
  actor_user_id uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  check (quantity <> 0 or kind = 'count'),
  foreign key (organization_id, product_id) references public.products(organization_id, id) on delete cascade,
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete cascade,
  foreign key (organization_id, return_id) references public.order_returns(organization_id, id) on delete cascade
);
create index stock_movements_org on public.stock_movements (organization_id, created_at desc);
create index stock_movements_product on public.stock_movements (product_id, created_at desc);
create index stock_movements_order on public.stock_movements (order_id) where order_id is not null;

alter table public.stock_items enable row level security;
alter table public.stock_movements enable row level security;
create policy stock_items_select on public.stock_items for select to authenticated using (private.has_permission(organization_id, 'products.read'));
create policy stock_movements_select on public.stock_movements for select to authenticated using (private.has_permission(organization_id, 'products.read'));
revoke insert, update, delete on public.stock_items, public.stock_movements from anon, authenticated;

-- ---------------------------------------------------------------------
-- Quantidade de cada produto num pedido (kits abertos na composição)
-- ---------------------------------------------------------------------
create or replace function private.order_product_qty(p_order uuid, p_item uuid default null)
returns table (product_id uuid, qty integer) language sql stable security definer set search_path = '' as $$
  select coalesce(i.product_id, ki.product_id), sum(i.quantity * coalesce(ki.quantity, 1))::int
    from public.order_items i left join public.kit_items ki on ki.kit_id = i.kit_id
   where i.order_id = p_order and (p_item is null or i.id = p_item) and coalesce(i.product_id, ki.product_id) is not null
   group by 1;
$$;

/** Ponto de reposição: o mínimo informado, ou o consumo previsto até a mercadoria chegar + 7 dias de folga. */
create or replace function private.stock_reorder_point(p_product uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(s.min_quantity, ceil(
           (coalesce((select -sum(m.quantity) from public.stock_movements m
                       where m.product_id = s.product_id and m.kind in ('sale', 'cancel') and m.created_at > now() - interval '30 days'), 0)::numeric / 30)
           * (s.lead_days + 7))::int)
    from public.stock_items s where s.product_id = p_product;
$$;

-- Aplica uma mudança de saldo (só em produto controlado) e registra o movimento; avisa quem cuida do estoque
-- quando o saldo cruza o ponto de reposição ou zera.
create or replace function private.stock_apply(org uuid, prod uuid, delta integer, k text, ord uuid, ret uuid, cost bigint, nt text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  newq integer; oldq integer; thr integer; pname text; u record;
begin
  update public.stock_items set quantity = quantity + delta, updated_at = now()
   where product_id = prod and organization_id = org returning quantity into newq;
  if newq is null then return null; end if;
  oldq := newq - delta;
  insert into public.stock_movements (organization_id, product_id, kind, quantity, balance_after, order_id, return_id, unit_cost_cents, note)
  values (org, prod, k, delta, newq, ord, ret, cost, nt);
  if delta < 0 then
    thr := private.stock_reorder_point(prod);
    if (oldq > 0 and newq <= 0) or (thr > 0 and oldq > thr and newq <= thr) then
      select name into pname from public.products where id = prod;
      for u in select distinct m.user_id from public.memberships m join public.role_permissions rp on rp.role_key = m.role_key
                where m.organization_id = org and m.status = 'active' and rp.permission_key = 'products.manage' loop
        perform private.notify(org, u.user_id, 'stock.low',
          case when newq <= 0 then 'Acabou o estoque: ' || pname else 'Estoque baixo: ' || pname end,
          case when newq <= 0 then 'Saldo ' || newq || '. Novas vendas ficam sem mercadoria até a reposição.'
               else 'Restam ' || newq || ' (ponto de reposição: ' || thr || '). Hora de comprar.' end,
          '/estoque');
      end loop;
    end if;
  end if;
  return newq;
end $$;

-- Pedido confirmado baixa; confirmado → cancelado devolve o que saiu (descontando o que já voltou por devolução).
create or replace function private.orders_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if new.commercial_status = 'confirmed' and old.commercial_status is distinct from 'confirmed' then
    for r in select * from private.order_product_qty(new.id) loop
      perform private.stock_apply(new.organization_id, r.product_id, -r.qty, 'sale', new.id, null, null, 'Venda #' || new.number);
    end loop;
  elsif old.commercial_status = 'confirmed' and new.commercial_status = 'canceled' then
    for r in select m.product_id, -sum(m.quantity)::int as qty from public.stock_movements m
              where m.order_id = new.id group by m.product_id having sum(m.quantity) <> 0 loop
      perform private.stock_apply(new.organization_id, r.product_id, r.qty, 'cancel', new.id, null, null, 'Pedido #' || new.number || ' cancelado');
    end loop;
  end if;
  return null;
end $$;
create trigger orders_stock after update of commercial_status on public.orders
  for each row when (old.commercial_status is distinct from new.commercial_status) execute function private.orders_stock();

-- Item entrando num pedido já confirmado (importações e cargas) também baixa.
create or replace function private.order_items_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record; o record;
begin
  select organization_id, number, commercial_status into o from public.orders where id = new.order_id;
  if o.commercial_status = 'confirmed' then
    for r in select * from private.order_product_qty(new.order_id, new.id) loop
      perform private.stock_apply(o.organization_id, r.product_id, -r.qty, 'sale', new.order_id, null, null, 'Venda #' || o.number);
    end loop;
  end if;
  return null;
end $$;
create trigger order_items_stock after insert on public.order_items for each row execute function private.order_items_stock();

-- Devolução encerrada com "voltou ao estoque" repõe o que o pedido baixou.
create or replace function private.returns_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record; num bigint;
begin
  if new.status = 'closed' and old.status <> 'closed' and new.outcome = 'restocked' then
    select number into num from public.orders where id = new.order_id and commercial_status = 'confirmed';
    if num is null then return null; end if;
    for r in select m.product_id, -sum(m.quantity)::int as qty from public.stock_movements m
              where m.order_id = new.order_id group by m.product_id having sum(m.quantity) < 0 loop
      perform private.stock_apply(new.organization_id, r.product_id, r.qty, 'return', new.order_id, new.id, null, 'Devolução do pedido #' || num);
    end loop;
  end if;
  return null;
end $$;
create trigger returns_stock after update of status on public.order_returns for each row execute function private.returns_stock();

-- ---------------------------------------------------------------------
-- Operações da tela de estoque
-- ---------------------------------------------------------------------
-- Contagem: define o saldo real (a primeira contagem liga o controle do produto).
create or replace function public.stock_count(p_org uuid, p_product uuid, p_quantity integer, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare cur integer;
begin
  if not private.has_permission(p_org, 'products.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_quantity is null or p_quantity < 0 or p_quantity > 1000000 then raise exception 'quantidade inválida' using errcode = '23514'; end if;
  if not exists (select 1 from public.products where id = p_product and organization_id = p_org) then
    raise exception 'produto não encontrado' using errcode = 'P0002';
  end if;
  insert into public.stock_items (organization_id, product_id) values (p_org, p_product) on conflict (product_id) do nothing;
  select quantity into cur from public.stock_items where product_id = p_product for update;
  update public.stock_items set quantity = p_quantity, counted_at = now(), updated_at = now() where product_id = p_product;
  insert into public.stock_movements (organization_id, product_id, kind, quantity, balance_after, note)
  values (p_org, p_product, 'count', p_quantity - cur, p_quantity, coalesce(nullif(trim(p_note), ''), 'Contagem'));
end $$;

-- Entrada de compra (atualiza o custo médio do produto), perda/avaria ou ajuste manual.
create or replace function public.stock_entry(p_org uuid, p_product uuid, p_kind text, p_quantity integer, p_unit_cost_cents bigint default null, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare cur integer; cost bigint; delta integer;
begin
  if not private.has_permission(p_org, 'products.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_kind not in ('purchase', 'loss', 'adjustment') then raise exception 'tipo de movimento inválido' using errcode = '23514'; end if;
  if p_quantity is null or p_quantity = 0 or abs(p_quantity) > 1000000 or (p_kind <> 'adjustment' and p_quantity < 0) then
    raise exception 'quantidade inválida' using errcode = '23514';
  end if;
  select s.quantity, p.cost_cents into cur, cost from public.stock_items s join public.products p on p.id = s.product_id
   where s.product_id = p_product and s.organization_id = p_org for update of s;
  if cur is null then raise exception 'faça a primeira contagem deste produto antes de lançar movimentos' using errcode = '23514'; end if;
  delta := case p_kind when 'loss' then -p_quantity else p_quantity end;
  if p_kind = 'purchase' and p_unit_cost_cents is not null then
    if p_unit_cost_cents < 0 then raise exception 'custo inválido' using errcode = '23514'; end if;
    update public.products set cost_cents = case when cur > 0
        then round((cur::numeric * cost + p_quantity::numeric * p_unit_cost_cents) / (cur + p_quantity))::bigint
        else p_unit_cost_cents end
     where id = p_product;
  end if;
  perform private.stock_apply(p_org, p_product, delta, p_kind, null, null, case when p_kind = 'purchase' then p_unit_cost_cents end,
    coalesce(nullif(trim(p_note), ''), case p_kind when 'purchase' then 'Compra' when 'loss' then 'Perda ou avaria' else 'Ajuste' end));
end $$;

create or replace function public.stock_settings(p_org uuid, p_product uuid, p_min integer, p_lead_days integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'products.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if (p_min is not null and (p_min < 0 or p_min > 1000000)) or p_lead_days is null or p_lead_days < 0 or p_lead_days > 180 then
    raise exception 'valores inválidos' using errcode = '23514';
  end if;
  update public.stock_items set min_quantity = p_min, lead_days = p_lead_days, updated_at = now()
   where product_id = p_product and organization_id = p_org;
  if not found then raise exception 'faça a primeira contagem deste produto antes de configurar' using errcode = '23514'; end if;
end $$;

-- Painel: saldo, vendas recentes e o que está em rascunho, por produto ativo.
create or replace function public.stock_overview(p_org uuid)
returns table (product_id uuid, sku text, name text, active boolean, price_cents bigint, cost_cents bigint, tracked boolean,
               quantity integer, min_quantity integer, lead_days integer, counted_at timestamptz,
               sold_7d bigint, sold_30d bigint, sold_60d bigint, last_sale_at timestamptz, reserved bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'products.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query
    with lines as (
      select coalesce(i.product_id, ki.product_id) as pid, (i.quantity * coalesce(ki.quantity, 1))::bigint as q,
             o.commercial_status as st, o.confirmed_at
        from public.orders o join public.order_items i on i.order_id = o.id left join public.kit_items ki on ki.kit_id = i.kit_id
       where o.organization_id = p_org
         and ((o.commercial_status = 'confirmed' and o.confirmed_at > now() - interval '60 days')
           or (o.commercial_status = 'draft' and o.created_at > now() - interval '14 days'))
    ), agg as (
      select l.pid,
             coalesce(sum(l.q) filter (where l.st = 'confirmed' and l.confirmed_at > now() - interval '7 days'), 0)::bigint as s7,
             coalesce(sum(l.q) filter (where l.st = 'confirmed' and l.confirmed_at > now() - interval '30 days'), 0)::bigint as s30,
             coalesce(sum(l.q) filter (where l.st = 'confirmed'), 0)::bigint as s60,
             max(l.confirmed_at) filter (where l.st = 'confirmed') as last_at,
             coalesce(sum(l.q) filter (where l.st = 'draft'), 0)::bigint as res
        from lines l group by l.pid
    )
    select p.id, p.sku, p.name, p.active, p.price_cents, p.cost_cents, s.product_id is not null,
           coalesce(s.quantity, 0), s.min_quantity, coalesce(s.lead_days, 7), s.counted_at,
           coalesce(a.s7, 0), coalesce(a.s30, 0), coalesce(a.s60, 0),
           coalesce(a.last_at, (select max(o.confirmed_at) from public.orders o join public.order_items i on i.order_id = o.id
                                  left join public.kit_items ki on ki.kit_id = i.kit_id
                                 where o.organization_id = p_org and o.commercial_status = 'confirmed' and coalesce(i.product_id, ki.product_id) = p.id)),
           coalesce(a.res, 0)
      from public.products p left join public.stock_items s on s.product_id = p.id left join agg a on a.pid = p.id
     where p.organization_id = p_org and (p.active or s.quantity <> 0)
     order by p.name;
end $$;

-- Relatório de estoque e giro no período (vendas abertas por produto, inclusive dentro dos kits).
create or replace function public.stock_report(p_org uuid, p_from date, p_to date)
returns table (product_id uuid, sku text, name text, tracked boolean, sold bigint, revenue_cents bigint, canceled bigint, returned bigint,
               purchased bigint, losses bigint, adjustments bigint, balance integer, stock_value_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
begin
  if not (private.has_permission(p_org, 'reports.read') or private.has_permission(p_org, 'products.read')) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  return query
    with sales as (
      select coalesce(i.product_id, ki.product_id) as pid, sum(i.quantity * coalesce(ki.quantity, 1))::bigint as q,
             -- receita do item rateada entre os produtos do kit pelo preço avulso
             round(sum(case when ki.product_id is null then i.total_cents
                            else i.total_cents * (ki.quantity * pp.price_cents)::numeric
                                 / nullif((select sum(k2.quantity * p2.price_cents) from public.kit_items k2 join public.products p2 on p2.id = k2.product_id where k2.kit_id = i.kit_id), 0) end))::bigint as rev
        from public.orders o join public.order_items i on i.order_id = o.id
        left join public.kit_items ki on ki.kit_id = i.kit_id left join public.products pp on pp.id = ki.product_id
       where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
       group by 1
    ), mv as (
      select m.product_id as pid,
             coalesce(sum(m.quantity) filter (where m.kind = 'cancel'), 0)::bigint as canc,
             coalesce(sum(m.quantity) filter (where m.kind = 'return'), 0)::bigint as ret,
             coalesce(sum(m.quantity) filter (where m.kind = 'purchase'), 0)::bigint as pur,
             coalesce(-sum(m.quantity) filter (where m.kind = 'loss'), 0)::bigint as los,
             coalesce(sum(m.quantity) filter (where m.kind in ('adjustment', 'count')), 0)::bigint as adj
        from public.stock_movements m
       where m.organization_id = p_org and (m.created_at at time zone tz)::date between p_from and p_to
       group by 1
    )
    select p.id, p.sku, p.name, s.product_id is not null, coalesce(sa.q, 0), coalesce(sa.rev, 0), coalesce(mv.canc, 0), coalesce(mv.ret, 0),
           coalesce(mv.pur, 0), coalesce(mv.los, 0), coalesce(mv.adj, 0), coalesce(s.quantity, 0),
           (greatest(coalesce(s.quantity, 0), 0) * p.cost_cents)::bigint
      from public.products p left join public.stock_items s on s.product_id = p.id
      left join sales sa on sa.pid = p.id left join mv on mv.pid = p.id
     where p.organization_id = p_org and (p.active or sa.q is not null or mv.pid is not null)
     order by coalesce(sa.q, 0) desc, p.name;
end $$;

-- ---------------------------------------------------------------------
-- Demonstração: estoque contado há 60 dias, compras e as vendas reais da demo baixando o saldo.
-- Saldos finais variados para mostrar cada situação (acabou, crítico, baixo, normal, parado).
-- ---------------------------------------------------------------------
create or replace function private.seed_demo_stock(org uuid, uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  p record; target integer; sold integer; buy integer; t0 timestamptz := now() - interval '60 days';
begin
  if not exists (select 1 from public.organizations where id = org and is_demo) then
    raise exception 'apenas organizações de demonstração' using errcode = '42501';
  end if;
  if exists (select 1 from public.stock_items where organization_id = org) then return; end if;
  for p in select id, sku, cost_cents from public.products where organization_id = org loop
    target := case p.sku when 'COL-300' then 9 when 'WHEY-900' then 34 when 'OMEGA-120' then 0 when 'CREA-300' then 41
                         when 'MULTI-60' then 160 when 'MAG-60' then 22 when 'VITD-60' then 7 when 'SONO-30' then 18 else 25 end;
    insert into public.stock_items (organization_id, product_id, quantity, min_quantity, lead_days, counted_at, created_at, updated_at)
    values (org, p.id, target, case p.sku when 'MAG-60' then 10 end, case p.sku when 'WHEY-900' then 12 when 'OMEGA-120' then 10 else 7 end,
            t0, t0, now());
    -- vendas da demo nos últimos 60 dias, pedido a pedido
    insert into public.stock_movements (organization_id, product_id, kind, quantity, balance_after, order_id, note, actor_user_id, created_at)
    select org, p.id, 'sale', -x.qty, 0, o.id, 'Venda #' || o.number, o.seller_user_id, o.confirmed_at
      from public.orders o cross join lateral private.order_product_qty(o.id) x
     where o.organization_id = org and o.commercial_status = 'confirmed' and o.confirmed_at > t0 and x.product_id = p.id;
    select coalesce(-sum(quantity), 0) into sold from public.stock_movements where product_id = p.id and kind = 'sale';
    -- duas compras no período; a contagem inicial fecha a conta com o saldo final escolhido
    buy := greatest(0, round(sold * 0.3))::int;
    if buy > 0 then
      insert into public.stock_movements (organization_id, product_id, kind, quantity, balance_after, unit_cost_cents, note, actor_user_id, created_at) values
        (org, p.id, 'purchase', buy, 0, p.cost_cents, 'Compra do fornecedor · NF ' || (40000 + floor(random() * 9000))::int, uid, now() - interval '40 days'),
        (org, p.id, 'purchase', buy, 0, p.cost_cents, 'Compra do fornecedor · NF ' || (40000 + floor(random() * 9000))::int, uid, now() - interval '20 days');
    end if;
    if p.sku = 'COL-300' then
      insert into public.stock_movements (organization_id, product_id, kind, quantity, balance_after, note, actor_user_id, created_at)
      values (org, p.id, 'loss', -2, 0, 'Potes amassados no transporte', uid, now() - interval '9 days');
    end if;
    insert into public.stock_movements (organization_id, product_id, kind, quantity, balance_after, note, actor_user_id, created_at)
    values (org, p.id, 'count',
            target - (select coalesce(sum(quantity), 0) from public.stock_movements where product_id = p.id), 0, 'Contagem inicial', uid, t0);
    -- saldo depois de cada movimento, em ordem
    update public.stock_movements m set balance_after = b.bal
      from (select id, sum(quantity) over (order by created_at, id) as bal from public.stock_movements where product_id = p.id) b
     where m.id = b.id;
  end loop;
  -- a contagem inicial guarda o saldo contado, não a diferença
  update public.stock_movements set quantity = balance_after where organization_id = org and kind = 'count';
  delete from public.notifications where organization_id = org and kind = 'stock.low';
end $$;
revoke execute on function private.seed_demo_stock(uuid, uuid) from public, anon, authenticated;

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
  perform private.seed_demo_finance(org_id, uid);
  perform private.seed_demo_conversations(org_id, uid);
  perform private.seed_demo_marketing(org_id, uid);
  perform private.seed_demo_journey(org_id, uid);
  perform private.seed_demo_ad_orders(org_id, uid);
  perform private.seed_demo_stock(org_id, uid);
  return org_id;
end $$;

do $$
declare r record;
begin
  for r in select o.id, (select m.user_id from public.memberships m where m.organization_id = o.id and m.role_key = 'owner' order by m.created_at limit 1) as uid
             from public.organizations o where o.is_demo loop
    if r.uid is not null then perform private.seed_demo_stock(r.id, r.uid); end if;
  end loop;
end $$;

revoke execute on function private.order_product_qty(uuid, uuid), private.stock_reorder_point(uuid),
  private.stock_apply(uuid, uuid, integer, text, uuid, uuid, bigint, text), private.orders_stock(), private.order_items_stock(),
  private.returns_stock() from public, anon, authenticated;

revoke execute on function public.stock_count(uuid, uuid, integer, text) from public, anon;
revoke execute on function public.stock_entry(uuid, uuid, text, integer, bigint, text) from public, anon;
revoke execute on function public.stock_settings(uuid, uuid, integer, integer) from public, anon;
revoke execute on function public.stock_overview(uuid) from public, anon;
revoke execute on function public.stock_report(uuid, date, date) from public, anon;
grant execute on function public.stock_count(uuid, uuid, integer, text) to authenticated, service_role;
grant execute on function public.stock_entry(uuid, uuid, text, integer, bigint, text) to authenticated, service_role;
grant execute on function public.stock_settings(uuid, uuid, integer, integer) to authenticated, service_role;
grant execute on function public.stock_overview(uuid) to authenticated, service_role;
grant execute on function public.stock_report(uuid, date, date) to authenticated, service_role;
