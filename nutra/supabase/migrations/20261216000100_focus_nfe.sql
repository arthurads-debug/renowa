-- =====================================================================
-- Notas fiscais pela Focus NFe (NF-e modelo 55). Documentação oficial lida em 08/12/2026 (ver INTEGRATIONS.md):
-- doc.focusnfe.com.br (emitir_nfe, consultar_nfe, cancelar_nfe, referencia, autenticacao, webhooks) e
-- campos.focusnfe.com.br/nfe/NotaFiscalXML.html.
-- - Token da Focus (um por ambiente: homologação ou produção) fica no Supabase Vault.
-- - Configuração fiscal (CNPJ, NCM, CFOP, CSOSN, PIS/COFINS) é da empresa, definida com o contador.
-- - O pedido gera uma "emissão" (ref alfanumérica única); a rotina envia, consulta e cancela na Focus.
-- - Nota autorizada em PRODUÇÃO vira registro em public.invoices; homologação é só teste (sem valor fiscal).
-- =====================================================================

create table private.focus_links (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  token_id uuid,
  environment text not null default 'homologacao' check (environment in ('homologacao', 'producao')),
  last_ok_at timestamptz,
  last_error text check (last_error is null or length(last_error) <= 500),
  updated_at timestamptz not null default now()
);
revoke all on private.focus_links from public, anon, authenticated;

create table public.fiscal_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  cnpj text not null check (cnpj ~ '^[0-9]{14}$'),
  state text not null check (state ~ '^[A-Z]{2}$'),
  operation_nature text not null default 'Venda de mercadoria' check (length(trim(operation_nature)) between 2 and 60),
  ncm text not null check (ncm ~ '^[0-9]{8}$'),
  cfop_internal text not null default '5102' check (cfop_internal ~ '^5[0-9]{3}$'),
  cfop_interstate text not null default '6102' check (cfop_interstate ~ '^6[0-9]{3}$'),
  icms_csosn text not null default '102' check (icms_csosn in ('102', '103', '300', '400')),
  icms_origin smallint not null default 0 check (icms_origin between 0 and 8),
  pis_cst text not null default '49' check (pis_cst ~ '^[0-9]{2}$'),
  cofins_cst text not null default '49' check (cofins_cst ~ '^[0-9]{2}$'),
  unit text not null default 'UN' check (unit ~ '^[A-Za-z]{1,6}$'),
  buyer_presence smallint not null default 3 check (buyer_presence in (1, 2, 3, 4, 9)),
  payment_code text not null default '99' check (payment_code in ('01', '03', '04', '15', '17', '20', '99')),
  send_email boolean not null default true,
  updated_by uuid references public.profiles(id) default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.fiscal_settings enable row level security;
create policy fiscal_settings_select on public.fiscal_settings for select to authenticated
  using (private.has_permission(organization_id, 'invoices.manage'));
revoke insert, update, delete on public.fiscal_settings from anon, authenticated;
grant select on public.fiscal_settings to authenticated;

create table public.nfe_emissions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  order_id uuid not null,
  ref text not null check (ref ~ '^[A-Za-z0-9]{8,40}$'),
  environment text not null check (environment in ('homologacao', 'producao')),
  status text not null default 'queued' check (status in ('queued', 'processing', 'authorized', 'error', 'canceled')),
  message text check (message is null or length(message) <= 1000),
  access_key text check (access_key is null or access_key ~ '^[0-9]{44}$'),
  number bigint,
  series integer,
  danfe_path text check (danfe_path is null or (danfe_path ~ '^/arquivos/[A-Za-z0-9/._-]+$' and danfe_path !~ '\.\.')),
  xml_path text check (xml_path is null or (xml_path ~ '^/arquivos/[A-Za-z0-9/._-]+$' and xml_path !~ '\.\.')),
  invoice_id uuid references public.invoices(id) on delete set null,
  cancel_state text check (cancel_state is null or cancel_state in ('requested', 'sending')),
  cancel_reason text check (cancel_reason is null or length(cancel_reason) between 15 and 255),
  attempts int not null default 0,
  requested_by uuid references public.profiles(id) default auth.uid(),
  authorized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, ref),
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete cascade
);
create unique index nfe_emissions_active on public.nfe_emissions (order_id, environment) where status in ('queued', 'processing', 'authorized', 'error');
create index nfe_emissions_work on public.nfe_emissions (status, updated_at) where status in ('queued', 'processing') or cancel_state is not null;
create index nfe_emissions_org on public.nfe_emissions (organization_id, created_at desc);
create trigger nfe_emissions_touch before update on public.nfe_emissions for each row execute function private.touch_updated_at();
create trigger nfe_emissions_audit after insert or update on public.nfe_emissions for each row execute function private.audit_emit('nfe', '');
alter table public.nfe_emissions enable row level security;
create policy nfe_emissions_select on public.nfe_emissions for select to authenticated
  using (private.has_permission(organization_id, 'invoices.manage') or private.has_permission(organization_id, 'finance.read'));
