-- =====================================================================
-- Nutra · Fase 2 · Cadastros e pedidos
-- Clientes (dados pessoais separados, protegidos por customers.pii), endereços,
-- produtos e kits, pedidos com 3 máquinas de estado (comercial, logística,
-- financeiro) e histórico, CRM com funis.
-- Dinheiro sempre bigint em centavos. Totais calculados SÓ no banco.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Gatilho genérico de auditoria + outbox.
--   tg_argv[0] = prefixo do evento (ex.: 'customer' → customer.created)
--   tg_argv[1] = colunas sensíveis a mascarar no log, separadas por vírgula (opcional)
-- ---------------------------------------------------------------------
create or replace function private.audit_emit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  org uuid;
  ent_id text;
  b jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  a jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  masked text[] := case when tg_nargs > 1 and tg_argv[1] <> '' then string_to_array(tg_argv[1], ',') else '{}'::text[] end;
  k text;
  audit_id bigint;
begin
  b := b - 'updated_at'; a := a - 'updated_at';
  if tg_op = 'UPDATE' and b = a then return new; end if;
  foreach k in array masked loop
    if b ? k and b->>k is not null then b := jsonb_set(b, array[k], '"***"'); end if;
    if a ? k and a->>k is not null then a := jsonb_set(a, array[k], '"***"'); end if;
  end loop;

  ent_id := coalesce(a->>'id', b->>'id', a->>'customer_id', b->>'customer_id', a->>'kit_id', b->>'kit_id');
  org := coalesce((a->>'organization_id')::uuid, (b->>'organization_id')::uuid);

  insert into public.audit_logs (organization_id, actor_user_id, actor_kind, action, entity_type, entity_id, before, after)
  values (org, auth.uid(), case when auth.uid() is null then 'system' else 'user' end,
          tg_table_name || '.' || lower(tg_op), tg_table_name, ent_id, b, a)
  returning id into audit_id;

  perform private.emit_event(org,
    tg_argv[0] || case tg_op when 'INSERT' then '.created' when 'UPDATE' then '.updated' else '.deleted' end,
    tg_table_name, ent_id, jsonb_build_object('before', b, 'after', a, 'actor_user_id', auth.uid()), 'audit:' || audit_id);
  return coalesce(new, old);
end $$;

-- Contadores por organização (número do pedido etc.)
create table public.org_counters (
  organization_id uuid not null references public.organizations(id) on delete restrict,
  key text not null,
  value bigint not null default 0,
  primary key (organization_id, key)
);
alter table public.org_counters enable row level security;
revoke all on public.org_counters from anon, authenticated;

create or replace function private.next_number(org uuid, k text) returns bigint
language sql security definer set search_path = '' as $$
  insert into public.org_counters as c (organization_id, key, value) values (org, k, 1)
  on conflict (organization_id, key) do update set value = c.value + 1
  returning value;
$$;

-- Usuário é membro ativo da org? (para validar responsáveis)
create or replace function private.is_active_member(org uuid, uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships where organization_id = org and user_id = uid and status = 'active');
$$;

-- Fuso da organização
create or replace function private.org_tz(org uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select timezone from public.organizations where id = org), 'America/Belem');
$$;

-- ---------------------------------------------------------------------
-- Clientes
-- ---------------------------------------------------------------------
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  name text not null check (length(trim(name)) between 2 and 160),
  phone text check (phone is null or phone ~ '^\+?[0-9]{10,15}$'),
  email text check (email is null or (length(email) <= 254 and email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')),
  notes text check (notes is null or length(notes) <= 4000),
  tags text[] not null default '{}',
  owner_user_id uuid references public.profiles(id),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create unique index customers_phone_uniq on public.customers (organization_id, phone) where phone is not null;
create index customers_name on public.customers (organization_id, lower(name));
create trigger customers_touch before update on public.customers for each row execute function private.touch_updated_at();

-- Dados pessoais sensíveis: só com customers.pii
create table public.customer_private (
  customer_id uuid primary key,
  organization_id uuid not null,
  cpf text check (cpf is null or cpf ~ '^[0-9]{11}$'),
  birth_date date check (birth_date is null or birth_date between date '1900-01-01' and current_date),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, customer_id) references public.customers(organization_id, id) on delete cascade
);
create trigger customer_private_touch before update on public.customer_private for each row execute function private.touch_updated_at();

create table public.customer_addresses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  customer_id uuid not null,
  label text not null default 'Principal' check (length(label) <= 40),
  zip text not null check (zip ~ '^[0-9]{8}$'),
  street text not null check (length(trim(street)) between 2 and 200),
  number text not null check (length(number) between 1 and 20),
  complement text check (complement is null or length(complement) <= 120),
  district text not null check (length(trim(district)) between 2 and 120),
  city text not null check (length(trim(city)) between 2 and 120),
  state text not null check (state ~ '^[A-Z]{2}$'),
  is_default boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, customer_id) references public.customers(organization_id, id) on delete cascade
);
create index customer_addresses_customer on public.customer_addresses (customer_id);
create trigger customer_addresses_touch before update on public.customer_addresses for each row execute function private.touch_updated_at();

