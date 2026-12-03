-- =====================================================================
-- WhatsApp (escolher o número e responder pelo Nutra), Automações, Notas fiscais e IA
-- =====================================================================

-- ---------------------------------------------------------------------
-- WhatsApp: número ligado à organização e envio de mensagens
-- ---------------------------------------------------------------------
create unique index integration_wa_phone on public.integration_connections ((config->>'phone_number_id'))
  where provider = 'whatsapp_cloud' and config ? 'phone_number_id';

-- Liga um número (já testado pelo servidor na Cloud API) à organização
create or replace function public.whatsapp_connect(p_org uuid, p_phone_id text, p_display text, p_waba text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then
    raise exception 'a organização de demonstração não se conecta a contas reais' using errcode = '42501';
  end if;
  if p_phone_id !~ '^[0-9]{5,30}$' or coalesce(p_waba, '') !~ '^[0-9]{5,30}$' then raise exception 'número inválido' using errcode = '23514'; end if;
  if exists (select 1 from public.integration_connections where provider = 'whatsapp_cloud' and config->>'phone_number_id' = p_phone_id and organization_id <> p_org) then
    raise exception 'esse número já está ligado a outra organização' using errcode = '23505';
  end if;
  insert into public.integration_connections (organization_id, provider, status, last_tested_at, last_error, config)
  values (p_org, 'whatsapp_cloud', 'connected', now(), null,
          jsonb_build_object('phone_number_id', p_phone_id, 'display', left(coalesce(p_display, ''), 40), 'waba_id', p_waba))
  on conflict (organization_id, provider) do update
     set status = 'connected', last_tested_at = now(), last_error = null, config = excluded.config;
end $$;

create or replace function public.whatsapp_disconnect(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.integration_connections set status = 'awaiting_credentials', last_error = null, config = '{}'::jsonb
   where organization_id = p_org and provider = 'whatsapp_cloud';
end $$;

-- Falha real ao falar com a Cloud API (ex.: token revogado) aparece na tela de Integrações
create or replace function public.integration_failed(p_org uuid, p_provider text, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and not private.has_permission(p_org, 'integrations.manage')
     and not private.has_permission(p_org, 'conversations.reply') and not private.has_permission(p_org, 'ai.use') then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  update public.integration_connections set status = 'error', last_tested_at = now(), last_error = left(p_error, 500)
   where organization_id = p_org and provider = p_provider and status in ('connected', 'error');
end $$;

-- Conversa com um número (cria se não existe: mensagem enviada por automação a quem ainda não escreveu)
create or replace function private.conversation_for(p_org uuid, p_wa text, p_name text, p_customer uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  select id into cid from public.conversations where organization_id = p_org and channel = 'whatsapp' and contact_wa_id = p_wa;
  if cid is null then
    insert into public.conversations (organization_id, contact_wa_id, contact_name, customer_id, status)
    values (p_org, p_wa, left(p_name, 160), p_customer, 'pending')
    on conflict (organization_id, channel, contact_wa_id) do nothing returning id into cid;
    if cid is null then
      select id into cid from public.conversations where organization_id = p_org and channel = 'whatsapp' and contact_wa_id = p_wa;
    end if;
  end if;
  return cid;
end $$;

-- Grava a mensagem que vai sair (fila) e devolve o que o servidor precisa para enviar.
-- Pessoa: precisa poder responder o atendimento. Serviço (automações): sem verificação de pessoa.
create or replace function public.conversation_send_begin(p_org uuid, p_conv uuid, p_body text, p_kind text default 'text')
returns table (message_id bigint, wa_id text, phone_number_id text, window_open boolean)
language plpgsql security definer set search_path = '' as $$
declare c public.conversations; pid text; mid bigint;
begin
  if coalesce(auth.role(), '') = 'service_role' then
    select * into c from public.conversations where id = p_conv and organization_id = p_org for update;
    if c.id is null then raise exception 'atendimento não encontrado' using errcode = 'P0002'; end if;
  else
    c := private.conv_for_action(p_org, p_conv);
    if not private.has_permission(p_org, 'conversations.reply') then raise exception 'sem permissão' using errcode = '42501'; end if;
    if c.assignee_user_id is distinct from auth.uid() and not private.has_permission(p_org, 'conversations.assign') then
      raise exception 'assuma o atendimento antes de responder' using errcode = '42501';
    end if;
  end if;
  if p_body is null or length(trim(p_body)) = 0 or length(p_body) > 4096 then raise exception 'mensagem vazia ou longa demais' using errcode = '23514'; end if;
  select config->>'phone_number_id' into pid from public.integration_connections
   where organization_id = p_org and provider = 'whatsapp_cloud' and status in ('connected', 'error') and config ? 'phone_number_id';
  if pid is null then raise exception 'WhatsApp não conectado: veja Administração › Integrações' using errcode = 'P0002'; end if;
  insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, status, author_user_id)
  values (p_org, c.id, 'out', case when p_kind = 'template' then 'template' else 'text' end, trim(p_body), 'queued', auth.uid())
  returning id into mid;
  update public.conversations set last_message_at = now(), last_preview = left(trim(p_body), 200),
         status = case when status = 'closed' then 'open' else status end, closed_at = null
   where id = c.id;
  return query select mid, c.contact_wa_id, pid, coalesce(c.last_inbound_at > now() - interval '24 hours', false);
end $$;

-- Resultado do envio (id da Cloud API ou o erro)
create or replace function public.conversation_send_finish(p_org uuid, p_message bigint, p_external_id text, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.conversation_messages
     set status = case when p_error is null then 'sent' else 'failed' end,
         external_id = coalesce(left(p_external_id, 200), external_id), error = left(p_error, 1000)
   where id = p_message and organization_id = p_org and direction = 'out' and status = 'queued'
     and (coalesce(auth.role(), '') = 'service_role' or author_user_id = auth.uid());
  if not found then raise exception 'mensagem não encontrada' using errcode = 'P0002'; end if;
end $$;

-- ---------------------------------------------------------------------
-- Automações
-- ---------------------------------------------------------------------
create table public.automations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 120),
  trigger text not null check (trigger in ('conversation.new', 'order.confirmed', 'order.logistics', 'order.financial')),
  trigger_status text check (trigger_status is null or trigger_status ~ '^[a-z_]{2,40}$'),
  action text not null check (action in ('whatsapp', 'task', 'notify')),
  message text check (message is null or length(message) <= 1000),
  template_name text check (template_name is null or (template_name ~ '^[a-z0-9_]+$' and length(template_name) <= 512)),
  template_lang text check (template_lang is null or template_lang ~ '^[a-z]{2,3}(_[A-Z]{2})?$'),
  template_params text[] not null default '{}' check (cardinality(template_params) <= 10),
  task_due_hours integer check (task_due_hours is null or task_due_hours between 0 and 720),
  enabled boolean not null default true,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  check (action <> 'whatsapp' or (message is not null or template_name is not null)),
  check (action = 'whatsapp' or message is not null)
);
create index automations_trigger on public.automations (organization_id, trigger) where enabled;
create trigger automations_touch before update on public.automations for each row execute function private.touch_updated_at();
create trigger automations_audit after insert or update on public.automations
  for each row execute function private.audit_emit('automation', '');

create table public.automation_runs (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  automation_id uuid not null,
  event_id uuid not null,
  order_id uuid,
  conversation_id uuid,
  status text not null check (status in ('done', 'skipped', 'failed')),
  detail text check (detail is null or length(detail) <= 1000),
  created_at timestamptz not null default now(),
  unique (automation_id, event_id),
  foreign key (organization_id, automation_id) references public.automations(organization_id, id) on delete cascade
);
create index automation_runs_recent on public.automation_runs (organization_id, created_at desc);

alter table public.automations enable row level security;
alter table public.automation_runs enable row level security;
create policy automations_select on public.automations for select to authenticated using (private.has_permission(organization_id, 'automations.read'));
create policy automation_runs_select on public.automation_runs for select to authenticated using (private.has_permission(organization_id, 'automations.read'));
revoke insert, update, delete on public.automations, public.automation_runs from anon, authenticated;

create or replace function public.automation_save(p_org uuid, p_id uuid, p_name text, p_trigger text, p_status text, p_action text,
  p_message text, p_template text, p_lang text, p_params text[], p_due integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  if not private.has_permission(p_org, 'automations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_trigger in ('order.logistics', 'order.financial') and p_status is null then raise exception 'escolha o estado do pedido' using errcode = '23514'; end if;
  if p_id is null then
    insert into public.automations (organization_id, name, trigger, trigger_status, action, message, template_name, template_lang, template_params, task_due_hours)
    values (p_org, trim(p_name), p_trigger, p_status, p_action, nullif(trim(p_message), ''), nullif(p_template, ''), nullif(p_lang, ''), coalesce(p_params, '{}'), p_due)
    returning id into rid;
  else
    update public.automations set name = trim(p_name), trigger = p_trigger, trigger_status = p_status, action = p_action,
           message = nullif(trim(p_message), ''), template_name = nullif(p_template, ''), template_lang = nullif(p_lang, ''),
           template_params = coalesce(p_params, '{}'), task_due_hours = p_due
     where id = p_id and organization_id = p_org returning id into rid;
    if rid is null then raise exception 'automação não encontrada' using errcode = 'P0002'; end if;
  end if;
  return rid;
end $$;

create or replace function public.automation_set_enabled(p_org uuid, p_id uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'automations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.automations set enabled = p_enabled where id = p_id and organization_id = p_org;
  if not found then raise exception 'automação não encontrada' using errcode = 'P0002'; end if;
end $$;

create or replace function public.automation_delete(p_org uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'automations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  delete from public.automations where id = p_id and organization_id = p_org;
  if not found then raise exception 'automação não encontrada' using errcode = 'P0002'; end if;
end $$;

-- Dados do pedido/atendimento para montar a mensagem (somente serviço)
create or replace function public.automation_context(p_org uuid, p_order uuid, p_conv uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_order is not null then
    select jsonb_build_object('order_id', o.id, 'number', o.number, 'total_cents', o.total_cents, 'tracking_code', o.tracking_code,
             'carrier', o.carrier, 'seller_id', o.seller_user_id, 'seller_name', sp.full_name, 'customer_id', cu.id, 'customer_name', cu.name,
             'conversation_id', coalesce(o.conversation_id, cv.id),
             'wa_id', coalesce(cv2.contact_wa_id, cv.contact_wa_id, nullif(regexp_replace(coalesce(cu.phone, ''), '[^0-9]', '', 'g'), '')))
      into r
      from public.orders o join public.customers cu on cu.id = o.customer_id
      left join public.profiles sp on sp.id = o.seller_user_id
      left join public.conversations cv2 on cv2.id = o.conversation_id
      left join lateral (select id, contact_wa_id from public.conversations c where c.organization_id = p_org and c.customer_id = cu.id
                          order by last_message_at desc limit 1) cv on true
     where o.id = p_order and o.organization_id = p_org;
  else
    select jsonb_build_object('conversation_id', c.id, 'wa_id', c.contact_wa_id, 'customer_id', c.customer_id,
             'customer_name', coalesce(cu.name, c.contact_name), 'seller_id', c.assignee_user_id, 'seller_name', sp.full_name)
      into r
      from public.conversations c left join public.customers cu on cu.id = c.customer_id left join public.profiles sp on sp.id = c.assignee_user_id
     where c.id = p_conv and c.organization_id = p_org;
  end if;
  return r;
end $$;

-- Conversa para enviar a mensagem automática (serviço)
create or replace function public.automation_conversation(p_org uuid, p_wa text, p_name text, p_customer uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_wa !~ '^[0-9]{8,20}$' then raise exception 'telefone inválido' using errcode = '23514'; end if;
  return private.conversation_for(p_org, p_wa, p_name, p_customer);
end $$;

-- Tarefa / notificação + registro da execução (serviço). Devolve false se essa automação já rodou para o evento.
create or replace function public.automation_run(p_org uuid, p_automation uuid, p_event uuid, p_order uuid, p_conv uuid,
  p_status text, p_detail text, p_text text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare a public.automations; ctx jsonb; seller uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into a from public.automations where id = p_automation and organization_id = p_org;
  if a.id is null then return false; end if;
  insert into public.automation_runs (organization_id, automation_id, event_id, order_id, conversation_id, status, detail)
  values (p_org, p_automation, p_event, p_order, p_conv, p_status, left(p_detail, 1000))
  on conflict (automation_id, event_id) do nothing;
  if not found then return false; end if;
  if p_status = 'done' and a.action in ('task', 'notify') then
    ctx := public.automation_context(p_org, p_order, p_conv);
    seller := (ctx->>'seller_id')::uuid;
    if seller is not null and not private.is_active_member(p_org, seller) then seller := null; end if;
    if a.action = 'task' then
      insert into public.tasks (organization_id, title, description, assignee_user_id, customer_id, order_id, due_at, created_by)
      values (p_org, left(p_text, 200), 'Criada pela automação "' || a.name || '"', seller, (ctx->>'customer_id')::uuid, p_order,
              case when a.task_due_hours is null then null else now() + make_interval(hours => a.task_due_hours) end, null);
    else
      perform private.notify(p_org, seller, 'automation', left(p_text, 200), a.name,
        case when p_order is not null then '/pedidos/' || p_order when p_conv is not null then '/atendimentos/' || p_conv end);
    end if;
  end if;
  return true;
end $$;

-- Automações ativas para um gatilho (serviço)
create or replace function public.automation_targets(p_org uuid, p_trigger text, p_status text, p_at timestamptz)
returns setof public.automations
language sql stable security definer set search_path = '' as $$
  select a.* from public.automations a join public.organizations o on o.id = a.organization_id
   where coalesce(auth.role(), '') = 'service_role' and a.organization_id = p_org and a.enabled and a.trigger = p_trigger
     and (a.trigger_status is null or a.trigger_status = p_status) and not o.is_demo
     and a.created_at <= p_at   -- automação nova não age sobre eventos antigos
   order by a.created_at;
$$;

-- ---------------------------------------------------------------------
-- Notas fiscais (registro das notas emitidas; emissão automática depende do emissor contratado)
-- ---------------------------------------------------------------------
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  order_id uuid not null,
  number bigint not null check (number between 1 and 999999999),
  series integer not null default 1 check (series between 0 and 999),
  access_key text check (access_key is null or access_key ~ '^[0-9]{44}$'),
  issued_on date not null,
  amount_cents bigint not null check (amount_cents > 0),
  pdf_url text check (pdf_url is null or (pdf_url ~ '^https://' and length(pdf_url) <= 500)),
  status text not null default 'issued' check (status in ('issued', 'canceled')),
  cancel_reason text check (cancel_reason is null or length(cancel_reason) between 15 and 255),
  canceled_at timestamptz,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, series, number),
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete cascade
);
create unique index invoices_key on public.invoices (organization_id, access_key) where access_key is not null;
create unique index invoices_order_active on public.invoices (order_id) where status = 'issued';
create trigger invoices_touch before update on public.invoices for each row execute function private.touch_updated_at();
create trigger invoices_audit after insert or update on public.invoices for each row execute function private.audit_emit('invoice', '');
alter table public.invoices enable row level security;
create policy invoices_select on public.invoices for select to authenticated
  using (private.has_permission(organization_id, 'invoices.manage') or private.has_permission(organization_id, 'finance.read'));
revoke insert, update, delete on public.invoices from anon, authenticated;

create or replace function public.invoice_register(p_org uuid, p_order uuid, p_number bigint, p_series integer, p_key text,
  p_issued date, p_amount bigint, p_pdf text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare o public.orders; rid uuid; k text := nullif(regexp_replace(coalesce(p_key, ''), '[^0-9]', '', 'g'), '');
begin
  if not private.has_permission(p_org, 'invoices.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order and organization_id = p_org;
  if o.id is null then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  if o.commercial_status <> 'confirmed' then raise exception 'só pedidos confirmados recebem nota' using errcode = '23514'; end if;
  if exists (select 1 from public.invoices where order_id = p_order and status = 'issued') then
    raise exception 'esse pedido já tem nota emitida; cancele a anterior antes' using errcode = '23505';
  end if;
  if p_issued > (now() at time zone 'America/Belem')::date then raise exception 'a data de emissão não pode ser futura' using errcode = '23514'; end if;
  if k is not null and length(k) <> 44 then raise exception 'a chave de acesso tem 44 números' using errcode = '23514'; end if;
  insert into public.invoices (organization_id, order_id, number, series, access_key, issued_on, amount_cents, pdf_url)
  values (p_org, p_order, p_number, coalesce(p_series, 1), k, p_issued, coalesce(p_amount, o.total_cents), nullif(trim(p_pdf), ''))
  returning id into rid;
  return rid;
end $$;

create or replace function public.invoice_cancel(p_org uuid, p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'invoices.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 15 then raise exception 'explique o motivo (mínimo de 15 caracteres)' using errcode = '23514'; end if;
  update public.invoices set status = 'canceled', cancel_reason = trim(p_reason), canceled_at = now()
   where id = p_id and organization_id = p_org and status = 'issued';
  if not found then raise exception 'nota não encontrada ou já cancelada' using errcode = 'P0002'; end if;
end $$;

-- ---------------------------------------------------------------------
-- IA: teste real da conexão registrado por organização
-- ---------------------------------------------------------------------
create or replace function public.ai_mark_tested(p_org uuid, p_model text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'ai.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  insert into public.integration_connections (organization_id, provider, status, last_tested_at, last_error, config)
  values (p_org, 'ai', 'connected', now(), null, jsonb_build_object('model', left(p_model, 60)))
  on conflict (organization_id, provider) do update set status = 'connected', last_tested_at = now(), last_error = null, config = excluded.config;
end $$;

create or replace function public.ai_set_enabled(p_org uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'ai.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.integration_connections set status = case when p_enabled then 'awaiting_credentials' else 'disabled' end, last_error = null
   where organization_id = p_org and provider = 'ai';
end $$;


-- ---------------------------------------------------------------------
-- Paylog: webhooks v2 (rastreio e situação do envio entram sozinhos)
-- ---------------------------------------------------------------------
create table private.paylog_events (
  idempotency_key text primary key check (length(idempotency_key) between 8 and 100),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  event text not null,
  order_id uuid,
  result text,
  received_at timestamptz not null default now()
);

-- Transição de logística feita pela integração (mesmas regras de public.order_transitions, sem pessoa)
create or replace function private.logistics_auto(p_org uuid, p_order uuid, p_to text, p_note text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order and organization_id = p_org for update;
  if o.id is null or o.commercial_status <> 'confirmed' or o.logistics_status = p_to then return false; end if;
  if not exists (select 1 from public.order_transitions where axis = 'logistics' and from_status = o.logistics_status and to_status = p_to) then return false; end if;
  update public.orders set logistics_status = p_to, delivered_at = case when p_to = 'delivered' then now() else delivered_at end where id = p_order;
  insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, note)
  values (p_org, p_order, 'logistics', o.logistics_status, p_to, left(p_note, 300));
  perform private.emit_event(p_org, 'order.logistics_status_changed', 'orders', p_order::text,
    jsonb_build_object('order_id', p_order, 'from', o.logistics_status, 'to', p_to, 'actor_user_id', null, 'source', 'paylog'),
    'order-status:' || p_order || ':' || (select max(id) from public.order_status_history where order_id = p_order));
  return true;
end $$;

-- Aplica um evento da Paylog (somente serviço). Devolve o que aconteceu, para o registro.
create or replace function public.paylog_apply(p_org uuid, p_key text, p_event text, p_ref text, p_tracking text, p_carrier text,
  p_label text, p_at timestamptz) returns text
language plpgsql security definer set search_path = '' as $$
declare oid uuid; tgt text; res text; code text := nullif(upper(trim(coalesce(p_tracking, ''))), ''); ref text := trim(coalesce(p_ref, ''));
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  insert into private.paylog_events (idempotency_key, organization_id, event) values (p_key, p_org, p_event) on conflict do nothing;
  if not found then return 'repetido'; end if;
  update public.integration_connections set status = 'connected', last_tested_at = now(), last_error = null
   where organization_id = p_org and provider = 'paylog';
  if p_event = 'test' then update private.paylog_events set result = 'teste' where idempotency_key = p_key; return 'teste'; end if;
  if ref ~* '^[0-9a-f-]{36}$' then select id into oid from public.orders where organization_id = p_org and id = ref::uuid; end if;
  if oid is null and regexp_replace(ref, '[^0-9]', '', 'g') ~ '^[0-9]{1,12}$' then
    select id into oid from public.orders where organization_id = p_org and number = regexp_replace(ref, '[^0-9]', '', 'g')::bigint;
  end if;
  if oid is null and code is not null then
    select id into oid from public.orders where organization_id = p_org and tracking_code = code order by created_at desc limit 1;
  end if;
  if oid is null then update private.paylog_events set result = 'pedido não encontrado' where idempotency_key = p_key; return 'pedido não encontrado'; end if;

  if code is not null and code ~ '^[A-Z0-9-]{4,40}$' then
    update public.orders set tracking_code = coalesce(tracking_code, code), carrier = coalesce(carrier, nullif(left(trim(p_carrier), 60), '')) where id = oid;
  end if;
  insert into public.tracking_events (organization_id, order_id, description, source, occurred_at, created_by)
  values (p_org, oid, left(coalesce(nullif(trim(p_label), ''), p_event), 300), 'paylog', least(coalesce(p_at, now()), now()), null);
  update public.orders set last_tracking_at = greatest(coalesce(last_tracking_at, coalesce(p_at, now())), least(coalesce(p_at, now()), now())) where id = oid;

  tgt := case p_event when 'shipment.posted' then 'posted' when 'shipment.in_transit' then 'in_transit'
    when 'shipment.out_for_delivery' then 'out_for_delivery' when 'shipment.awaiting_pickup' then 'awaiting_pickup'
    when 'shipment.returning' then 'returning' when 'shipment.delivered' then 'delivered' when 'shipment.returned' then 'returned'
    when 'order.blocked' then 'incident' end;
  res := 'rastreio registrado';
  if tgt is not null then
    if not private.logistics_auto(p_org, oid, tgt, 'Paylog: ' || coalesce(p_label, p_event)) and tgt <> 'posted' then
      -- Postagem perdida: aguardando envio → postado → destino
      if private.logistics_auto(p_org, oid, 'posted', 'Paylog: postado') then perform private.logistics_auto(p_org, oid, tgt, 'Paylog: ' || coalesce(p_label, p_event)); end if;
    end if;
    res := 'situação: ' || (select logistics_status from public.orders where id = oid);
  end if;
  update private.paylog_events set order_id = oid, result = res where idempotency_key = p_key;
  return res;
end $$;

revoke execute on function public.paylog_apply(uuid, text, text, text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.paylog_apply(uuid, text, text, text, text, text, text, timestamptz) to service_role;

-- Pedidos só são apagados na limpeza da organização de demonstração; as tabelas novas acompanham (cascade).

grant select on public.automations, public.automation_runs, public.invoices to authenticated;
revoke execute on function public.whatsapp_connect(uuid, text, text, text) from public, anon;
revoke execute on function public.whatsapp_disconnect(uuid) from public, anon;
revoke execute on function public.integration_failed(uuid, text, text) from public, anon;
revoke execute on function public.conversation_send_begin(uuid, uuid, text, text) from public, anon;
revoke execute on function public.conversation_send_finish(uuid, bigint, text, text) from public, anon;
revoke execute on function public.automation_save(uuid, uuid, text, text, text, text, text, text, text, text[], integer) from public, anon;
revoke execute on function public.automation_set_enabled(uuid, uuid, boolean) from public, anon;
revoke execute on function public.automation_delete(uuid, uuid) from public, anon;
revoke execute on function public.automation_context(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.automation_conversation(uuid, text, text, uuid) from public, anon, authenticated;
revoke execute on function public.automation_run(uuid, uuid, uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
revoke execute on function public.automation_targets(uuid, text, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.invoice_register(uuid, uuid, bigint, integer, text, date, bigint, text) from public, anon;
revoke execute on function public.invoice_cancel(uuid, uuid, text) from public, anon;
revoke execute on function public.ai_mark_tested(uuid, text) from public, anon;
revoke execute on function public.ai_set_enabled(uuid, boolean) from public, anon;
grant execute on function public.whatsapp_connect(uuid, text, text, text) to authenticated;
grant execute on function public.whatsapp_disconnect(uuid) to authenticated;
grant execute on function public.integration_failed(uuid, text, text) to authenticated, service_role;
grant execute on function public.conversation_send_begin(uuid, uuid, text, text) to authenticated, service_role;
grant execute on function public.conversation_send_finish(uuid, bigint, text, text) to authenticated, service_role;
grant execute on function public.automation_save(uuid, uuid, text, text, text, text, text, text, text, text[], integer) to authenticated;
grant execute on function public.automation_set_enabled(uuid, uuid, boolean) to authenticated;
grant execute on function public.automation_delete(uuid, uuid) to authenticated;
grant execute on function public.automation_context(uuid, uuid, uuid) to service_role;
grant execute on function public.automation_conversation(uuid, text, text, uuid) to service_role;
grant execute on function public.automation_run(uuid, uuid, uuid, uuid, uuid, text, text, text) to service_role;
grant execute on function public.automation_targets(uuid, text, text, timestamptz) to service_role;
grant execute on function public.invoice_register(uuid, uuid, bigint, integer, text, date, bigint, text) to authenticated;
grant execute on function public.invoice_cancel(uuid, uuid, text) to authenticated;
grant execute on function public.ai_mark_tested(uuid, text) to authenticated;
grant execute on function public.ai_set_enabled(uuid, boolean) to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema private to service_role;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.has_permission(uuid, text) to authenticated;
grant execute on function private.my_rank(uuid) to authenticated;
grant execute on function private.shares_org(uuid) to authenticated;
grant execute on function private.conv_visible(uuid, uuid) to authenticated;
