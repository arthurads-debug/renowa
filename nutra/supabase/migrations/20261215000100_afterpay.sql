-- =====================================================================
-- AfterPay (Paylog AfterPay, afterpaylog.com): pedidos criados lá entram no Nutra e acompanham a situação.
-- Documentação oficial lida em 08/12/2026: /docs/webhooks (contrato canônico, HMAC) e /docs (API v1, OpenAPI).
-- - Webhook de saída da AfterPay → /api/webhooks/afterpay/{organização}, assinado com o segredo do webhook.
-- - Token da API v1 → importação do histórico e conferência periódica (updated_since).
-- - Segredo e token ficam no Supabase Vault (cifrados), nunca em tabela aberta.
-- - Histórico entra "em silêncio": sem notificações, sem baixa de estoque, sem eventos para automações/Meta.
-- - Pedido é identificado pelo código público da AfterPay (ORD-...): nada duplica.
-- =====================================================================

-- Pedidos de origem externa
alter table public.orders
  add column external_source text check (external_source is null or external_source in ('afterpay')),
  add column external_code text check (external_code is null or external_code ~ '^[A-Z]{2,4}-[A-Za-z0-9-]{2,40}$'),
  add column external_status text check (external_status is null or length(external_status) <= 40),
  add column external_seller_code text check (external_seller_code is null or length(external_seller_code) <= 40);
create unique index orders_external on public.orders (organization_id, external_source, external_code) where external_code is not null;

-- Silêncio na importação do histórico: notificações e estoque não disparam quando nutra.quiet = on (só na transação).
drop trigger orders_notify on public.orders;
create trigger orders_notify after update on public.orders for each row
  when (coalesce(current_setting('nutra.quiet', true), '') <> 'on') execute function private.orders_notify();
drop trigger orders_stock on public.orders;
create trigger orders_stock after update of commercial_status on public.orders for each row
  when (old.commercial_status is distinct from new.commercial_status and coalesce(current_setting('nutra.quiet', true), '') <> 'on')
  execute function private.orders_stock();
drop trigger order_items_stock on public.order_items;
create trigger order_items_stock after insert on public.order_items for each row
  when (coalesce(current_setting('nutra.quiet', true), '') <> 'on') execute function private.order_items_stock();

-- Credenciais (Vault) e estado da sincronização
create table private.afterpay_links (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  webhook_secret_id uuid,
  api_token_id uuid,
  account_label text check (account_label is null or length(account_label) <= 160),
  sync_cursor timestamptz,
  sync_page int not null default 1,
  history_done_at timestamptz,
  last_sync_at timestamptz,
  last_webhook_at timestamptz,
  last_error text check (last_error is null or length(last_error) <= 500),
  updated_at timestamptz not null default now()
);
revoke all on private.afterpay_links from public, anon, authenticated;

-- Eventos recebidos (deduplicação por idempotency_key)
create table private.afterpay_events (
  idempotency_key text primary key check (length(idempotency_key) between 8 and 100),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  event text not null,
  order_code text,
  result text,
  received_at timestamptz not null default now()
);
create index afterpay_events_org on private.afterpay_events (organization_id, received_at desc);
revoke all on private.afterpay_events from public, anon, authenticated;

-- Pessoas da AfterPay (produtor, operador, atendente) e a quem correspondem no Nutra
create table public.afterpay_people (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null check (code ~ '^[A-Z]{2,4}-[A-Za-z0-9-]{2,40}$'),
  role text check (role is null or length(role) <= 40),
  user_id uuid references public.profiles(id),
  orders int not null default 0,
  first_seen_at timestamptz not null default now(),
  primary key (organization_id, code)
);
alter table public.afterpay_people enable row level security;
create policy afterpay_people_select on public.afterpay_people for select to authenticated
  using (private.has_permission(organization_id, 'integrations.read'));
revoke insert, update, delete on public.afterpay_people from anon, authenticated;