create trigger customers_audit after insert or update or delete on public.customers
  for each row execute function private.audit_emit('customer');
create trigger customer_private_audit after insert or update or delete on public.customer_private
  for each row execute function private.audit_emit('customer.private', 'cpf,birth_date');
create trigger customer_addresses_audit after insert or update or delete on public.customer_addresses
  for each row execute function private.audit_emit('customer.address', 'zip,street,number,complement');

-- ---------------------------------------------------------------------
-- Produtos e kits
-- ---------------------------------------------------------------------
create table public.products (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  sku text not null check (sku ~ '^[A-Za-z0-9._-]{1,40}$'),
  name text not null check (length(trim(name)) between 2 and 160),
  description text check (description is null or length(description) <= 4000),
  price_cents bigint not null check (price_cents >= 0),
  cost_cents bigint not null default 0 check (cost_cents >= 0),
  weight_grams integer check (weight_grams is null or weight_grams between 0 and 100000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, sku),
  unique (organization_id, id)
);
create trigger products_touch before update on public.products for each row execute function private.touch_updated_at();
create trigger products_audit after insert or update or delete on public.products
  for each row execute function private.audit_emit('product');

create table public.kits (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  sku text not null check (sku ~ '^[A-Za-z0-9._-]{1,40}$'),
  name text not null check (length(trim(name)) between 2 and 160),
  description text check (description is null or length(description) <= 4000),
  price_cents bigint not null check (price_cents >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, sku),
  unique (organization_id, id)
);
create trigger kits_touch before update on public.kits for each row execute function private.touch_updated_at();
create trigger kits_audit after insert or update or delete on public.kits
  for each row execute function private.audit_emit('kit');

create table public.kit_items (
  kit_id uuid not null,
  organization_id uuid not null,
  product_id uuid not null,
  quantity integer not null check (quantity between 1 and 1000),
  primary key (kit_id, product_id),
  foreign key (organization_id, kit_id) references public.kits(organization_id, id) on delete cascade,
  foreign key (organization_id, product_id) references public.products(organization_id, id) on delete restrict
);
create trigger kit_items_audit after insert or update or delete on public.kit_items
  for each row execute function private.audit_emit('kit.item');

-- ---------------------------------------------------------------------
-- CRM: funis, etapas e negócios
-- ---------------------------------------------------------------------
create table public.pipelines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  name text not null check (length(trim(name)) between 2 and 80),
  position integer not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create trigger pipelines_touch before update on public.pipelines for each row execute function private.touch_updated_at();
create trigger pipelines_audit after insert or update or delete on public.pipelines
  for each row execute function private.audit_emit('pipeline');

create table public.pipeline_stages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  pipeline_id uuid not null,
  name text not null check (length(trim(name)) between 1 and 60),
  position integer not null,
  kind text not null default 'open' check (kind in ('open', 'won', 'lost')),
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (pipeline_id, id),
  foreign key (organization_id, pipeline_id) references public.pipelines(organization_id, id) on delete cascade
);
create index pipeline_stages_pipeline on public.pipeline_stages (pipeline_id, position);
create trigger pipeline_stages_audit after insert or update or delete on public.pipeline_stages
  for each row execute function private.audit_emit('pipeline.stage');

create table public.deals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  pipeline_id uuid not null,
  stage_id uuid not null,
  customer_id uuid,
  title text not null check (length(trim(title)) between 2 and 160),
  value_cents bigint not null default 0 check (value_cents >= 0),
  owner_user_id uuid references public.profiles(id),
  status text not null default 'open' check (status in ('open', 'won', 'lost')),
  closed_at timestamptz,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, pipeline_id) references public.pipelines(organization_id, id) on delete restrict,
  foreign key (pipeline_id, stage_id) references public.pipeline_stages(pipeline_id, id) on delete restrict,
  foreign key (organization_id, customer_id) references public.customers(organization_id, id) on delete restrict
);
create index deals_stage on public.deals (stage_id);
create trigger deals_touch before update on public.deals for each row execute function private.touch_updated_at();