revoke insert, update, delete on public.nfe_emissions from anon, authenticated;
grant select on public.nfe_emissions to authenticated;

-- ---------------------------------------------------------------------
-- Conexão (tela de Integrações)
-- ---------------------------------------------------------------------
create or replace function public.focus_save(p_org uuid, p_env text, p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare l private.focus_links; v text := trim(coalesce(p_token, ''));
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then
    raise exception 'a organização de demonstração não se conecta a contas reais' using errcode = '42501';
  end if;
  if p_env not in ('homologacao', 'producao') then raise exception 'ambiente inválido' using errcode = '23514'; end if;
  if length(v) < 16 or length(v) > 200 or v !~ '^[A-Za-z0-9_-]+$' then raise exception 'token inválido: copie de novo do painel da Focus' using errcode = '23514'; end if;
  insert into private.focus_links (organization_id, environment) values (p_org, p_env) on conflict do nothing;
  select * into l from private.focus_links where organization_id = p_org for update;
  if l.token_id is not null and exists (select 1 from vault.secrets where id = l.token_id) then
    perform vault.update_secret(l.token_id, v);
  else
    l.token_id := vault.create_secret(v, 'nutra_focus_token_' || replace(gen_random_uuid()::text, '-', ''), 'Focus NFe (Nutra)');
  end if;
  update private.focus_links set token_id = l.token_id, environment = p_env, last_ok_at = null, last_error = null, updated_at = now()
   where organization_id = p_org;
  insert into public.integration_connections (organization_id, provider, status, config)
  values (p_org, 'invoice_provider', 'awaiting_credentials', jsonb_build_object('mode', 'focus', 'environment', p_env))
  on conflict (organization_id, provider) do update set status = 'awaiting_credentials', last_error = null,
    config = public.integration_connections.config || jsonb_build_object('mode', 'focus', 'environment', p_env);
end $$;

create or replace function public.focus_disconnect(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare l private.focus_links;
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.nfe_emissions where organization_id = p_org and (status in ('queued', 'processing') or cancel_state is not null)) then
    raise exception 'há notas sendo processadas; espere terminar para desconectar' using errcode = '23514';
  end if;
  delete from private.focus_links where organization_id = p_org returning * into l;
  if l.token_id is not null then delete from vault.secrets where id = l.token_id; end if;
  update public.integration_connections set status = 'awaiting_credentials', last_error = null
   where organization_id = p_org and provider = 'invoice_provider';
end $$;

create or replace function public.focus_status(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare l private.focus_links;
begin
  if not (private.has_permission(p_org, 'integrations.read') or private.has_permission(p_org, 'invoices.manage')) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  select * into l from private.focus_links where organization_id = p_org;
  return jsonb_build_object(
    'has_token', l.token_id is not null, 'environment', coalesce(l.environment, 'homologacao'),
    'last_ok_at', l.last_ok_at, 'last_error', l.last_error,
    'has_settings', exists (select 1 from public.fiscal_settings where organization_id = p_org),
    'authorized', (select count(*) from public.nfe_emissions where organization_id = p_org and status = 'authorized'),
    'pending', (select count(*) from public.nfe_emissions where organization_id = p_org and status in ('queued', 'processing')),
    'errors', (select count(*) from public.nfe_emissions where organization_id = p_org and status = 'error'));
end $$;

create or replace function public.fiscal_settings_save(p_org uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'invoices.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  insert into public.fiscal_settings (organization_id, cnpj, state, operation_nature, ncm, cfop_internal, cfop_interstate, icms_csosn,
                                      icms_origin, pis_cst, cofins_cst, unit, buyer_presence, payment_code, send_email, updated_by, updated_at)
  values (p_org, p ->> 'cnpj', upper(p ->> 'state'), trim(p ->> 'operation_nature'), p ->> 'ncm', p ->> 'cfop_internal', p ->> 'cfop_interstate',
          p ->> 'icms_csosn', (p ->> 'icms_origin')::smallint, p ->> 'pis_cst', p ->> 'cofins_cst', upper(p ->> 'unit'),
          (p ->> 'buyer_presence')::smallint, p ->> 'payment_code', coalesce((p ->> 'send_email')::boolean, true), auth.uid(), now())
  on conflict (organization_id) do update set cnpj = excluded.cnpj, state = excluded.state, operation_nature = excluded.operation_nature,
    ncm = excluded.ncm, cfop_internal = excluded.cfop_internal, cfop_interstate = excluded.cfop_interstate, icms_csosn = excluded.icms_csosn,
    icms_origin = excluded.icms_origin, pis_cst = excluded.pis_cst, cofins_cst = excluded.cofins_cst, unit = excluded.unit,
    buyer_presence = excluded.buyer_presence, payment_code = excluded.payment_code, send_email = excluded.send_email,
    updated_by = auth.uid(), updated_at = now();
end $$;

-- ---------------------------------------------------------------------
-- Pedido → emissão (usuário). Confere o que a SEFAZ exige antes de enviar.
-- ---------------------------------------------------------------------
create or replace function public.nfe_request(p_org uuid, p_order uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  l private.focus_links; o public.orders; e public.nfe_emissions; doc text; a jsonb; rid uuid;
begin
  if not private.has_permission(p_org, 'invoices.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into l from private.focus_links where organization_id = p_org;
  if l.token_id is null then raise exception 'conecte a Focus NFe em Integrações antes de emitir' using errcode = '23514'; end if;
  if not exists (select 1 from public.fiscal_settings where organization_id = p_org) then
    raise exception 'preencha os dados fiscais (CNPJ, NCM, CFOP) antes de emitir' using errcode = '23514';
  end if;
  select * into o from public.orders where id = p_order and organization_id = p_org for update;
  if o.id is null then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  if o.commercial_status <> 'confirmed' then raise exception 'só pedidos confirmados recebem nota' using errcode = '23514'; end if;
  if o.total_cents <= 0 then raise exception 'pedido sem valor' using errcode = '23514'; end if;
  if not exists (select 1 from public.order_items where order_id = o.id) then raise exception 'pedido sem itens' using errcode = '23514'; end if;
  if l.environment = 'producao' and exists (select 1 from public.invoices where order_id = o.id and status = 'issued') then
    raise exception 'esse pedido já tem nota emitida' using errcode = '23505';
  end if;
  select cpf into doc from public.customer_private where customer_id = o.customer_id;
  if doc is null then raise exception 'falta o CPF do cliente (cadastre na ficha do cliente)' using errcode = '23514'; end if;
  a := coalesce(nullif(o.shipping_address, '{}'::jsonb), (select to_jsonb(x) from public.customer_addresses x
         where x.customer_id = o.customer_id order by x.is_default desc, x.created_at limit 1));
  if a is null or coalesce(a ->> 'street', '') = '' or coalesce(a ->> 'city', '') = '' or coalesce(a ->> 'state', '') !~ '^[A-Z]{2}$'
     or coalesce(a ->> 'district', '') = '' then
    raise exception 'falta o endereço completo de entrega (rua, número, bairro, cidade e UF)' using errcode = '23514';
  end if;

  select * into e from public.nfe_emissions where order_id = o.id and environment = l.environment
     and status in ('queued', 'processing', 'authorized', 'error') for update;
  if e.id is not null and e.status <> 'error' then
    raise exception '%', case e.status when 'authorized' then 'esse pedido já tem nota autorizada' else 'a nota desse pedido já está sendo emitida' end
      using errcode = '23505';
  end if;
  if e.id is not null then
    -- rejeitada: a Focus aceita reenviar com a mesma referência
    update public.nfe_emissions set status = 'queued', message = null, requested_by = auth.uid() where id = e.id;
    return e.id;
  end if;
  rid := gen_random_uuid();
  insert into public.nfe_emissions (id, organization_id, order_id, ref, environment, requested_by)
  values (rid, p_org, o.id, 'NUTRA' || upper(substr(replace(rid::text, '-', ''), 1, 20)), l.environment, auth.uid());
  return rid;
end $$;

create or replace function public.nfe_cancel_request(p_org uuid, p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare r text := trim(coalesce(p_reason, ''));
begin
  if not private.has_permission(p_org, 'invoices.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if length(r) < 15 or length(r) > 255 then raise exception 'explique o motivo (entre 15 e 255 caracteres)' using errcode = '23514'; end if;
  update public.nfe_emissions set cancel_state = 'requested', cancel_reason = r, message = null
   where id = p_id and organization_id = p_org and status = 'authorized' and cancel_state is null;
  if not found then raise exception 'nota não encontrada, não autorizada ou já em cancelamento' using errcode = 'P0002'; end if;
end $$;

-- ---------------------------------------------------------------------
-- Serviço (rotina): credencial, trabalho pendente e resultado
-- ---------------------------------------------------------------------
create or replace function public.focus_credentials(p_org uuid) returns table (token text, environment text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query
    select (select d.decrypted_secret from vault.decrypted_secrets d where d.id = l.token_id), l.environment
      from private.focus_links l join public.organizations o on o.id = l.organization_id
     where l.organization_id = p_org and not o.is_demo;
end $$;

-- Reserva o trabalho (envio, consulta ou cancelamento) para que duas rodadas não façam o mesmo pedido à Focus.
create or replace function public.nfe_claim_work(p_limit int) returns table (id uuid, organization_id uuid, kind text, ref text, environment text, data jsonb)
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query
  with picked as (
    select e.id, case when e.cancel_state = 'requested' then 'cancel' when e.status = 'queued' then 'send' else 'check' end as kind
      from public.nfe_emissions e join private.focus_links l on l.organization_id = e.organization_id and l.token_id is not null
     where (e.status = 'queued' or e.cancel_state = 'requested'
            or (e.status = 'processing' and e.updated_at < now() - interval '15 seconds')
            or (e.cancel_state = 'sending' and e.updated_at < now() - interval '10 minutes'))
     order by e.updated_at
     limit greatest(1, least(coalesce(p_limit, 20), 50))
     for update of e skip locked
  ), upd as (
    update public.nfe_emissions e set
      status = case when p.kind = 'send' then 'processing' else e.status end,
      cancel_state = case when p.kind = 'cancel' then 'sending' else e.cancel_state end,
      attempts = e.attempts + case when p.kind = 'send' then 1 else 0 end,
      updated_at = now()
      from picked p where e.id = p.id
    returning e.*, p.kind as pkind
  )
  select u.id, u.organization_id, u.pkind, u.ref, u.environment,
    case when u.pkind = 'send' then private.nfe_payload_data(u.id) when u.pkind = 'cancel' then jsonb_build_object('reason', u.cancel_reason) else '{}'::jsonb end
    from upd u;
end $$;

-- Dados do pedido para montar a NF-e (o formato da Focus é montado no servidor, em TypeScript).
create or replace function private.nfe_payload_data(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'environment', e.environment,
    'order', jsonb_build_object('number', o.number, 'subtotal_cents', o.subtotal_cents, 'discount_cents', o.discount_cents,
                                'shipping_cents', o.shipping_cents, 'total_cents', o.total_cents, 'received', o.financial_status = 'received'),
    'customer', jsonb_build_object('name', c.name, 'email', c.email, 'phone', c.phone, 'cpf', cp.cpf),
    'address', coalesce(nullif(o.shipping_address, '{}'::jsonb), (select to_jsonb(x) - 'id' - 'organization_id' - 'customer_id' from public.customer_addresses x
                 where x.customer_id = o.customer_id order by x.is_default desc, x.created_at limit 1)),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('description', i.description, 'quantity', i.quantity, 'unit_price_cents', i.unit_price_cents,
                'total_cents', i.total_cents, 'code', coalesce(p.sku, k.sku, 'ITEM')) order by i.id), '[]'::jsonb)
                from public.order_items i left join public.products p on p.id = i.product_id left join public.kits k on k.id = i.kit_id
               where i.order_id = o.id),
    'settings', to_jsonb(s) - 'organization_id' - 'updated_by' - 'updated_at')
  from public.nfe_emissions e
  join public.orders o on o.id = e.order_id
  join public.customers c on c.id = o.customer_id
  left join public.customer_private cp on cp.customer_id = c.id
  join public.fiscal_settings s on s.organization_id = e.organization_id
  where e.id = p_id;
$$;

-- Resultado vindo da Focus. p_status: processing | authorized | error | canceled | cancel_error | retry | cancel_retry
create or replace function public.nfe_apply(p_id uuid, p_status text, p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare e public.nfe_emissions; o public.orders; inv uuid; msg text := left(nullif(trim(coalesce(p ->> 'message', '')), ''), 1000);
  k text := nullif(regexp_replace(coalesce(p ->> 'access_key', ''), '[^0-9]', '', 'g'), '');
  dp text := nullif(p ->> 'danfe_path', ''); xp text := nullif(p ->> 'xml_path', '');
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into e from public.nfe_emissions where id = p_id for update;
  if e.id is null then return 'emissão não encontrada'; end if;
  if dp is not null and (dp !~ '^/arquivos/[A-Za-z0-9/._-]+$' or dp ~ '\.\.') then dp := null; end if;
  if xp is not null and (xp !~ '^/arquivos/[A-Za-z0-9/._-]+$' or xp ~ '\.\.') then xp := null; end if;

  if p_status = 'processing' then
    update public.nfe_emissions set status = 'processing', message = msg where id = p_id and status in ('queued', 'processing');
  elsif p_status = 'retry' then
    update public.nfe_emissions set status = case when status = 'processing' and attempts < 20 then 'queued' else status end, message = msg
     where id = p_id and status in ('queued', 'processing');
  elsif p_status = 'error' then
    update public.nfe_emissions set status = 'error', message = coalesce(msg, 'nota rejeitada') where id = p_id and status in ('queued', 'processing');
  elsif p_status = 'authorized' then
    if e.status = 'authorized' then return 'já autorizada'; end if;
    if k is null or length(k) <> 44 or coalesce((p ->> 'number')::bigint, 0) <= 0 then
      update public.nfe_emissions set message = 'resposta da Focus sem chave ou número; nova consulta em seguida' where id = p_id;
      return 'incompleto';
    end if;
    select * into o from public.orders where id = e.order_id;
    if e.environment = 'producao' and not exists (select 1 from public.invoices where order_id = e.order_id and status = 'issued') then
      insert into public.invoices (organization_id, order_id, number, series, access_key, issued_on, amount_cents, created_by)
      values (e.organization_id, e.order_id, (p ->> 'number')::bigint, coalesce((p ->> 'series')::int, 1), k,
              (now() at time zone 'America/Belem')::date, o.total_cents, e.requested_by)
      on conflict do nothing
      returning id into inv;
    end if;
    update public.nfe_emissions set status = 'authorized', message = msg, access_key = k, number = (p ->> 'number')::bigint,
      series = coalesce((p ->> 'series')::int, 1), danfe_path = dp, xml_path = xp, invoice_id = coalesce(inv, invoice_id), authorized_at = now()
     where id = p_id;
  elsif p_status = 'canceled' then
    update public.nfe_emissions set status = 'canceled', cancel_state = null, message = msg where id = p_id;
    if e.invoice_id is not null then
      update public.invoices set status = 'canceled', cancel_reason = e.cancel_reason, canceled_at = now()
       where id = e.invoice_id and status = 'issued';
    end if;
  elsif p_status = 'cancel_error' then
    update public.nfe_emissions set cancel_state = null, message = coalesce(msg, 'a SEFAZ recusou o cancelamento') where id = p_id;
  elsif p_status = 'cancel_retry' then
    update public.nfe_emissions set cancel_state = 'requested', message = msg where id = p_id and cancel_state = 'sending';
  else
    return 'situação desconhecida';
  end if;
  return p_status;
end $$;

-- Registro da última conversa com a Focus (aparece na tela de Integrações)
create or replace function public.focus_mark(p_org uuid, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  update private.focus_links set last_ok_at = case when p_error is null then now() else last_ok_at end,
    last_error = left(p_error, 500), updated_at = now() where organization_id = p_org;
  if p_error is null then
    update public.integration_connections set status = 'connected', last_tested_at = now(), last_error = null
     where organization_id = p_org and provider = 'invoice_provider';
  else
    update public.integration_connections set last_error = left(p_error, 300) where organization_id = p_org and provider = 'invoice_provider';
  end if;
end $$;

revoke execute on function public.focus_save(uuid, text, text), public.focus_disconnect(uuid), public.focus_status(uuid),
  public.fiscal_settings_save(uuid, jsonb), public.nfe_request(uuid, uuid), public.nfe_cancel_request(uuid, uuid, text) from public, anon;
grant execute on function public.focus_save(uuid, text, text), public.focus_disconnect(uuid), public.focus_status(uuid),
  public.fiscal_settings_save(uuid, jsonb), public.nfe_request(uuid, uuid), public.nfe_cancel_request(uuid, uuid, text) to authenticated, service_role;
revoke execute on function public.focus_credentials(uuid), public.nfe_claim_work(int), public.nfe_apply(uuid, text, jsonb), public.focus_mark(uuid, text),
  private.nfe_payload_data(uuid) from public, anon, authenticated;
grant execute on function public.focus_credentials(uuid), public.nfe_claim_work(int), public.nfe_apply(uuid, text, jsonb), public.focus_mark(uuid, text) to service_role;
