-- =====================================================================
-- AfterPay: a listagem da API v1 (formato real visto em 08/12/2026, só estrutura) traz client/amounts/product/offer/shipping,
-- sem endereço. A leitura no servidor converte para o formato do webhook; aqui, pedido já importado sem itens
-- é completado (itens, total, recebido, telefone e endereço quando vier), sem baixa de estoque. Recomeça o histórico.
-- =====================================================================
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
  if v_code !~ '^[A-Z0-9][A-Z0-9-]{2,40}$' then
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
  if scode is not null and scode ~ '^[A-Z0-9][A-Z0-9-]{2,40}$' then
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

    oid := o.id;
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
      values (p_org, oid, pid, left(pname || case when qty = 1 and n > 1 then ' (' || n || ' un.)' else '' end
                                     || coalesce(' · ' || nullif(trim(it #>> '{offer,title}'), ''), ''), 200), qty, unit, qty::bigint * unit);
      sub := sub + qty::bigint * unit;
    end loop;
    total := greatest(0, coalesce(nullif(p_order ->> 'amount_total_cents', '')::bigint, sub));
    update public.orders set subtotal_cents = sub, discount_cents = greatest(0, sub - total), shipping_cents = greatest(0, total - sub), total_cents = total
     where id = oid returning * into o;
    res := 'pedido importado';
  else
    oid := o.id;
    perform set_config('nutra.quiet', case when p_quiet then 'on' else 'off' end, true);
    res := 'pedido atualizado';
    if o.seller_user_id is null and seller is not null then update public.orders set seller_user_id = seller where id = oid; end if;
    if o.external_seller_code is null and scode is not null then update public.orders set external_seller_code = scode where id = oid; end if;
    -- Pedido já importado sem itens (listagem antiga): completa itens, total, endereço e telefone, sem baixa de estoque
    if not exists (select 1 from public.order_items where order_id = oid) then
      line := nullif(trim(ad ->> 'line'), '');
      zip := regexp_replace(coalesce(ad ->> 'zip', ''), '[^0-9]', '', 'g'); if length(zip) <> 8 then zip := null; end if;
      if line is not null and o.shipping_address is null then
        street := line; num := null;
        if line ~ '^(.+?)[,\s]+(n[º°o.]?\s*)?([0-9]+[A-Za-z]?|S/?N)$' then
          street := (regexp_match(line, '^(.+?)[,\s]+(n[º°o.]?\s*)?([0-9]+[A-Za-z]?|S/?N)$'))[1];
          num := (regexp_match(line, '^(.+?)[,\s]+(n[º°o.]?\s*)?([0-9]+[A-Za-z]?|S/?N)$'))[3];
        end if;
        update public.orders set shipping_address = jsonb_strip_nulls(jsonb_build_object('zip', zip, 'street', left(street, 200), 'number', left(num, 20),
          'complement', left(nullif(trim(ad ->> 'complement'), ''), 120), 'district', left(nullif(trim(ad ->> 'neighborhood'), ''), 120),
          'city', left(nullif(trim(ad ->> 'city'), ''), 120), 'state', nullif(upper(left(trim(coalesce(ad ->> 'state', '')), 2)), '')))
         where id = oid;
      end if;
      v_phone := regexp_replace(coalesce(cu ->> 'phone', ''), '[^0-9]', '', 'g');
      if length(v_phone) in (10, 11) then v_phone := '+55' || v_phone; elsif length(v_phone) between 12 and 13 and v_phone like '55%' then v_phone := '+' || v_phone; else v_phone := null; end if;
      if v_phone is not null and not exists (select 1 from public.customers where organization_id = p_org and customers.phone = v_phone) then
        update public.customers set phone = v_phone where id = o.customer_id and phone is null;
      end if;
      perform set_config('nutra.quiet', 'on', true);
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
        values (p_org, oid, pid, left(pname || case when qty = 1 and n > 1 then ' (' || n || ' un.)' else '' end
                                       || coalesce(' · ' || nullif(trim(it #>> '{offer,title}'), ''), ''), 200), qty, unit, qty::bigint * unit);
        sub := sub + qty::bigint * unit;
      end loop;
      total := greatest(0, coalesce(nullif(p_order ->> 'amount_total_cents', '')::bigint, sub));
      update public.orders set subtotal_cents = sub, discount_cents = greatest(0, sub - total), shipping_cents = greatest(0, total - sub), total_cents = total
       where id = oid returning * into o;
      update public.orders set received_cents = total_cents where id = oid and financial_status = 'received' and received_cents < total_cents;
      perform set_config('nutra.quiet', case when p_quiet then 'on' else 'off' end, true);
      select * into o from public.orders where id = oid;
    end if;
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


update private.afterpay_links set history_done_at = null, sync_cursor = null, sync_page = 1, last_sync_at = null, last_error = null;