-- O status do negócio segue o tipo da etapa (ganho/perdido/aberto)
create or replace function private.deal_sync_status() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  select kind into k from public.pipeline_stages where id = new.stage_id;
  new.status := k;
  if k = 'open' then new.closed_at := null;
  elsif tg_op = 'INSERT' or old.status is distinct from k then new.closed_at := now();
  end if;
  if new.owner_user_id is not null and not private.is_active_member(new.organization_id, new.owner_user_id) then
    raise exception 'responsável não é membro ativo da organização' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger deals_status before insert or update on public.deals for each row execute function private.deal_sync_status();
create trigger deals_audit after insert or update or delete on public.deals
  for each row execute function private.audit_emit('deal');

create or replace function private.seed_default_pipeline(org uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare pid uuid;
begin
  insert into public.pipelines (organization_id, name) values (org, 'Vendas') returning id into pid;
  insert into public.pipeline_stages (organization_id, pipeline_id, name, position, kind) values
    (org, pid, 'Novo contato', 1, 'open'), (org, pid, 'Em negociação', 2, 'open'),
    (org, pid, 'Proposta enviada', 3, 'open'), (org, pid, 'Ganho', 4, 'won'), (org, pid, 'Perdido', 5, 'lost');
  return pid;
end $$;

-- Funil padrão para as organizações que já existem
select private.seed_default_pipeline(o.id) from public.organizations o
 where not exists (select 1 from public.pipelines p where p.organization_id = o.id);

-- Novas organizações já nascem com o funil padrão
create or replace function public.create_organization(p_name text, p_slug text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  org_id uuid;
begin
  if uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  insert into public.organizations (name, slug) values (trim(p_name), p_slug) returning id into org_id;
  insert into public.memberships (organization_id, user_id, role_key) values (org_id, uid, 'owner');
  insert into public.operations (organization_id, name, slug) values (org_id, 'Operação principal', 'principal');
  insert into public.integration_connections (organization_id, provider)
  select org_id, p from unnest(array['whatsapp_cloud','meta_ads','google_ads','paylog','ai','invoice_provider']) p;
  perform private.seed_default_pipeline(org_id);
  return org_id;
end $$;

-- ---------------------------------------------------------------------
-- Pedidos (Pay After): 3 eixos de estado independentes
-- ---------------------------------------------------------------------
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  number bigint not null,
  customer_id uuid not null,
  seller_user_id uuid references public.profiles(id),
  deal_id uuid,
  conversation_id uuid,                       -- Fase 3 (atendimento)
  commercial_status text not null default 'draft' check (commercial_status in ('draft', 'confirmed', 'canceled')),
  logistics_status text not null default 'awaiting_shipment' check (logistics_status in (
    'awaiting_shipment', 'posted', 'in_transit', 'out_for_delivery', 'delivered', 'awaiting_pickup', 'returning', 'returned', 'incident')),
  financial_status text not null default 'to_receive' check (financial_status in (
    'to_receive', 'partially_received', 'received', 'frustrated', 'refunded')),
  subtotal_cents bigint not null check (subtotal_cents >= 0),
  discount_cents bigint not null default 0 check (discount_cents >= 0),
  shipping_cents bigint not null default 0 check (shipping_cents >= 0),
  total_cents bigint not null,
  received_cents bigint not null default 0 check (received_cents >= 0),
  shipping_address jsonb,
  notes text check (notes is null or length(notes) <= 4000),
  confirmed_at timestamptz,
  canceled_at timestamptz,
  delivered_at timestamptz,
  received_at timestamptz,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, number),
  unique (organization_id, id),
  check (discount_cents <= subtotal_cents),
  check (total_cents = subtotal_cents - discount_cents + shipping_cents),
  check (received_cents <= total_cents),
  foreign key (organization_id, customer_id) references public.customers(organization_id, id) on delete restrict,
  foreign key (organization_id, deal_id) references public.deals(organization_id, id) on delete set null (deal_id)
);
create index orders_org_created on public.orders (organization_id, created_at desc);
create index orders_customer on public.orders (customer_id);
create index orders_seller on public.orders (organization_id, seller_user_id);
create trigger orders_touch before update on public.orders for each row execute function private.touch_updated_at();
create trigger orders_audit after insert or update on public.orders
  for each row execute function private.audit_emit('order', 'shipping_address');

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  order_id uuid not null,
  product_id uuid,
  kit_id uuid,
  description text not null,
  quantity integer not null check (quantity between 1 and 1000),
  unit_price_cents bigint not null check (unit_price_cents >= 0),
  total_cents bigint not null,
  check ((product_id is null) <> (kit_id is null)),
  check (total_cents = quantity * unit_price_cents),
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete cascade,
  foreign key (organization_id, product_id) references public.products(organization_id, id) on delete restrict,
  foreign key (organization_id, kit_id) references public.kits(organization_id, id) on delete restrict
);
create index order_items_order on public.order_items (order_id);

