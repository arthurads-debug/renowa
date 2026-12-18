-- =====================================================================
-- 123log (fulfillment): o pedido confirmado no Nutra vai para a 123log e a entrega volta sozinha.
-- Documentação oficial lida em 18/12/2026: https://app.123log.com.br/api/docs/ (API v1; ver INTEGRATIONS.md).
-- - Chave da API no Supabase Vault (private.log123_links), nunca em tabela aberta nem na tela.
-- - Cada produto/kit do Nutra é ligado a uma oferta da 123log: lá, código desconhecido CRIA uma oferta nova,
--   por isso item sem ligação não é enviado.
-- - Não há webhook: a rotina de cada minuto envia a fila e consulta a situação dos envios abertos.
-- - Número lá = NUTRA-<número do pedido>: repetir o envio dá 409 e não duplica.
-- - Pedido da AfterPay nunca é enviado (a entrega dele já é cuidada por lá).
-- =====================================================================

alter table public.integration_connections drop constraint integration_connections_provider_check;
alter table public.integration_connections add constraint integration_connections_provider_check check (provider in (
  'supabase', 'redis', 'whatsapp_cloud', 'meta_ads', 'google_ads', 'paylog', 'ai', 'invoice_provider', '123log'));
alter table public.tracking_events drop constraint tracking_events_source_check;
alter table public.tracking_events add constraint tracking_events_source_check check (source in ('manual', 'paylog', '123log'));

create table private.log123_links (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  token_id uuid,
  after_pay boolean not null default false,
  auto_send boolean not null default false,
  last_ok_at timestamptz,
  last_error text check (last_error is null or length(last_error) <= 500),
  catalog_at timestamptz,
  updated_at timestamptz not null default now()
);
revoke all on private.log123_links from public, anon, authenticated;

-- Ofertas e estoque lidos da 123log (cópia para a tela)
create table public.log123_offers (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null check (length(code) between 1 and 100),
  name text not null check (length(name) between 1 and 255),
  price_cents bigint not null default 0,
  contents text check (contents is null or length(contents) <= 500),
  primary key (organization_id, code)
);
create table public.log123_stock (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null check (length(code) between 1 and 255),
  name text not null check (length(name) between 1 and 255),
  quantity integer not null,
  primary key (organization_id, code)
);
-- Produto ou kit do Nutra → código da oferta na 123log
create table public.log123_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id uuid,
  kit_id uuid,
  offer_code text not null check (length(offer_code) between 1 and 100),
  updated_at timestamptz not null default now(),
  check ((product_id is null) <> (kit_id is null)),
  foreign key (organization_id, product_id) references public.products(organization_id, id) on delete cascade,
  foreign key (organization_id, kit_id) references public.kits(organization_id, id) on delete cascade
);
create unique index log123_items_product on public.log123_items (organization_id, product_id) where product_id is not null;
create unique index log123_items_kit on public.log123_items (organization_id, kit_id) where kit_id is not null;

create table public.log123_shipments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  order_id uuid not null,
  remote_number text not null check (length(remote_number) between 3 and 60),
  -- queued: na fila · sending: em envio · sent: está na 123log · error: não enviado · suspending/suspended: cancelamento · canceled: nem chegou a ir
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'error', 'suspending', 'suspended', 'canceled')),
  remote_status text check (remote_status is null or length(remote_status) <= 40),
  message text check (message is null or length(message) <= 500),
  attempts int not null default 0,
  next_at timestamptz not null default now(),
  checked_at timestamptz,
  last_event_key text,
  nfe_key text,
  nfe_next_at timestamptz not null default now(),
  suspend_reason text check (suspend_reason is null or length(suspend_reason) <= 255),
  requested_by uuid references public.profiles(id) default auth.uid(),
  sent_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id),
  unique (organization_id, remote_number),
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete cascade
);
create index log123_shipments_work on public.log123_shipments (organization_id, next_at) where closed_at is null;
create trigger log123_shipments_touch before update on public.log123_shipments for each row execute function private.touch_updated_at();
create trigger log123_shipments_audit_i after insert on public.log123_shipments for each row execute function private.audit_emit('log123.shipment');
create trigger log123_shipments_audit_u after update on public.log123_shipments for each row
  when (old.status is distinct from new.status) execute function private.audit_emit('log123.shipment');