-- ---------------------------------------------------------------------
-- Conexão (tela de Integrações): guardar/remover segredo e token
-- ---------------------------------------------------------------------
create or replace function private.afterpay_vault_put(cur uuid, v text, label text) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  if cur is not null and exists (select 1 from vault.secrets where id = cur) then
    perform vault.update_secret(cur, v);
    return cur;
  end if;
  return vault.create_secret(v, label || '_' || replace(gen_random_uuid()::text, '-', ''), 'AfterPay (Nutra)');
end $$;

create or replace function public.afterpay_save(p_org uuid, p_kind text, p_value text) returns void
language plpgsql security definer set search_path = '' as $$
declare l private.afterpay_links; v text := trim(coalesce(p_value, ''));
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then
    raise exception 'a organização de demonstração não se conecta a contas reais' using errcode = '42501';
  end if;
  if p_kind not in ('webhook_secret', 'api_token') then raise exception 'tipo inválido' using errcode = '23514'; end if;
  if length(v) < 16 or length(v) > 500 or v ~ '\s' then raise exception 'valor inválido: copie de novo da AfterPay' using errcode = '23514'; end if;
  insert into private.afterpay_links (organization_id) values (p_org) on conflict do nothing;
  select * into l from private.afterpay_links where organization_id = p_org for update;
  if p_kind = 'webhook_secret' then
    update private.afterpay_links set webhook_secret_id = private.afterpay_vault_put(l.webhook_secret_id, v, 'nutra_afterpay_webhook'),
           last_error = null, updated_at = now() where organization_id = p_org;
  else
    update private.afterpay_links set api_token_id = private.afterpay_vault_put(l.api_token_id, v, 'nutra_afterpay_token'),
           last_error = null, updated_at = now() where organization_id = p_org;
  end if;
  insert into public.integration_connections (organization_id, provider, status, config)
  values (p_org, 'paylog', 'awaiting_credentials', jsonb_build_object('mode', 'afterpay'))
  on conflict (organization_id, provider) do update set config = public.integration_connections.config || jsonb_build_object('mode', 'afterpay');
end $$;

create or replace function public.afterpay_disconnect(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare l private.afterpay_links;
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  delete from private.afterpay_links where organization_id = p_org returning * into l;
  if l.webhook_secret_id is not null then delete from vault.secrets where id = l.webhook_secret_id; end if;
  if l.api_token_id is not null then delete from vault.secrets where id = l.api_token_id; end if;
  update public.integration_connections set status = 'awaiting_credentials', last_error = null
   where organization_id = p_org and provider = 'paylog';
end $$;

-- Situação para a tela (nunca devolve segredo nem token)
create or replace function public.afterpay_status(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare l private.afterpay_links;
begin
  if not private.has_permission(p_org, 'integrations.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into l from private.afterpay_links where organization_id = p_org;
  return jsonb_build_object(
    'has_secret', l.webhook_secret_id is not null, 'has_token', l.api_token_id is not null,
    'account', l.account_label, 'history_done_at', l.history_done_at, 'last_sync_at', l.last_sync_at,
    'last_webhook_at', l.last_webhook_at, 'last_error', l.last_error,
    'orders', (select count(*) from public.orders where organization_id = p_org and external_source = 'afterpay'),
    'events_24h', (select count(*) from private.afterpay_events where organization_id = p_org and received_at > now() - interval '24 hours'),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object('event', e.event, 'order', e.order_code, 'result', e.result, 'at', e.received_at)
                 order by e.received_at desc), '[]'::jsonb)
                 from (select * from private.afterpay_events where organization_id = p_org order by received_at desc limit 10) e));
end $$;