create table public.order_status_history (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  order_id uuid not null,
  axis text not null check (axis in ('commercial', 'logistics', 'financial')),
  from_status text,
  to_status text not null,
  amount_cents bigint,
  note text check (note is null or length(note) <= 1000),
  actor_user_id uuid default auth.uid(),
  occurred_at timestamptz not null default now(),
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete cascade
);
create index order_status_history_order on public.order_status_history (order_id, id);

-- Transições permitidas (fonte única; espelhada em packages/shared/src/orders.ts)
create table public.order_transitions (
  axis text not null,
  from_status text not null,
  to_status text not null,
  permission text not null references public.permissions(key),
  primary key (axis, from_status, to_status)
);
insert into public.order_transitions (axis, from_status, to_status, permission) values
  ('commercial', 'draft', 'confirmed', 'orders.create'),
  ('commercial', 'draft', 'canceled', 'orders.manage'),
  ('commercial', 'confirmed', 'canceled', 'orders.manage'),
  ('logistics', 'awaiting_shipment', 'posted', 'logistics.manage'),
  ('logistics', 'awaiting_shipment', 'awaiting_pickup', 'logistics.manage'),
  ('logistics', 'awaiting_shipment', 'incident', 'logistics.manage'),
  ('logistics', 'posted', 'in_transit', 'logistics.manage'),
  ('logistics', 'posted', 'incident', 'logistics.manage'),
  ('logistics', 'posted', 'returning', 'logistics.manage'),
  ('logistics', 'in_transit', 'out_for_delivery', 'logistics.manage'),
  ('logistics', 'in_transit', 'delivered', 'logistics.manage'),
  ('logistics', 'in_transit', 'awaiting_pickup', 'logistics.manage'),
  ('logistics', 'in_transit', 'incident', 'logistics.manage'),
  ('logistics', 'in_transit', 'returning', 'logistics.manage'),
  ('logistics', 'out_for_delivery', 'delivered', 'logistics.manage'),
  ('logistics', 'out_for_delivery', 'awaiting_pickup', 'logistics.manage'),
  ('logistics', 'out_for_delivery', 'incident', 'logistics.manage'),
  ('logistics', 'out_for_delivery', 'returning', 'logistics.manage'),
  ('logistics', 'awaiting_pickup', 'delivered', 'logistics.manage'),
  ('logistics', 'awaiting_pickup', 'incident', 'logistics.manage'),
  ('logistics', 'awaiting_pickup', 'returning', 'logistics.manage'),
  ('logistics', 'incident', 'in_transit', 'logistics.manage'),
  ('logistics', 'incident', 'out_for_delivery', 'logistics.manage'),
  ('logistics', 'incident', 'awaiting_pickup', 'logistics.manage'),
  ('logistics', 'incident', 'delivered', 'logistics.manage'),
  ('logistics', 'incident', 'returning', 'logistics.manage'),
  ('logistics', 'returning', 'returned', 'logistics.manage'),
  ('logistics', 'returning', 'incident', 'logistics.manage'),
  ('financial', 'to_receive', 'frustrated', 'finance.manage'),
  ('financial', 'partially_received', 'frustrated', 'finance.manage'),
  ('financial', 'received', 'refunded', 'finance.manage');
alter table public.order_transitions enable row level security;
create policy catalog_read on public.order_transitions for select to authenticated using (true);
revoke insert, update, delete on public.order_transitions from anon, authenticated;