alter table public.log123_offers enable row level security;
alter table public.log123_stock enable row level security;
alter table public.log123_items enable row level security;
alter table public.log123_shipments enable row level security;
create policy log123_offers_select on public.log123_offers for select to authenticated using (private.has_permission(organization_id, 'integrations.read'));
create policy log123_stock_select on public.log123_stock for select to authenticated
  using (private.has_permission(organization_id, 'integrations.read') or private.has_permission(organization_id, 'logistics.read'));
create policy log123_items_select on public.log123_items for select to authenticated using (private.has_permission(organization_id, 'integrations.read'));
create policy log123_shipments_select on public.log123_shipments for select to authenticated using (private.has_permission(organization_id, 'orders.read'));
revoke insert, update, delete on public.log123_offers, public.log123_stock, public.log123_items, public.log123_shipments from anon, authenticated;
grant select on public.log123_offers, public.log123_stock, public.log123_items, public.log123_shipments to authenticated;

-- ---------------------------------------------------------------------
-- Conexão (tela de Integrações)
-- ---------------------------------------------------------------------
create or replace function public.log123_save(p_org uuid, p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare l private.log123_links; v text := regexp_replace(trim(coalesce(p_token, '')), '^Api-Key\s+', '', 'i');
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then
    raise exception 'a organização de demonstração não se conecta a contas reais' using errcode = '42501';
  end if;
  if length(v) < 16 or length(v) > 500 or v !~ '^[!-~]+$' then raise exception 'chave inválida: copie de novo do painel da 123log' using errcode = '23514'; end if;
  insert into private.log123_links (organization_id) values (p_org) on conflict do nothing;
  select * into l from private.log123_links where organization_id = p_org for update;
  if l.token_id is not null and exists (select 1 from vault.secrets where id = l.token_id) then
    perform vault.update_secret(l.token_id, v);
  else
    l.token_id := vault.create_secret(v, 'nutra_log123_' || replace(gen_random_uuid()::text, '-', ''), '123log (Nutra)');
  end if;
  update private.log123_links set token_id = l.token_id, last_ok_at = null, last_error = null, catalog_at = null, updated_at = now()
   where organization_id = p_org;
  insert into public.integration_connections (organization_id, provider, status) values (p_org, '123log', 'awaiting_credentials')
  on conflict (organization_id, provider) do update set status = 'awaiting_credentials', last_error = null;
end $$;

create or replace function public.log123_options(p_org uuid, p_after_pay boolean, p_auto_send boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  update private.log123_links set after_pay = p_after_pay, auto_send = p_auto_send, updated_at = now()
   where organization_id = p_org and token_id is not null;
  if not found then raise exception 'conecte a 123log antes' using errcode = '23514'; end if;
end $$;

create or replace function public.log123_disconnect(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare l private.log123_links;
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.log123_shipments where organization_id = p_org and status in ('sending', 'suspending')) then
    raise exception 'há envios ou cancelamentos em andamento; tente de novo em alguns minutos' using errcode = '23514';
  end if;
  delete from private.log123_links where organization_id = p_org returning * into l;
  if l.token_id is not null then delete from vault.secrets where id = l.token_id; end if;
  delete from public.log123_offers where organization_id = p_org;
  delete from public.log123_stock where organization_id = p_org;
  update public.log123_shipments set status = 'error', message = 'A 123log foi desconectada antes do envio.' where organization_id = p_org and status = 'queued';
  update public.integration_connections set status = 'awaiting_credentials', last_error = null where organization_id = p_org and provider = '123log';
end $$;

-- Situação para a tela (nunca devolve a chave)
create or replace function public.log123_status(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare l private.log123_links;
begin
  if not (private.has_permission(p_org, 'integrations.read') or private.has_permission(p_org, 'orders.read')) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  select * into l from private.log123_links where organization_id = p_org;
  return jsonb_build_object('has_token', l.token_id is not null, 'after_pay', coalesce(l.after_pay, false), 'auto_send', coalesce(l.auto_send, false),
    'last_ok_at', l.last_ok_at, 'last_error', l.last_error, 'catalog_at', l.catalog_at,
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
  delete from public.log123_items where organization_id = p_org and (product_id = p_product or kit_id = p_kit);
  if c is not null then
    insert into public.log123_items (organization_id, product_id, kit_id, offer_code) values (p_org, p_product, p_kit, c);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Pedido → envio
-- ---------------------------------------------------------------------
-- O que impede o envio (null = pode ir)
create or replace function private.log123_problem(p_org uuid, p_order uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare o public.orders; a jsonb; faltam text;
begin
  select * into o from public.orders where id = p_order and organization_id = p_org;
  if o.id is null then return 'pedido não encontrado'; end if;
  if o.external_source is not null then return 'pedido da AfterPay: a entrega já é cuidada por lá'; end if;
  if o.commercial_status <> 'confirmed' then return 'confirme o pedido antes de enviar'; end if;
  if o.logistics_status <> 'awaiting_shipment' then return 'esse pedido já saiu de "Aguardando envio"'; end if;
  a := coalesce(o.shipping_address, '{}'::jsonb);
  if coalesce(a ->> 'street', '') = '' or coalesce(a ->> 'number', '') = '' or coalesce(a ->> 'district', '') = '' or coalesce(a ->> 'city', '') = ''
     or coalesce(a ->> 'state', '') !~ '^[A-Za-z]{2}$' or regexp_replace(coalesce(a ->> 'zip', ''), '\D', '', 'g') !~ '^[0-9]{8}$' then
    return 'falta o endereço completo de entrega (CEP, rua, número, bairro, cidade e UF)';
  end if;
  if not exists (select 1 from public.order_items where order_id = o.id) then return 'pedido sem itens'; end if;
  select string_agg(distinct i.description, ', ') into faltam from public.order_items i
   where i.order_id = o.id and not exists (select 1 from public.log123_items m where m.organization_id = p_org
     and (m.product_id = i.product_id or m.kit_id = i.kit_id));
  if faltam is not null then return left('ligue o produto a uma oferta da 123log em Integrações › 123log: ' || faltam, 400); end if;
  return null;
end $$;

create or replace function public.log123_send(p_org uuid, p_order uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s public.log123_shipments; num bigint; prob text; sid uuid;
begin
  if not (private.has_permission(p_org, 'logistics.manage') or private.has_permission(p_org, 'orders.manage')) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if not exists (select 1 from private.log123_links where organization_id = p_org and token_id is not null) then
    raise exception 'conecte a 123log em Integrações antes de enviar' using errcode = '23514';
  end if;
  select number into num from public.orders where id = p_order and organization_id = p_org for update;
  if num is null then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  select * into s from public.log123_shipments where order_id = p_order for update;
  if s.id is not null and s.status not in ('error', 'canceled') then
    raise exception '%', case s.status when 'suspended' then 'o envio foi cancelado na 123log e o número não pode ser reutilizado'
      else 'esse pedido já foi enviado para a 123log' end using errcode = '23505';
  end if;
  prob := private.log123_problem(p_org, p_order);
  if prob is not null then raise exception '%', prob using errcode = '23514'; end if;
  insert into public.log123_shipments (organization_id, order_id, remote_number) values (p_org, p_order, 'NUTRA-' || num)
  on conflict (order_id) do update set status = 'queued', message = null, attempts = 0, next_at = now(), suspend_reason = null, closed_at = null, requested_by = auth.uid()
  returning id into sid;
  return sid;
end $$;

create or replace function public.log123_suspend(p_org uuid, p_order uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s public.log123_shipments; r text := trim(coalesce(p_reason, ''));
begin
  if not (private.has_permission(p_org, 'logistics.manage') or private.has_permission(p_org, 'orders.manage')) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if length(r) < 3 or length(r) > 255 then raise exception 'escreva o motivo (3 a 255 letras)' using errcode = '23514'; end if;
  select * into s from public.log123_shipments where order_id = p_order and organization_id = p_org for update;
  if s.id is null then raise exception 'esse pedido não foi enviado para a 123log' using errcode = 'P0002'; end if;
  if s.status in ('suspending', 'suspended', 'canceled') then raise exception 'o envio já está cancelado' using errcode = '23514'; end if;
  perform private.log123_stop(s.id, r);
  return s.id;
end $$;

-- Para o envio: o que não saiu é só cancelado; o que já foi é suspenso na 123log pela rotina
create or replace function private.log123_stop(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.log123_shipments set
    status = case when status = 'sent' then 'suspending' when status = 'sending' then status
                  when status = 'error' and attempts = 0 or status = 'queued' and attempts = 0 then 'canceled' else 'suspending' end,
    suspend_reason = left(p_reason, 255), attempts = case when status = 'sending' then attempts else 0 end,
    next_at = case when status = 'sending' then next_at else now() end, message = null
   where id = p_id and status in ('queued', 'sending', 'sent', 'error');
  update public.log123_shipments set closed_at = now() where id = p_id and status = 'canceled';
end $$;

-- Confirmou → entra na fila (se a empresa ligou o envio automático); cancelou → para o envio. Nunca impede a mudança do pedido.
create or replace function private.orders_log123() returns trigger
language plpgsql security definer set search_path = '' as $$
declare prob text; sid uuid;
begin
  if new.commercial_status = 'confirmed' and new.external_source is null
     and exists (select 1 from private.log123_links where organization_id = new.organization_id and token_id is not null and auto_send) then
    prob := private.log123_problem(new.organization_id, new.id);
    insert into public.log123_shipments (organization_id, order_id, remote_number, status, message)
    values (new.organization_id, new.id, 'NUTRA-' || new.number, case when prob is null then 'queued' else 'error' end, prob)
    on conflict (order_id) do nothing returning id into sid;
    if prob is not null and sid is not null then perform private.log123_warn(sid); end if;
  elsif new.commercial_status = 'canceled' then
    select id into sid from public.log123_shipments where order_id = new.id;
    if sid is not null then perform private.log123_stop(sid, 'Pedido cancelado no Nutra'); end if;
  end if;
  return null;
end $$;
create trigger orders_log123 after update of commercial_status on public.orders for each row
  when (old.commercial_status is distinct from new.commercial_status and coalesce(current_setting('nutra.quiet', true), '') <> 'on')
  execute function private.orders_log123();

-- Aviso para quem pediu o envio e para quem vendeu
create or replace function private.log123_warn(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.log123_shipments; o public.orders; u uuid;
begin
  select * into s from public.log123_shipments where id = p_id;
  select * into o from public.orders where id = s.order_id;
  for u in select distinct x from unnest(array[s.requested_by, o.seller_user_id]) x where x is not null loop
    perform private.notify(s.organization_id, u, 'logistics.log123', 'Pedido #' || o.number || ' parado na 123log',
      left(coalesce(s.message, 'Confira o envio do pedido.'), 200), '/pedidos/' || o.id);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Somente serviço (rotina de cada minuto)
-- ---------------------------------------------------------------------
create or replace function private.log123_service() returns void language plpgsql set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
end $$;

create or replace function public.log123_targets() returns table (organization_id uuid, token text, catalog_due boolean)
language plpgsql security definer set search_path = '' as $$
begin
  perform private.log123_service();
  return query select l.organization_id, d.decrypted_secret::text, (l.catalog_at is null or l.catalog_at < now() - interval '15 minutes')
    from private.log123_links l join vault.decrypted_secrets d on d.id = l.token_id
    join public.organizations g on g.id = l.organization_id where not g.is_demo;
end $$;

-- Resultado da conversa com a 123log (só vira "conectado" depois de uma resposta boa de verdade)
create or replace function public.log123_mark(p_org uuid, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.log123_service();
  update private.log123_links set last_error = left(p_error, 500), last_ok_at = case when p_error is null then now() else last_ok_at end
   where organization_id = p_org;
  update public.integration_connections set status = case when p_error is null then 'connected' else 'error' end, last_tested_at = now(), last_error = left(p_error, 500)
   where organization_id = p_org and provider = '123log'
     and (p_error is distinct from last_error or status <> case when p_error is null then 'connected' else 'error' end or last_tested_at < now() - interval '1 hour');
end $$;

create or replace function public.log123_catalog_save(p_org uuid, p_offers jsonb, p_stock jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.log123_service();
  if not exists (select 1 from private.log123_links where organization_id = p_org for update) then return; end if;
  delete from public.log123_offers where organization_id = p_org;
  insert into public.log123_offers (organization_id, code, name, price_cents, contents)
  select distinct on (x ->> 'code') p_org, x ->> 'code', left(x ->> 'name', 255), coalesce((x ->> 'price_cents')::bigint, 0), left(x ->> 'contents', 500)
    from jsonb_array_elements(p_offers) x where length(x ->> 'code') between 1 and 100 and coalesce(x ->> 'name', '') <> '';
  delete from public.log123_stock where organization_id = p_org;
  insert into public.log123_stock (organization_id, code, name, quantity)
  select distinct on (x ->> 'code') p_org, x ->> 'code', left(x ->> 'name', 255), (x ->> 'quantity')::int
    from jsonb_array_elements(p_stock) x where length(x ->> 'code') between 1 and 255 and coalesce(x ->> 'name', '') <> '';
  update private.log123_links set catalog_at = now() where organization_id = p_org;
end $$;

-- Reserva trabalho: enviar, suspender, informar NF-e ou consultar. Trabalho preso volta em 5 minutos.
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
      'items', (select jsonb_agg(jsonb_build_object('code', m.offer_code, 'name', i.description, 'quantity', i.quantity,
                  'unit_cents', i.unit_price_cents, 'total_cents', i.total_cents))
                from public.order_items i left join public.log123_items m on m.organization_id = p_org
                  and (m.product_id = i.product_id or m.kit_id = i.kit_id) where i.order_id = o.id));
  end loop;
end $$;

-- Resposta do envio ou da suspensão. ok = feito · retry = tenta de novo · error = precisa de alguém
create or replace function public.log123_result(p_id uuid, p_kind text, p_outcome text, p_message text, p_nfe text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.log123_shipments; m text := left(nullif(trim(p_message), ''), 500);
begin
  perform private.log123_service();
  select * into s from public.log123_shipments where id = p_id for update;
  if s.id is null then return; end if;
  if p_kind = 'send' and s.status = 'sending' then
    if p_outcome = 'ok' then
      update public.log123_shipments set status = case when suspend_reason is null then 'sent' else 'suspending' end, sent_at = coalesce(sent_at, now()),
        message = null, attempts = 0, nfe_key = coalesce(p_nfe, nfe_key), next_at = now() + case when suspend_reason is null then interval '2 minutes' else interval '0' end
       where id = p_id;
    elsif p_outcome = 'retry' and s.attempts < 10 then
      -- continua "sending": uma tentativa sem resposta pode ter criado o pedido lá
      update public.log123_shipments set message = m, next_at = now() + least(60, power(2, s.attempts)::int) * interval '1 minute' where id = p_id;
    else
      update public.log123_shipments set status = case when suspend_reason is null then 'error' else 'suspending' end, message = m, next_at = now() where id = p_id;
      if s.suspend_reason is null then perform private.log123_warn(p_id); end if;
    end if;
  elsif p_kind = 'suspend' and s.status = 'suspending' then
    if p_outcome = 'ok' then
      update public.log123_shipments set status = 'suspended', remote_status = 'suspended', message = null, closed_at = now() where id = p_id;
    elsif p_outcome = 'absent' then
      update public.log123_shipments set status = 'canceled', message = null, closed_at = now() where id = p_id;
    elsif p_outcome = 'retry' and s.attempts < 10 then
      update public.log123_shipments set message = m, next_at = now() + least(60, power(2, s.attempts)::int) * interval '1 minute' where id = p_id;
    else
      update public.log123_shipments set status = 'sent', suspend_reason = null, attempts = 0, next_at = now(),
        message = left('Não foi possível cancelar: ' || coalesce(m, 'recusado pela 123log'), 500) where id = p_id;
      perform private.log123_warn(p_id);
    end if;
  elsif p_kind = 'check' and s.status = 'sent' then
    update public.log123_shipments set next_at = now() + interval '30 minutes', message = coalesce(m, message) where id = p_id;
  elsif p_kind = 'nfe' then
    update public.log123_shipments set nfe_key = case when p_outcome = 'ok' then p_nfe else nfe_key end,
      nfe_next_at = now() + case when p_outcome = 'retry' then interval '30 minutes' else interval '10 years' end,
      message = case when p_outcome = 'ok' then message else coalesce(left('Nota fiscal: ' || m, 500), message) end where id = p_id;
  end if;
end $$;

-- Leva o pedido até a situação informada, passando pelas etapas que faltarem; nunca volta atrás
create or replace function private.log123_move(p_org uuid, p_order uuid, p_to text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare cur text; step text;
begin
  select logistics_status into cur from public.orders where id = p_order;
  if cur = p_to or cur in ('delivered', 'returned') then return; end if;
  if p_to = 'posted' and cur <> 'awaiting_shipment' or p_to = 'in_transit' and cur not in ('awaiting_shipment', 'posted', 'incident')
     or p_to = 'out_for_delivery' and cur = 'returning' then return; end if;
  foreach step in array case p_to when 'returned' then array['posted', 'returning', 'returned'] when 'returning' then array['posted', 'returning']
      when 'posted' then array['posted'] when 'in_transit' then array['posted', 'in_transit'] else array['posted', 'in_transit', p_to] end loop
    select logistics_status into cur from public.orders where id = p_order;
    -- já dá para ir direto ao destino? então não passa pela etapa do meio
    if step <> p_to and exists (select 1 from public.order_transitions where axis = 'logistics' and from_status = cur and to_status = p_to) then continue; end if;
    perform private.logistics_auto(p_org, p_order, step, p_note);
  end loop;
end $$;

-- Situação consultada na 123log
create or replace function public.log123_apply(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.log123_shipments; st text := left(p ->> 'status', 40); code text; ekey text; d text; tz text; at timestamptz; problem text; tgt text := p ->> 'target'; ls text;
begin
  perform private.log123_service();
  select * into s from public.log123_shipments where id = p_id for update;
  if s.id is null or s.status <> 'sent' then return; end if;
  perform 1 from public.orders where id = s.order_id for update;
  code := upper(trim(coalesce(p ->> 'tracking_code', '')));
  update public.orders set tracking_code = case when code ~ '^[A-Z0-9-]{4,40}$' then code else tracking_code end,
         carrier = case when length(trim(coalesce(p ->> 'carrier', ''))) between 2 and 60 then trim(p ->> 'carrier') else carrier end
   where id = s.order_id;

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
  update public.log123_shipments set remote_status = st, last_event_key = coalesce(ekey, last_event_key), checked_at = now(),
    message = case when problem is not null then problem when message like 'Nota fiscal:%' or message like 'Não foi possível cancelar:%' then message end,
    next_at = now() + interval '30 minutes',
    closed_at = case when ls in ('delivered', 'returned') or st in ('cancelled', 'suspended', 'returned')
      or sent_at < now() - interval '120 days' then now() end
   where id = p_id;
  if problem is not null and problem is distinct from s.message then perform private.log123_warn(p_id); end if;
end $$;

do $$
declare f text;
begin
  foreach f in array array['log123_save(uuid, text)', 'log123_options(uuid, boolean, boolean)', 'log123_disconnect(uuid)', 'log123_status(uuid)',
      'log123_map(uuid, uuid, uuid, text)', 'log123_send(uuid, uuid)', 'log123_suspend(uuid, uuid, text)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
  foreach f in array array['log123_targets()', 'log123_mark(uuid, text)', 'log123_catalog_save(uuid, jsonb, jsonb)', 'log123_claim(uuid, integer)',
      'log123_result(uuid, text, text, text, text)', 'log123_apply(uuid, jsonb)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['log123_problem(uuid, uuid)', 'log123_stop(uuid, text)', 'orders_log123()', 'log123_warn(uuid)', 'log123_service()',
      'log123_move(uuid, uuid, text, text)'] loop
    execute format('revoke execute on function private.%s from public, anon, authenticated', f);
    execute format('grant execute on function private.%s to service_role', f);
  end loop;
end $$;