-- ---------------------------------------------------------------------
-- Serviço: credenciais para o servidor falar com a AfterPay / validar a assinatura
-- ---------------------------------------------------------------------
create or replace function public.afterpay_credentials(p_org uuid) returns table (webhook_secret text, api_token text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query
    select (select d.decrypted_secret from vault.decrypted_secrets d where d.id = l.webhook_secret_id),
           (select d.decrypted_secret from vault.decrypted_secrets d where d.id = l.api_token_id)
      from private.afterpay_links l join public.organizations o on o.id = l.organization_id
     where l.organization_id = p_org and not o.is_demo;
end $$;

create or replace function public.afterpay_sync_targets() returns table (organization_id uuid, cursor_at timestamptz, page int, history boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query
    select l.organization_id, l.sync_cursor, l.sync_page, l.history_done_at is null
      from private.afterpay_links l join public.organizations o on o.id = l.organization_id
     where l.api_token_id is not null and not o.is_demo
       and (l.last_sync_at is null or l.last_sync_at < now() - case when l.history_done_at is null then interval '0 seconds' else interval '9 minutes' end)
     order by l.last_sync_at nulls first
     limit 5;
end $$;

create or replace function public.afterpay_sync_save(p_org uuid, p_cursor timestamptz, p_page int, p_done boolean, p_account text, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  update private.afterpay_links set
    sync_cursor = coalesce(p_cursor, sync_cursor), sync_page = greatest(1, coalesce(p_page, 1)),
    history_done_at = case when p_done and history_done_at is null then now() else history_done_at end,
    account_label = coalesce(left(nullif(trim(p_account), ''), 160), account_label),
    last_sync_at = now(), last_error = left(p_error, 500), updated_at = now()
   where organization_id = p_org;
  if p_error is null then
    update public.integration_connections set status = 'connected', last_tested_at = now(), last_error = null
     where organization_id = p_org and provider = 'paylog';
  else
    update public.integration_connections set last_error = left(p_error, 300) where organization_id = p_org and provider = 'paylog';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Aplica um pedido da AfterPay (webhook ou listagem). Somente serviço.
-- p_order: objeto "order" canônico (code, author, sub_author, customer{...}, items[], amount_total_cents).
-- p_extra: tracking_code, carrier, payment_status, created_at, label.
-- p_quiet: histórico (sem notificações, estoque nem rastreio detalhado).
-- ---------------------------------------------------------------------
create or replace function public.afterpay_apply(p_org uuid, p_key text, p_status text, p_order jsonb, p_extra jsonb, p_at timestamptz, p_quiet boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_code text := upper(trim(coalesce(p_order ->> 'code', '')));
  st text := lower(trim(coalesce(p_status, '')));
  pay text := lower(coalesce(p_extra ->> 'payment_status', ''));
  v_at timestamptz := least(coalesce(p_at, now()), now());
  created timestamptz := least(coalesce(nullif(p_extra ->> 'created_at', '')::timestamptz, p_at, now()), now());
  label text := left(coalesce(nullif(trim(p_extra ->> 'label'), ''), p_status), 300);
  trk text := nullif(upper(regexp_replace(coalesce(p_extra ->> 'tracking_code', ''), '[^A-Za-z0-9-]', '', 'g')), '');
  cu jsonb := coalesce(p_order -> 'customer', '{}'::jsonb);
  ad jsonb := coalesce(p_order #> '{customer,address}', '{}'::jsonb);
  com text; lg text; fin text;
  o public.orders; oid uuid; cid uuid; pid uuid; seller uuid; scode text; srole text;
  v_phone text; doc text; mail text; nm text; addr jsonb; line text; street text; num text; zip text;
  it jsonb; qty int; unit bigint; price bigint; n int; pname text; pcode text; sub bigint := 0; total bigint;
  rank_cur int; rank_new int; res text; prev_st text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then return 'organização de demonstração'; end if;

  if p_key is not null then
    insert into private.afterpay_events (idempotency_key, organization_id, event, order_code) values (left(p_key, 100), p_org, left(st, 40), nullif(v_code, ''))
    on conflict do nothing;
    if not found then return 'repetido'; end if;
    update private.afterpay_links set last_webhook_at = now() where organization_id = p_org;
    update public.integration_connections set status = 'connected', last_tested_at = now(), last_error = null
     where organization_id = p_org and provider = 'paylog';
  end if;
  if v_code !~ '^[A-Z]{2,4}-[A-Z0-9-]{2,40}$' then
    res := case when v_code = '' then 'teste recebido' else 'código de pedido inválido' end;
    if p_key is not null then update private.afterpay_events set result = res where idempotency_key = left(p_key, 100); end if;
    return res;
  end if;

  -- Situação da AfterPay → três eixos do Nutra (null = não mexe)
  com := case when st = 'cancelado_sem_custo' then 'canceled'
              when st in ('cadastrado', 'aguardando_endereco', 'aguardando_documento', 'aguardando_dados_empresa') then 'draft'
              when st in ('aprovado', 'preparando', 'em_transito', 'rota_entrega', 'entregue', 'aguardando_retirada', 'reportado', 'concluido',
                          'ao_remetente', 'frustrado', 'furtado', 'proof_of_delivery', 'delayed') then 'confirmed' end;
  lg := case st when 'aprovado' then 'awaiting_shipment' when 'preparando' then 'awaiting_shipment' when 'em_transito' then 'in_transit'
                when 'rota_entrega' then 'out_for_delivery' when 'aguardando_retirada' then 'awaiting_pickup' when 'entregue' then 'delivered'
                when 'proof_of_delivery' then 'delivered' when 'concluido' then 'delivered' when 'furtado' then 'delivered'
                when 'ao_remetente' then 'returning' when 'frustrado' then 'returned' when 'reportado' then 'incident' end;
  fin := case when st = 'concluido' or pay = 'paid' then 'received' when st in ('frustrado', 'furtado') then 'frustrated' end;

  -- Quem vendeu: atendente/operador, senão o produtor
  scode := upper(nullif(trim(coalesce(p_order #>> '{sub_author,code}', '')), ''));
  srole := nullif(p_order #>> '{sub_author,role}', '');
  if scode is null then scode := upper(nullif(trim(coalesce(p_order #>> '{author,code}', '')), '')); srole := nullif(p_order #>> '{author,role}', ''); end if;
  if scode is not null and scode ~ '^[A-Z]{2,4}-[A-Z0-9-]{2,40}$' then
    insert into public.afterpay_people (organization_id, code, role) values (p_org, scode, left(srole, 40)) on conflict (organization_id, code) do nothing;
    select ap.user_id into seller from public.afterpay_people ap where ap.organization_id = p_org and ap.code = scode;
    if seller is not null and not private.is_active_member(p_org, seller) then seller := null; end if;
  else scode := null; end if;

  select * into o from public.orders where organization_id = p_org and external_source = 'afterpay' and external_code = v_code for update;
  prev_st := o.external_status; -- null em pedido novo: a conferência periódica repete pedidos sem mudança e não deve duplicar o rastreio

  if o.id is null then
    if com is null then com := 'confirmed'; end if;
    -- Cliente: telefone, CPF ou e-mail; senão cria
    nm := left(coalesce(nullif(trim(cu ->> 'name'), ''), 'Cliente ' || v_code), 160);
    if length(trim(nm)) < 2 then nm := 'Cliente ' || v_code; end if;
    v_phone := regexp_replace(coalesce(cu ->> 'phone', ''), '[^0-9]', '', 'g');
    if length(v_phone) in (10, 11) then v_phone := '+55' || v_phone; elsif length(v_phone) between 12 and 13 and v_phone like '55%' then v_phone := '+' || v_phone; else v_phone := null; end if;
    doc := regexp_replace(coalesce(cu ->> 'document', ''), '[^0-9]', '', 'g'); if length(doc) <> 11 then doc := null; end if;
    mail := lower(nullif(trim(cu ->> 'email'), ''));
    if mail is not null and (length(mail) > 254 or mail !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then mail := null; end if;
    if v_phone is not null then select id into cid from public.customers where organization_id = p_org and customers.phone = v_phone; end if;
    if cid is null and doc is not null then select customer_id into cid from public.customer_private where organization_id = p_org and cpf = doc limit 1; end if;
    if cid is null and mail is not null then select id into cid from public.customers where organization_id = p_org and lower(email) = mail limit 1; end if;
    if cid is null then
      insert into public.customers (organization_id, name, phone, email, tags, created_by) values (p_org, nm, v_phone, mail, array['afterpay'], null) returning id into cid;
      if doc is not null then insert into public.customer_private (customer_id, organization_id, cpf) values (cid, p_org, doc) on conflict do nothing; end if;
    end if;

    -- Endereço de entrega (o "line" da AfterPay junta rua e número)
    line := nullif(trim(ad ->> 'line'), '');
    zip := regexp_replace(coalesce(ad ->> 'zip', ''), '[^0-9]', '', 'g'); if length(zip) <> 8 then zip := null; end if;
    if line is not null then
      street := line; num := null;
      if line ~ '^(.+?)[,\s]+(n[º°o.]?\s*)?([0-9]+[A-Za-z]?|S/?N)$' then
        street := (regexp_match(line, '^(.+?)[,\s]+(n[º°o.]?\s*)?([0-9]+[A-Za-z]?|S/?N)$'))[1];
        num := (regexp_match(line, '^(.+?)[,\s]+(n[º°o.]?\s*)?([0-9]+[A-Za-z]?|S/?N)$'))[3];
      end if;
      addr := jsonb_strip_nulls(jsonb_build_object('zip', zip, 'street', left(street, 200), 'number', left(num, 20),
        'complement', left(nullif(trim(ad ->> 'complement'), ''), 120), 'district', left(nullif(trim(ad ->> 'neighborhood'), ''), 120),
        'city', left(nullif(trim(ad ->> 'city'), ''), 120), 'state', nullif(upper(left(trim(coalesce(ad ->> 'state', '')), 2)), '')));
    end if;

    perform set_config('nutra.quiet', case when p_quiet then 'on' else 'off' end, true);
    insert into public.orders (organization_id, number, customer_id, seller_user_id, subtotal_cents, discount_cents, shipping_cents, total_cents,
                               shipping_address, notes, created_by, created_at, external_source, external_code, external_status, external_seller_code)
    values (p_org, private.next_number(p_org, 'order'), cid, seller, 0, 0, 0, 0, addr, 'Pedido da AfterPay ' || v_code, null, created,
            'afterpay', v_code, left(st, 40), scode)
    returning * into o;

    -- Itens: cada oferta vira um item; produto pelo código (PRD-...) ou pelo nome, senão é criado
    for it in select * from jsonb_array_elements(case when jsonb_typeof(p_order -> 'items') = 'array' then p_order -> 'items' else '[]'::jsonb end) loop
      pcode := upper(nullif(trim(coalesce(it #>> '{product,code}', '')), ''));
      pname := left(coalesce(nullif(trim(it #>> '{product,name}'), ''), pcode, 'Produto AfterPay'), 160);
      price := greatest(0, coalesce(nullif(it #>> '{offer,price_cents}', '')::bigint, 0));
      n := greatest(1, least(1000, coalesce(nullif(it #>> '{offer,number_of_items}', '')::int, 1)));
      pid := null;
      if pcode is not null and pcode ~ '^[A-Za-z0-9._-]{1,40}$' then select id into pid from public.products where organization_id = p_org and sku = pcode; end if;
      if pid is null then select id into pid from public.products where organization_id = p_org and lower(name) = lower(pname) order by created_at limit 1; end if;
      if pid is null then
        insert into public.products (organization_id, sku, name, price_cents, active)
        values (p_org, coalesce(case when pcode ~ '^[A-Za-z0-9._-]{1,40}$' then pcode end, 'AP-' || substr(md5(pname), 1, 10)),
                case when length(trim(pname)) >= 2 then pname else 'Produto AfterPay' end, case when price % n = 0 then price / n else price end, true)
        on conflict (organization_id, sku) do update set name = public.products.name
        returning id into pid;
      end if;
      if price % n = 0 then qty := n; unit := price / n; else qty := 1; unit := price; end if;
      insert into public.order_items (organization_id, order_id, product_id, description, quantity, unit_price_cents, total_cents)
      values (p_org, o.id, pid, left(pname || case when qty = 1 and n > 1 then ' (' || n || ' un.)' else '' end
                                     || coalesce(' · ' || nullif(trim(it #>> '{offer,title}'), ''), ''), 200), qty, unit, qty::bigint * unit);
      sub := sub + qty::bigint * unit;
    end loop;
    total := greatest(0, coalesce(nullif(p_order ->> 'amount_total_cents', '')::bigint, sub));
    update public.orders set subtotal_cents = sub, discount_cents = greatest(0, sub - total), shipping_cents = greatest(0, total - sub), total_cents = total
     where id = o.id returning * into o;
    oid := o.id;
    res := 'pedido importado';
  else
    oid := o.id;
    perform set_config('nutra.quiet', case when p_quiet then 'on' else 'off' end, true);
    res := 'pedido atualizado';
    if o.seller_user_id is null and seller is not null then update public.orders set seller_user_id = seller where id = oid; end if;
    if o.external_seller_code is null and scode is not null then update public.orders set external_seller_code = scode where id = oid; end if;
  end if;

  -- Comercial: rascunho → confirmado; qualquer → cancelado; nunca volta
  if com = 'confirmed' and o.commercial_status = 'draft' then
    update public.orders set commercial_status = 'confirmed', confirmed_at = case when res = 'pedido importado' then created else v_at end where id = oid;
    insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note, actor_user_id, occurred_at)
    values (p_org, oid, 'commercial', 'draft', 'confirmed', 'AfterPay: ' || label, null, v_at);
  elsif com = 'canceled' and o.commercial_status <> 'canceled' then
    update public.orders set commercial_status = 'canceled', canceled_at = v_at where id = oid;
    insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note, actor_user_id, occurred_at)
    values (p_org, oid, 'commercial', o.commercial_status, 'canceled', 'AfterPay: ' || label, null, v_at);
  end if;
  select * into o from public.orders where id = oid;

  -- Logística: só avança (eventos fora de ordem não voltam a situação)
  if lg is not null and o.commercial_status = 'confirmed' and lg <> o.logistics_status then
    rank_cur := case o.logistics_status when 'awaiting_shipment' then 0 when 'posted' then 1 when 'in_transit' then 2 when 'out_for_delivery' then 3
                  when 'awaiting_pickup' then 3 when 'incident' then 2 when 'delivered' then 4 when 'returning' then 5 when 'returned' then 6 end;
    rank_new := case lg when 'awaiting_shipment' then 0 when 'posted' then 1 when 'in_transit' then 2 when 'out_for_delivery' then 3
                  when 'awaiting_pickup' then 3 when 'incident' then 2 when 'delivered' then 4 when 'returning' then 5 when 'returned' then 6 end;
    if rank_new >= rank_cur or o.logistics_status = 'incident' then
      update public.orders set logistics_status = lg,
        delivered_at = case when lg = 'delivered' then coalesce(delivered_at, v_at) else delivered_at end,
        posted_at = case when lg in ('in_transit', 'out_for_delivery', 'awaiting_pickup', 'delivered') then coalesce(posted_at, v_at) else posted_at end
       where id = oid;
      insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note, actor_user_id, occurred_at)
      values (p_org, oid, 'logistics', o.logistics_status, lg, 'AfterPay: ' || label, null, v_at);
      res := res || ' · ' || lg;
    end if;
  end if;
  select * into o from public.orders where id = oid;

  -- Financeiro: pago (concluído) quita; frustrado/furtado marca frustrado; pago depois de frustrado também quita
  if fin = 'received' and o.commercial_status = 'confirmed' and o.financial_status in ('to_receive', 'partially_received', 'frustrated') then
    update public.orders set financial_status = 'received', received_cents = total_cents, received_at = coalesce(received_at, v_at) where id = oid;
    insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, amount_cents, note, actor_user_id, occurred_at)
    values (p_org, oid, 'financial', o.financial_status, 'received', o.total_cents - o.received_cents, 'AfterPay: ' || label, null, v_at);
    res := res || ' · pago';
  elsif fin = 'frustrated' and o.commercial_status = 'confirmed' and o.financial_status in ('to_receive', 'partially_received') then
    update public.orders set financial_status = 'frustrated' where id = oid;
    insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note, actor_user_id, occurred_at)
    values (p_org, oid, 'financial', o.financial_status, 'frustrated', 'AfterPay: ' || label, null, v_at);
    res := res || ' · frustrado';
  end if;

  -- Rastreio
  update public.orders set external_status = left(st, 40),
    tracking_code = coalesce(tracking_code, case when trk ~ '^[A-Za-z0-9-]{4,40}$' then trk end),
    carrier = coalesce(carrier, nullif(left(trim(coalesce(p_extra ->> 'carrier', '')), 60), '')),
    last_tracking_at = case when p_quiet or prev_st is not distinct from st then last_tracking_at else greatest(coalesce(last_tracking_at, v_at), v_at) end
   where id = oid;
  if not p_quiet and prev_st is distinct from st and length(trim(label)) >= 2 then
    insert into public.tracking_events (organization_id, order_id, description, source, occurred_at, created_by)
    values (p_org, oid, 'AfterPay: ' || label, 'paylog', v_at, null);
  end if;
  if scode is not null and res like 'pedido importado%' then
    update public.afterpay_people set orders = orders + 1 where organization_id = p_org and code = scode;
  end if;
  perform set_config('nutra.quiet', 'off', true);

  if p_key is not null then update private.afterpay_events set result = left(res, 200) where idempotency_key = left(p_key, 100); end if;
  return res;
end $$;

-- Proprietário/gestor liga uma pessoa da AfterPay a um membro do Nutra: os pedidos dela passam a contar como dele.
create or replace function public.afterpay_person_link(p_org uuid, p_code text, p_user uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_user is not null and not private.is_active_member(p_org, p_user) then raise exception 'não é membro ativo' using errcode = '23514'; end if;
  update public.afterpay_people set user_id = p_user where organization_id = p_org and code = upper(trim(p_code));
  if not found then raise exception 'pessoa não encontrada' using errcode = 'P0002'; end if;
  update public.orders set seller_user_id = p_user
   where organization_id = p_org and external_source = 'afterpay' and external_seller_code = upper(trim(p_code));
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function private.afterpay_vault_put(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.afterpay_save(uuid, text, text), public.afterpay_disconnect(uuid), public.afterpay_status(uuid),
  public.afterpay_person_link(uuid, text, uuid) from public, anon;
grant execute on function public.afterpay_save(uuid, text, text), public.afterpay_disconnect(uuid), public.afterpay_status(uuid),
  public.afterpay_person_link(uuid, text, uuid) to authenticated, service_role;
revoke execute on function public.afterpay_credentials(uuid), public.afterpay_sync_targets(), public.afterpay_sync_save(uuid, timestamptz, int, boolean, text, text),
  public.afterpay_apply(uuid, text, text, jsonb, jsonb, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.afterpay_credentials(uuid), public.afterpay_sync_targets(), public.afterpay_sync_save(uuid, timestamptz, int, boolean, text, text),
  public.afterpay_apply(uuid, text, text, jsonb, jsonb, timestamptz, boolean) to service_role;