-- Criação de pedido: preços vêm do cadastro (nunca do cliente); totais calculados aqui.
create or replace function public.create_order(
  p_org uuid, p_customer uuid, p_items jsonb, p_discount_cents bigint default 0, p_shipping_cents bigint default 0,
  p_notes text default null, p_address_id uuid default null, p_deal uuid default null, p_seller uuid default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  oid uuid;
  it jsonb;
  qty int;
  pid uuid; kid uuid;
  pname text; price bigint;
  subtotal bigint := 0;
  addr jsonb;
  seller uuid := coalesce(p_seller, auth.uid());
begin
  if not private.has_permission(p_org, 'orders.create') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if not exists (select 1 from public.customers where id = p_customer and organization_id = p_org) then
    raise exception 'cliente não encontrado' using errcode = 'P0002';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 100 then
    raise exception 'o pedido precisa de 1 a 100 itens' using errcode = '23514';
  end if;
  if p_seller is not null and p_seller <> auth.uid() and not private.has_permission(p_org, 'orders.manage') then
    raise exception 'sem permissão para atribuir o pedido a outro vendedor' using errcode = '42501';
  end if;
  if seller is not null and not private.is_active_member(p_org, seller) then
    raise exception 'vendedor não é membro ativo' using errcode = '23514';
  end if;
  if p_deal is not null and not exists (select 1 from public.deals where id = p_deal and organization_id = p_org) then
    raise exception 'negócio não encontrado' using errcode = 'P0002';
  end if;
  if p_address_id is not null then
    select jsonb_build_object('zip', zip, 'street', street, 'number', number, 'complement', complement,
                              'district', district, 'city', city, 'state', state)
      into addr from public.customer_addresses where id = p_address_id and customer_id = p_customer and organization_id = p_org;
    if addr is null then raise exception 'endereço não encontrado' using errcode = 'P0002'; end if;
  end if;

  insert into public.orders (organization_id, number, customer_id, seller_user_id, deal_id, subtotal_cents, discount_cents,
                             shipping_cents, total_cents, shipping_address, notes)
  values (p_org, private.next_number(p_org, 'order'), p_customer, seller, p_deal, 0, 0, 0, 0, addr, nullif(trim(p_notes), ''))
  returning id into oid;

  for it in select * from jsonb_array_elements(p_items) loop
    qty := (it->>'quantity')::int;
    pid := nullif(it->>'product_id', '')::uuid;
    kid := nullif(it->>'kit_id', '')::uuid;
    if qty is null or qty < 1 or qty > 1000 then raise exception 'quantidade inválida' using errcode = '23514'; end if;
    if (pid is null) = (kid is null) then raise exception 'item precisa de produto ou kit' using errcode = '23514'; end if;
    if pid is not null then
      select name, price_cents into pname, price from public.products where id = pid and organization_id = p_org and active;
    else
      select name, price_cents into pname, price from public.kits where id = kid and organization_id = p_org and active;
    end if;
    if pname is null then raise exception 'produto ou kit inexistente ou inativo' using errcode = 'P0002'; end if;
    insert into public.order_items (organization_id, order_id, product_id, kit_id, description, quantity, unit_price_cents, total_cents)
    values (p_org, oid, pid, kid, pname, qty, price, qty::bigint * price);
    subtotal := subtotal + qty::bigint * price;
    pname := null;
  end loop;

  if p_discount_cents < 0 or p_shipping_cents < 0 then raise exception 'valores negativos não são permitidos' using errcode = '23514'; end if;
  if p_discount_cents > subtotal then raise exception 'desconto maior que o subtotal' using errcode = '23514'; end if;

  update public.orders set subtotal_cents = subtotal, discount_cents = p_discount_cents, shipping_cents = p_shipping_cents,
         total_cents = subtotal - p_discount_cents + p_shipping_cents
   where id = oid;
  insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status)
  values (p_org, oid, 'commercial', null, 'draft');
  return oid;
end $$;

-- Transição de estado validada pela tabela order_transitions
create or replace function public.order_transition(p_org uuid, p_order uuid, p_axis text, p_to text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  cur text;
  perm text;
begin
  select * into o from public.orders where id = p_order and organization_id = p_org for update;
  if o.id is null then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  cur := case p_axis when 'commercial' then o.commercial_status when 'logistics' then o.logistics_status
                     when 'financial' then o.financial_status end;
  if cur is null then raise exception 'eixo inválido' using errcode = '23514'; end if;
  if p_axis <> 'commercial' and o.commercial_status <> 'confirmed' then
    raise exception 'o pedido precisa estar confirmado' using errcode = '23514';
  end if;
  select permission into perm from public.order_transitions where axis = p_axis and from_status = cur and to_status = p_to;
  if perm is null then raise exception 'transição não permitida: % → %', cur, p_to using errcode = '23514'; end if;
  if not private.has_permission(p_org, perm) then raise exception 'sem permissão' using errcode = '42501'; end if;

  if p_axis = 'commercial' then
    update public.orders set commercial_status = p_to,
      confirmed_at = case when p_to = 'confirmed' then now() else confirmed_at end,
      canceled_at = case when p_to = 'canceled' then now() else canceled_at end
     where id = p_order;
  elsif p_axis = 'logistics' then
    update public.orders set logistics_status = p_to,
      delivered_at = case when p_to = 'delivered' then now() else delivered_at end
     where id = p_order;
  else
    update public.orders set financial_status = p_to,
      received_cents = case when p_to = 'refunded' then 0 else received_cents end
     where id = p_order;
  end if;

  insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note)
  values (p_org, p_order, p_axis, cur, p_to, nullif(trim(p_note), ''));
  perform private.emit_event(p_org, 'order.' || p_axis || '_status_changed', 'orders', p_order::text,
    jsonb_build_object('order_id', p_order, 'from', cur, 'to', p_to, 'actor_user_id', auth.uid()),
    'order-status:' || p_order || ':' || (select max(id) from public.order_status_history where order_id = p_order));
end $$;

-- Recebimento (total ou parcial). Valor em centavos, validado aqui.
create or replace function public.order_receive(p_org uuid, p_order uuid, p_amount_cents bigint, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  newv bigint;
  st text;
begin
  if not private.has_permission(p_org, 'finance.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order and organization_id = p_org for update;
  if o.id is null then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  if o.commercial_status <> 'confirmed' then raise exception 'o pedido precisa estar confirmado' using errcode = '23514'; end if;
  if o.financial_status not in ('to_receive', 'partially_received', 'frustrated') then
    raise exception 'pedido não aceita recebimento no estado atual' using errcode = '23514';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 then raise exception 'valor inválido' using errcode = '23514'; end if;
  newv := o.received_cents + p_amount_cents;
  if newv > o.total_cents then raise exception 'valor maior que o saldo a receber' using errcode = '23514'; end if;
  st := case when newv = o.total_cents then 'received' else 'partially_received' end;
  update public.orders set received_cents = newv, financial_status = st,
         received_at = case when st = 'received' then now() else received_at end
   where id = p_order;
  insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, amount_cents, note)
  values (p_org, p_order, 'financial', o.financial_status, st, p_amount_cents, nullif(trim(p_note), ''));
  perform private.emit_event(p_org, 'order.financial_status_changed', 'orders', p_order::text,
    jsonb_build_object('order_id', p_order, 'from', o.financial_status, 'to', st, 'amount_cents', p_amount_cents, 'actor_user_id', auth.uid()),
    'order-status:' || p_order || ':' || (select max(id) from public.order_status_history where order_id = p_order));
end $$;

-- Pedidos só mudam pelas funções acima (nenhuma política de escrita direta).
create or replace function private.orders_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'pedidos não são apagados; cancele o pedido' using errcode = '42501'; end if;
  return new;
end $$;
alter function private.orders_guard() set search_path = '';
create trigger orders_no_delete before delete on public.orders for each row execute function private.orders_guard();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.customers enable row level security;
alter table public.customer_private enable row level security;
alter table public.customer_addresses enable row level security;
alter table public.products enable row level security;
alter table public.kits enable row level security;
alter table public.kit_items enable row level security;
alter table public.pipelines enable row level security;
alter table public.pipeline_stages enable row level security;
alter table public.deals enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_status_history enable row level security;

create policy cust_select on public.customers for select to authenticated using (private.has_permission(organization_id, 'customers.read'));
create policy cust_insert on public.customers for insert to authenticated with check (private.has_permission(organization_id, 'customers.manage'));
create policy cust_update on public.customers for update to authenticated
  using (private.has_permission(organization_id, 'customers.manage')) with check (private.has_permission(organization_id, 'customers.manage'));

create policy cpriv_select on public.customer_private for select to authenticated using (private.has_permission(organization_id, 'customers.pii'));
create policy cpriv_write on public.customer_private for all to authenticated
  using (private.has_permission(organization_id, 'customers.pii') and private.has_permission(organization_id, 'customers.manage'))
  with check (private.has_permission(organization_id, 'customers.pii') and private.has_permission(organization_id, 'customers.manage'));

create policy caddr_select on public.customer_addresses for select to authenticated using (private.has_permission(organization_id, 'customers.pii'));
create policy caddr_write on public.customer_addresses for all to authenticated
  using (private.has_permission(organization_id, 'customers.pii') and private.has_permission(organization_id, 'customers.manage'))
  with check (private.has_permission(organization_id, 'customers.pii') and private.has_permission(organization_id, 'customers.manage'));

create policy prod_select on public.products for select to authenticated
  using (private.has_permission(organization_id, 'products.read') or private.has_permission(organization_id, 'orders.read'));
create policy prod_insert on public.products for insert to authenticated with check (private.has_permission(organization_id, 'products.manage'));
create policy prod_update on public.products for update to authenticated
  using (private.has_permission(organization_id, 'products.manage')) with check (private.has_permission(organization_id, 'products.manage'));

create policy kit_select on public.kits for select to authenticated
  using (private.has_permission(organization_id, 'products.read') or private.has_permission(organization_id, 'orders.read'));
create policy kit_insert on public.kits for insert to authenticated with check (private.has_permission(organization_id, 'products.manage'));
create policy kit_update on public.kits for update to authenticated
  using (private.has_permission(organization_id, 'products.manage')) with check (private.has_permission(organization_id, 'products.manage'));
create policy kititem_select on public.kit_items for select to authenticated
  using (private.has_permission(organization_id, 'products.read') or private.has_permission(organization_id, 'orders.read'));
create policy kititem_write on public.kit_items for all to authenticated
  using (private.has_permission(organization_id, 'products.manage')) with check (private.has_permission(organization_id, 'products.manage'));

create policy pipe_select on public.pipelines for select to authenticated using (private.has_permission(organization_id, 'crm.read'));
create policy pipe_write on public.pipelines for all to authenticated
  using (private.has_permission(organization_id, 'crm.manage')) with check (private.has_permission(organization_id, 'crm.manage'));
create policy stage_select on public.pipeline_stages for select to authenticated using (private.has_permission(organization_id, 'crm.read'));
create policy stage_write on public.pipeline_stages for all to authenticated
  using (private.has_permission(organization_id, 'crm.manage')) with check (private.has_permission(organization_id, 'crm.manage'));

-- Negócios: quem vê o CRM cria; altera o próprio negócio (ou qualquer um com crm.manage)
create policy deal_select on public.deals for select to authenticated using (private.has_permission(organization_id, 'crm.read'));
create policy deal_insert on public.deals for insert to authenticated with check (private.has_permission(organization_id, 'crm.read'));
create policy deal_update on public.deals for update to authenticated
  using (private.has_permission(organization_id, 'crm.manage')
         or (private.has_permission(organization_id, 'crm.read') and (owner_user_id = auth.uid() or created_by = auth.uid())))
  with check (private.has_permission(organization_id, 'crm.read'));

create policy order_select on public.orders for select to authenticated using (private.has_permission(organization_id, 'orders.read'));
create policy oitem_select on public.order_items for select to authenticated using (private.has_permission(organization_id, 'orders.read'));
create policy ohist_select on public.order_status_history for select to authenticated using (private.has_permission(organization_id, 'orders.read'));
-- Sem políticas de escrita em orders/order_items/order_status_history: só pelas funções acima.
revoke insert, update, delete on public.orders, public.order_items, public.order_status_history from anon, authenticated;

revoke execute on function public.create_order(uuid, uuid, jsonb, bigint, bigint, text, uuid, uuid, uuid) from public, anon;
revoke execute on function public.order_transition(uuid, uuid, text, text, text) from public, anon;
revoke execute on function public.order_receive(uuid, uuid, bigint, text) from public, anon;
grant execute on function public.create_order(uuid, uuid, jsonb, bigint, bigint, text, uuid, uuid, uuid) to authenticated, service_role;
grant execute on function public.order_transition(uuid, uuid, text, text, text) to authenticated, service_role;
grant execute on function public.order_receive(uuid, uuid, bigint, text) to authenticated, service_role;
