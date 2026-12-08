-- =====================================================================
-- WhatsApp: vários números por empresa e modo coexistência (app WhatsApp Business no celular + Cloud API).
-- Documentação oficial lida em 08/12/2026 (ver INTEGRATIONS.md):
-- embedded-signup/onboarding-business-app-users (coexistência: smb_app_data, webhooks history,
-- smb_message_echoes e smb_app_state_sync).
-- - Cada número tem o próprio token (Supabase Vault), o modo (cloud | coexistence) e a atendente responsável.
-- - A conversa guarda o número por onde o cliente falou por último; respostas, funis e automações saem por ele.
-- - Coexistência: histórico de até 180 dias e contatos chegam por webhook depois do pedido de sincronização
--   (só uma vez, em até 24 h da conexão). O histórico entra sem disparar automações nem atribuição de campanha.
-- - Compatível com a conexão antiga (integration_connections.whatsapp_cloud), que continua apontando para o
--   número principal e serve de reserva.
-- =====================================================================

create table public.whatsapp_numbers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  phone_number_id text not null unique check (phone_number_id ~ '^[0-9]{5,30}$'),
  waba_id text not null check (waba_id ~ '^[0-9]{5,30}$'),
  display text not null check (length(display) between 1 and 40),
  mode text not null default 'cloud' check (mode in ('cloud', 'coexistence')),
  assignee_user_id uuid references public.profiles(id) on delete set null,
  status text not null default 'connected' check (status in ('connected', 'error')),
  last_error text check (last_error is null or length(last_error) <= 1000),
  onboarded_at timestamptz not null default now(),
  contacts_sync text not null default 'not_applicable' check (contacts_sync in ('not_applicable', 'pending', 'requested', 'failed')),
  history_sync text not null default 'not_applicable'
    check (history_sync in ('not_applicable', 'pending', 'requested', 'running', 'done', 'declined', 'failed')),
  history_progress smallint not null default 0 check (history_progress between 0 and 100),
  sync_error text check (sync_error is null or length(sync_error) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create index whatsapp_numbers_org on public.whatsapp_numbers (organization_id, created_at);
create trigger whatsapp_numbers_touch before update on public.whatsapp_numbers for each row execute function private.touch_updated_at();
create trigger whatsapp_numbers_audit after insert or update or delete on public.whatsapp_numbers
  for each row execute function private.audit_emit('whatsapp_number');
alter table public.whatsapp_numbers enable row level security;
create policy whatsapp_numbers_select on public.whatsapp_numbers for select to authenticated using (private.is_member(organization_id));
revoke insert, update, delete on public.whatsapp_numbers from anon, authenticated;
grant select on public.whatsapp_numbers to authenticated;

-- Token e PIN de cada número (cofre); só o serviço lê
create table private.whatsapp_number_tokens (
  number_id uuid primary key references public.whatsapp_numbers(id) on delete cascade,
  token_id uuid not null,
  pin_id uuid
);
revoke all on private.whatsapp_number_tokens from public, anon, authenticated;

-- Contatos do app WhatsApp Business (coexistência): nome salvo no celular, usado nas conversas
create table public.whatsapp_contacts (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  wa_id text not null check (wa_id ~ '^[0-9]{8,20}$'),
  name text check (name is null or length(name) <= 160),
  updated_at timestamptz not null default now(),
  primary key (organization_id, wa_id)
);
alter table public.whatsapp_contacts enable row level security;
create policy whatsapp_contacts_select on public.whatsapp_contacts for select to authenticated
  using (private.has_permission(organization_id, 'conversations.read'));
revoke insert, update, delete on public.whatsapp_contacts from anon, authenticated;
grant select on public.whatsapp_contacts to authenticated;

-- Conversa: número por onde o cliente falou por último
alter table public.conversations add column whatsapp_number_id uuid;
alter table public.conversations add constraint conversations_whatsapp_number_fk
  foreign key (organization_id, whatsapp_number_id) references public.whatsapp_numbers(organization_id, id) on delete set null (whatsapp_number_id);
create index conversations_whatsapp_number on public.conversations (whatsapp_number_id) where whatsapp_number_id is not null;

-- Conexões já existentes viram o primeiro número da empresa (token copiado para um segredo próprio)
do $$
declare r record; nid uuid; tok text; tid uuid;
begin
  for r in select ic.organization_id, ic.config->>'phone_number_id' as phone, ic.config->>'waba_id' as waba,
                  coalesce(nullif(ic.config->>'display', ''), ic.config->>'phone_number_id') as display,
                  case when ic.status = 'connected' then 'connected' else 'error' end as status
             from public.integration_connections ic join public.organizations o on o.id = ic.organization_id
            where ic.provider = 'whatsapp_cloud' and not o.is_demo and ic.status in ('connected', 'error')
              and coalesce(ic.config->>'phone_number_id', '') ~ '^[0-9]{5,30}$' and coalesce(ic.config->>'waba_id', '') ~ '^[0-9]{5,30}$'
  loop
    insert into public.whatsapp_numbers (organization_id, phone_number_id, waba_id, display, status)
    values (r.organization_id, r.phone, r.waba, left(r.display, 40), r.status)
    on conflict (phone_number_id) do nothing returning id into nid;
    if nid is null then continue; end if;
    select d.decrypted_secret into tok from private.whatsapp_tokens t join vault.decrypted_secrets d on d.id = t.token_id
     where t.organization_id = r.organization_id;
    if tok is not null then
      tid := vault.create_secret(tok, 'nutra_wa_number_' || replace(gen_random_uuid()::text, '-', ''), 'Token do número de WhatsApp (Nutra)');
      insert into private.whatsapp_number_tokens (number_id, token_id) values (nid, tid);
    end if;
    update public.conversations set whatsapp_number_id = nid where organization_id = r.organization_id and whatsapp_number_id is null;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Número de saída de uma conversa: o da conversa; senão o primeiro da empresa; senão a conexão antiga
-- ---------------------------------------------------------------------
create or replace function private.wa_phone_for(p_org uuid, p_conv uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select n.phone_number_id from public.conversations c join public.whatsapp_numbers n on n.id = c.whatsapp_number_id
      where c.id = p_conv and c.organization_id = p_org and n.status in ('connected', 'error')),
    (select n.phone_number_id from public.whatsapp_numbers n where n.organization_id = p_org and n.status in ('connected', 'error')
      order by n.created_at, n.id limit 1),
    (select ic.config->>'phone_number_id' from public.integration_connections ic
      where ic.organization_id = p_org and ic.provider = 'whatsapp_cloud' and ic.status in ('connected', 'error')));
$$;

-- ---------------------------------------------------------------------
-- Conectar um número (cadastro incorporado, coexistência ou token do Business Manager)
-- ---------------------------------------------------------------------
create or replace function public.whatsapp_number_connect(p_org uuid, p_token text, p_pin text, p_phone_id text, p_display text,
  p_waba text, p_business text, p_mode text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare n public.whatsapp_numbers; t private.whatsapp_number_tokens; tid uuid; pid uuid; fresh boolean := false;
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then
    raise exception 'a organização de demonstração não se conecta a contas reais' using errcode = '42501';
  end if;
  if p_mode not in ('cloud', 'coexistence') then raise exception 'modo inválido' using errcode = '23514'; end if;
  if coalesce(p_phone_id, '') !~ '^[0-9]{5,30}$' or coalesce(p_waba, '') !~ '^[0-9]{5,30}$' then raise exception 'número inválido' using errcode = '23514'; end if;
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_|-]+$' or length(p_token) not between 20 and 1000 then raise exception 'token do WhatsApp inválido' using errcode = '23514'; end if;
  if p_pin is not null and p_pin !~ '^[0-9]{6}$' then raise exception 'PIN inválido' using errcode = '23514'; end if;
  if exists (select 1 from public.whatsapp_numbers where phone_number_id = p_phone_id and organization_id <> p_org) then
    raise exception 'esse número já está ligado a outra organização' using errcode = '23505';
  end if;

  select * into n from public.whatsapp_numbers where phone_number_id = p_phone_id for update;
  if n.id is null then
    insert into public.whatsapp_numbers (organization_id, phone_number_id, waba_id, display, mode,
                                         contacts_sync, history_sync)
    values (p_org, p_phone_id, p_waba, left(coalesce(nullif(trim(p_display), ''), p_phone_id), 40), p_mode,
            case when p_mode = 'coexistence' then 'pending' else 'not_applicable' end,
            case when p_mode = 'coexistence' then 'pending' else 'not_applicable' end)
    returning * into n;
    fresh := true;
  else
    -- reconexão: a sincronização da coexistência só vale uma vez por cadastro; um cadastro novo reabre o prazo
    update public.whatsapp_numbers set waba_id = p_waba, display = left(coalesce(nullif(trim(p_display), ''), p_phone_id), 40),
           mode = p_mode, status = 'connected', last_error = null,
           onboarded_at = case when p_mode = 'coexistence' then now() else onboarded_at end,
           contacts_sync = case when p_mode = 'coexistence' then 'pending' else 'not_applicable' end,
           history_sync = case when p_mode = 'coexistence' then 'pending' else 'not_applicable' end,
           history_progress = 0, sync_error = null
     where id = n.id returning * into n;
  end if;

  select * into t from private.whatsapp_number_tokens where number_id = n.id for update;
  if t.token_id is not null and exists (select 1 from vault.secrets where id = t.token_id) then
    perform vault.update_secret(t.token_id, p_token); tid := t.token_id;
  else
    tid := vault.create_secret(p_token, 'nutra_wa_number_' || replace(gen_random_uuid()::text, '-', ''), 'Token do número de WhatsApp (Nutra)');
  end if;
  pid := t.pin_id;
  if p_pin is not null then
    if pid is not null and exists (select 1 from vault.secrets where id = pid) then perform vault.update_secret(pid, p_pin);
    else pid := vault.create_secret(p_pin, 'nutra_wa_number_pin_' || replace(gen_random_uuid()::text, '-', ''), 'PIN de duas etapas do número (Nutra)');
    end if;
  end if;
  insert into private.whatsapp_number_tokens (number_id, token_id, pin_id) values (n.id, tid, pid)
  on conflict (number_id) do update set token_id = excluded.token_id, pin_id = excluded.pin_id;

  -- conexão antiga (reserva): aponta para o número mais recente e guarda o token da empresa
  perform public.whatsapp_connect_embedded(p_org, p_token, p_pin, p_phone_id, n.display, p_waba, p_business);
  -- conversas antigas sem número passam a sair pelo primeiro número conectado
  if fresh then
    update public.conversations set whatsapp_number_id = n.id where organization_id = p_org and whatsapp_number_id is null;
  end if;
  return n.id;
end $$;

-- Atendente responsável pelo número (recebe as conversas novas dele)
create or replace function public.whatsapp_number_set_assignee(p_org uuid, p_number uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_user is not null and not private.conv_can_reply(p_org, p_user) then
    raise exception 'essa pessoa não pode responder atendimentos nesta empresa' using errcode = '23514';
  end if;
  update public.whatsapp_numbers set assignee_user_id = p_user where id = p_number and organization_id = p_org;
  if not found then raise exception 'número não encontrado' using errcode = 'P0002'; end if;
end $$;

-- Desconectar um número (apaga o token e o PIN dele do cofre)
create or replace function public.whatsapp_number_disconnect(p_org uuid, p_number uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare n public.whatsapp_numbers; t private.whatsapp_number_tokens; nxt public.whatsapp_numbers;
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into n from public.whatsapp_numbers where id = p_number and organization_id = p_org for update;
  if n.id is null then raise exception 'número não encontrado' using errcode = 'P0002'; end if;
  delete from private.whatsapp_number_tokens where number_id = n.id returning * into t;
  if t.token_id is not null then delete from vault.secrets where id = t.token_id; end if;
  if t.pin_id is not null then delete from vault.secrets where id = t.pin_id; end if;
  delete from public.whatsapp_numbers where id = n.id;
  select * into nxt from public.whatsapp_numbers where organization_id = p_org order by created_at, id limit 1;
  if nxt.id is null then
    perform public.whatsapp_disconnect(p_org);
  else
    update public.integration_connections
       set config = jsonb_build_object('phone_number_id', nxt.phone_number_id, 'display', nxt.display, 'waba_id', nxt.waba_id)
                    || jsonb_build_object('mode', 'embedded')
     where organization_id = p_org and provider = 'whatsapp_cloud' and config->>'phone_number_id' = n.phone_number_id;
  end if;
end $$;

-- Desconectar tudo (conexão antiga) também apaga os números e os segredos deles
create or replace function public.whatsapp_disconnect(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t private.whatsapp_tokens; nt record;
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.integration_connections set status = 'awaiting_credentials', last_error = null, config = '{}'::jsonb
   where organization_id = p_org and provider = 'whatsapp_cloud';
  delete from private.whatsapp_tokens where organization_id = p_org returning * into t;
  if t.token_id is not null then delete from vault.secrets where id = t.token_id; end if;
  if t.pin_id is not null then delete from vault.secrets where id = t.pin_id; end if;
  for nt in delete from private.whatsapp_number_tokens x using public.whatsapp_numbers n
             where n.id = x.number_id and n.organization_id = p_org returning x.token_id, x.pin_id loop
    delete from vault.secrets where id in (nt.token_id, nt.pin_id);
  end loop;
  delete from public.whatsapp_numbers where organization_id = p_org;
end $$;

-- Serviço: token de um número (envio, sincronização); demonstração nunca
create or replace function public.whatsapp_number_token(p_phone_id text) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (select d.decrypted_secret from public.whatsapp_numbers n
            join private.whatsapp_number_tokens t on t.number_id = n.id
            join vault.decrypted_secrets d on d.id = t.token_id
            join public.organizations o on o.id = n.organization_id
           where n.phone_number_id = p_phone_id and not o.is_demo);
end $$;

-- Andamento da sincronização da coexistência (contatos e histórico): serviço (webhook) ou quem administra integrações
create or replace function public.whatsapp_number_sync(p_phone_id text, p_kind text, p_status text, p_progress integer, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and not exists (
    select 1 from public.whatsapp_numbers n where n.phone_number_id = p_phone_id and private.has_permission(n.organization_id, 'integrations.manage')) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if p_kind = 'contacts' then
    if p_status not in ('requested', 'failed') then raise exception 'situação inválida' using errcode = '23514'; end if;
    update public.whatsapp_numbers set contacts_sync = p_status,
           sync_error = case when p_status = 'failed' then left(p_error, 1000) else sync_error end
     where phone_number_id = p_phone_id and mode = 'coexistence';
  elsif p_kind = 'history' then
    if p_status not in ('requested', 'running', 'done', 'declined', 'failed') then raise exception 'situação inválida' using errcode = '23514'; end if;
    update public.whatsapp_numbers set
           history_sync = case when history_sync = 'done' and p_status = 'running' then 'done' else p_status end,
           history_progress = greatest(history_progress, least(100, greatest(0, coalesce(p_progress, 0)))),
           sync_error = case when p_status in ('failed', 'declined') then left(p_error, 1000) else sync_error end
     where phone_number_id = p_phone_id and mode = 'coexistence';
  else
    raise exception 'tipo inválido' using errcode = '23514';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Entrada de mensagens: agora com o número; conversa nova vai para a atendente responsável do número
-- ---------------------------------------------------------------------
drop function public.conversation_ingest(uuid, text, text, text, text, text, timestamptz);
create or replace function public.conversation_ingest(p_org uuid, p_wa_id text, p_name text, p_external_id text, p_kind text,
  p_body text, p_at timestamptz default null, p_phone_id text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  c public.conversations;
  n public.whatsapp_numbers;
  at timestamptz := least(coalesce(p_at, now()), now());
  mid bigint;
  cust uuid;
  s public.conversation_settings;
  new_conv boolean := false;
  reopened boolean := false;
  v_name text := nullif(left(trim(p_name), 160), '');
  v_kind text := case when p_kind in ('text', 'image', 'audio', 'video', 'document', 'sticker', 'location', 'contacts', 'interactive', 'button', 'reaction')
                    then p_kind else 'other' end;
begin
  if p_external_id is null or length(p_external_id) = 0 then raise exception 'mensagem sem id' using errcode = '23514'; end if;
  if exists (select 1 from public.conversation_messages where organization_id = p_org and external_id = p_external_id) then
    return null;  -- reentrega do webhook
  end if;
  if p_phone_id is not null then
    select * into n from public.whatsapp_numbers where organization_id = p_org and phone_number_id = p_phone_id;
  end if;
  v_name := coalesce(v_name, (select name from public.whatsapp_contacts where organization_id = p_org and wa_id = p_wa_id));
  select * into c from public.conversations where organization_id = p_org and channel = 'whatsapp' and contact_wa_id = p_wa_id for update;
  if c.id is null then
    select id into cust from public.customers where organization_id = p_org and regexp_replace(coalesce(phone, ''), '\D', '', 'g') = p_wa_id limit 1;
    insert into public.conversations (organization_id, contact_wa_id, contact_name, customer_id, last_message_at, whatsapp_number_id)
    values (p_org, p_wa_id, v_name, cust, at, n.id)
    on conflict (organization_id, channel, contact_wa_id) do nothing returning * into c;
    if c.id is null then
      select * into c from public.conversations where organization_id = p_org and channel = 'whatsapp' and contact_wa_id = p_wa_id for update;
    else
      new_conv := true;
    end if;
  end if;
  insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, occurred_at)
  values (p_org, c.id, 'in', v_kind, left(p_body, 4096), p_external_id, 'received', at)
  on conflict (organization_id, external_id) where external_id is not null do nothing returning id into mid;
  if mid is null then return null; end if;

  if c.status = 'closed' then
    reopened := true;
    select * into s from public.conversation_settings where organization_id = p_org;
    if not coalesce(s.keep_previous_agent, true) or c.assignee_user_id is null or not private.conv_can_reply(p_org, c.assignee_user_id) then
      c.assignee_user_id := null;
    end if;
  end if;
  if c.assignee_user_id is null and n.assignee_user_id is not null and private.conv_can_reply(p_org, n.assignee_user_id) then
    c.assignee_user_id := n.assignee_user_id;
  end if;
  if c.assignee_user_id is null then c.assignee_user_id := private.conv_pick_agent(p_org); end if;

  update public.conversations set
    status = case when status = 'closed' then 'open' else status end, closed_at = null,
    assignee_user_id = c.assignee_user_id,
    whatsapp_number_id = coalesce(n.id, whatsapp_number_id),
    contact_name = coalesce(contact_name, v_name),
    unread_count = unread_count + 1,
    last_message_at = greatest(last_message_at, at), last_inbound_at = greatest(coalesce(last_inbound_at, at), at),
    last_preview = left(coalesce(nullif(trim(p_body), ''), '[' || v_kind || ']'), 200)
   where id = c.id;

  if (new_conv or reopened) and c.assignee_user_id is not null then
    perform private.notify(p_org, c.assignee_user_id, 'conversation.assigned',
      case when new_conv then 'Novo atendimento' else 'Atendimento reaberto' end,
      coalesce(v_name, '+' || p_wa_id), '/atendimentos/' || c.id);
  end if;
  perform private.emit_event(p_org, 'conversation.message_received', 'conversations', c.id::text,
    jsonb_build_object('conversation_id', c.id, 'message_id', mid, 'kind', v_kind, 'new_conversation', new_conv, 'reopened', reopened,
                       'assignee_user_id', c.assignee_user_id), 'conv-in:' || p_org || ':' || p_external_id);
  return mid;
end $$;

-- Mensagem enviada pelo app WhatsApp Business do celular (coexistência: smb_message_echoes)
create or replace function public.conversation_ingest_echo(p_org uuid, p_phone_id text, p_wa_id text, p_external_id text, p_kind text,
  p_body text, p_at timestamptz) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  c public.conversations; n public.whatsapp_numbers; mid bigint; cust uuid;
  at timestamptz := least(coalesce(p_at, now()), now());
  v_kind text := case when p_kind in ('text', 'image', 'audio', 'video', 'document', 'sticker', 'location', 'contacts', 'interactive', 'button', 'reaction', 'template')
                    then p_kind else 'other' end;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_external_id is null or length(p_external_id) = 0 or coalesce(p_wa_id, '') !~ '^[0-9]{8,20}$' then return null; end if;
  if exists (select 1 from public.conversation_messages where organization_id = p_org and external_id = p_external_id) then return null; end if;
  select * into n from public.whatsapp_numbers where organization_id = p_org and phone_number_id = p_phone_id;
  select * into c from public.conversations where organization_id = p_org and channel = 'whatsapp' and contact_wa_id = p_wa_id for update;
  if c.id is null then
    select id into cust from public.customers where organization_id = p_org and regexp_replace(coalesce(phone, ''), '\D', '', 'g') = p_wa_id limit 1;
    insert into public.conversations (organization_id, contact_wa_id, contact_name, customer_id, last_message_at, whatsapp_number_id, assignee_user_id)
    values (p_org, p_wa_id, (select name from public.whatsapp_contacts where organization_id = p_org and wa_id = p_wa_id), cust, at, n.id,
            case when n.assignee_user_id is not null and private.conv_can_reply(p_org, n.assignee_user_id) then n.assignee_user_id end)
    on conflict (organization_id, channel, contact_wa_id) do nothing returning * into c;
    if c.id is null then
      select * into c from public.conversations where organization_id = p_org and channel = 'whatsapp' and contact_wa_id = p_wa_id for update;
    end if;
  end if;
  insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, occurred_at)
  values (p_org, c.id, 'out', v_kind, left(p_body, 4096), p_external_id, 'sent', at)
  on conflict (organization_id, external_id) where external_id is not null do nothing returning id into mid;
  if mid is null then return null; end if;
  -- a atendente respondeu pelo celular: a conversa está lida e continua aberta
  update public.conversations set
    status = case when status = 'closed' then 'open' else status end, closed_at = null,
    assignee_user_id = coalesce(assignee_user_id,
      case when n.assignee_user_id is not null and private.conv_can_reply(p_org, n.assignee_user_id) then n.assignee_user_id end),
    whatsapp_number_id = coalesce(n.id, whatsapp_number_id),
    unread_count = 0,
    last_message_at = greatest(last_message_at, at),
    last_preview = case when at >= last_message_at then left(coalesce(nullif(trim(p_body), ''), '[' || v_kind || ']'), 200) else last_preview end
   where id = c.id;
  return mid;
end $$;

-- Histórico importado do celular (coexistência: webhook history). Sem notificação, sem automação, sem atribuição.
create or replace function public.conversation_ingest_history(p_org uuid, p_phone_id text, p_wa_id text, p_name text, p_external_id text,
  p_direction text, p_kind text, p_body text, p_at timestamptz, p_status text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  c public.conversations; n public.whatsapp_numbers; mid bigint; cust uuid;
  at timestamptz := least(coalesce(p_at, now()), now());
  v_name text := nullif(left(trim(p_name), 160), '');
  v_kind text := case when p_kind in ('text', 'image', 'audio', 'video', 'document', 'sticker', 'location', 'contacts', 'interactive', 'button', 'reaction', 'template')
                    then p_kind else 'other' end;
  v_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_direction not in ('in', 'out') or p_at is null then return null; end if;
  if p_external_id is null or length(p_external_id) = 0 or coalesce(p_wa_id, '') !~ '^[0-9]{8,20}$' then return null; end if;
  if exists (select 1 from public.conversation_messages where organization_id = p_org and external_id = p_external_id) then return null; end if;
  select * into n from public.whatsapp_numbers where organization_id = p_org and phone_number_id = p_phone_id;
  v_name := coalesce(v_name, (select name from public.whatsapp_contacts where organization_id = p_org and wa_id = p_wa_id));
  v_status := case when p_direction = 'in' then 'received'
                   when lower(coalesce(p_status, '')) in ('read', 'played') then 'read'
                   when lower(coalesce(p_status, '')) = 'delivered' then 'delivered'
                   when lower(coalesce(p_status, '')) in ('error', 'failed') then 'failed'
                   else 'sent' end;
  select * into c from public.conversations where organization_id = p_org and channel = 'whatsapp' and contact_wa_id = p_wa_id for update;
  if c.id is null then
    select id into cust from public.customers where organization_id = p_org and regexp_replace(coalesce(phone, ''), '\D', '', 'g') = p_wa_id limit 1;
    insert into public.conversations (organization_id, contact_wa_id, contact_name, customer_id, status, closed_at, created_at,
                                      last_message_at, whatsapp_number_id, assignee_user_id)
    values (p_org, p_wa_id, v_name, cust, 'closed', at, at, at, n.id,
            case when n.assignee_user_id is not null and private.conv_can_reply(p_org, n.assignee_user_id) then n.assignee_user_id end)
    on conflict (organization_id, channel, contact_wa_id) do nothing returning * into c;
    if c.id is null then
      select * into c from public.conversations where organization_id = p_org and channel = 'whatsapp' and contact_wa_id = p_wa_id for update;
    end if;
  end if;
  insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, occurred_at)
  values (p_org, c.id, p_direction, v_kind, left(p_body, 4096), p_external_id, v_status, at)
  on conflict (organization_id, external_id) where external_id is not null do nothing returning id into mid;
  if mid is null then return null; end if;
  update public.conversations set
    contact_name = coalesce(contact_name, v_name),
    whatsapp_number_id = coalesce(whatsapp_number_id, n.id),
    created_at = least(created_at, at),
    last_inbound_at = case when p_direction = 'in' then greatest(coalesce(last_inbound_at, at), at) else last_inbound_at end,
    last_preview = case when at >= last_message_at then left(coalesce(nullif(trim(p_body), ''), '[' || v_kind || ']'), 200) else last_preview end,
    last_message_at = greatest(last_message_at, at)
   where id = c.id;
  return mid;
end $$;

-- Contato salvo no app do celular (coexistência: smb_app_state_sync)
create or replace function public.whatsapp_contact_sync(p_org uuid, p_wa_id text, p_name text, p_remove boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_name text := nullif(left(trim(p_name), 160), '');
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if coalesce(p_wa_id, '') !~ '^[0-9]{8,20}$' then return; end if;
  if p_remove then
    delete from public.whatsapp_contacts where organization_id = p_org and wa_id = p_wa_id;
    return;
  end if;
  insert into public.whatsapp_contacts (organization_id, wa_id, name) values (p_org, p_wa_id, v_name)
  on conflict (organization_id, wa_id) do update set name = coalesce(excluded.name, public.whatsapp_contacts.name), updated_at = now();
  if v_name is not null then
    update public.conversations set contact_name = v_name
     where organization_id = p_org and channel = 'whatsapp' and contact_wa_id = p_wa_id and contact_name is null;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Envio, funis e automações saem pelo número da conversa
-- ---------------------------------------------------------------------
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
  pid := private.wa_phone_for(p_org, c.id);
  if pid is null then raise exception 'WhatsApp não conectado: veja Administração › Integrações' using errcode = 'P0002'; end if;
  insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, status, author_user_id)
  values (p_org, c.id, 'out', case when p_kind = 'template' then 'template' else 'text' end, trim(p_body), 'queued', auth.uid())
  returning id into mid;
  update public.conversations set last_message_at = now(), last_preview = left(trim(p_body), 200),
         status = case when status = 'closed' then 'open' else status end, closed_at = null
   where id = c.id;
  return query select mid, c.contact_wa_id, pid, coalesce(c.last_inbound_at > now() - interval '24 hours', false);
end $$;

create or replace function public.funnel_claim(p_limit integer default 20) returns table (
  run_id uuid, organization_id uuid, funnel_id uuid, funnel_name text, flow jsonb, conversation_id uuid, node text, status text, attempts integer,
  reply_id text, reply_text text, has_reply boolean, wake_at timestamptz, wa_id text, contact_name text, last_inbound_at timestamptz,
  last_inbound_wamid text, phone_number_id text)
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query
  with due as (
    select r.id from public.funnel_runs r
     where r.status in ('running', 'waiting_reply', 'waiting_time')
       and (r.locked_until is null or r.locked_until < now())
       and ((r.status = 'running' and coalesce(r.wake_at, now()) <= now())
         or (r.status = 'waiting_time' and r.wake_at <= now())
         or (r.status = 'waiting_reply' and (r.reply_message_id is not null or r.wake_at <= now())))
     order by r.wake_at nulls first
     limit greatest(1, least(p_limit, 100))
     for update of r skip locked
  ), locked as (
    update public.funnel_runs r set locked_until = now() + interval '2 minutes' from due where r.id = due.id returning r.*
  )
  select l.id, l.organization_id, l.funnel_id, f.name, f.flow, l.conversation_id, l.node, l.status, l.attempts,
         l.reply_id, l.reply_text, l.reply_message_id is not null, l.wake_at, c.contact_wa_id, c.contact_name, c.last_inbound_at,
         (select external_id from public.conversation_messages cm where cm.conversation_id = c.id and cm.direction = 'in'
           order by cm.occurred_at desc, cm.id desc limit 1),
         private.wa_phone_for(l.organization_id, c.id)
    from locked l join public.funnels f on f.id = l.funnel_id join public.conversations c on c.id = l.conversation_id;
end $$;

create or replace function public.automation_context(p_org uuid, p_order uuid, p_conv uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_order is not null then
    select jsonb_build_object('order_id', o.id, 'number', o.number, 'total_cents', o.total_cents, 'received_cents', o.received_cents,
             'tracking_code', o.tracking_code, 'carrier', o.carrier, 'seller_id', o.seller_user_id, 'seller_name', sp.full_name,
             'seller_whatsapp', sm.whatsapp, 'customer_id', cu.id, 'customer_name', cu.name, 'customer_phone', cu.phone,
             'shipping_address', o.shipping_address,
             'items', (select string_agg(i.quantity || '× ' || i.description, ', ' order by i.description) from public.order_items i where i.order_id = o.id),
             'conversation_id', coalesce(o.conversation_id, cv.id),
             'wa_id', coalesce(cv2.contact_wa_id, cv.contact_wa_id, nullif(regexp_replace(coalesce(cu.phone, ''), '[^0-9]', '', 'g'), '')),
             'phone_number_id', private.wa_phone_for(p_org, coalesce(o.conversation_id, cv.id)))
      into r
      from public.orders o join public.customers cu on cu.id = o.customer_id
      left join public.profiles sp on sp.id = o.seller_user_id
      left join public.memberships sm on sm.organization_id = o.organization_id and sm.user_id = o.seller_user_id and sm.status = 'active'
      left join public.conversations cv2 on cv2.id = o.conversation_id
      left join lateral (select id, contact_wa_id from public.conversations c where c.organization_id = p_org and c.customer_id = cu.id
                          order by last_message_at desc limit 1) cv on true
     where o.id = p_order and o.organization_id = p_org;
  else
    select jsonb_build_object('conversation_id', c.id, 'wa_id', c.contact_wa_id, 'customer_id', c.customer_id,
             'customer_name', coalesce(cu.name, c.contact_name), 'seller_id', c.assignee_user_id, 'seller_name', sp.full_name,
             'seller_whatsapp', sm.whatsapp,
             'phone_number_id', private.wa_phone_for(p_org, c.id))
      into r
      from public.conversations c left join public.customers cu on cu.id = c.customer_id left join public.profiles sp on sp.id = c.assignee_user_id
      left join public.memberships sm on sm.organization_id = c.organization_id and sm.user_id = c.assignee_user_id and sm.status = 'active'
     where c.id = p_conv and c.organization_id = p_org;
  end if;
  return r;
end $$;

-- ---------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------
revoke execute on function private.wa_phone_for(uuid, uuid) from public, anon, authenticated;
grant execute on function private.wa_phone_for(uuid, uuid) to service_role;
revoke execute on function public.whatsapp_number_connect(uuid, text, text, text, text, text, text, text),
  public.whatsapp_number_set_assignee(uuid, uuid, uuid), public.whatsapp_number_disconnect(uuid, uuid), public.whatsapp_disconnect(uuid)
  from public, anon;
grant execute on function public.whatsapp_number_connect(uuid, text, text, text, text, text, text, text),
  public.whatsapp_number_set_assignee(uuid, uuid, uuid), public.whatsapp_number_disconnect(uuid, uuid), public.whatsapp_disconnect(uuid)
  to authenticated, service_role;
revoke execute on function public.whatsapp_number_sync(text, text, text, integer, text) from public, anon;
grant execute on function public.whatsapp_number_sync(text, text, text, integer, text) to authenticated, service_role;
revoke execute on function public.whatsapp_number_token(text),
  public.conversation_ingest(uuid, text, text, text, text, text, timestamptz, text),
  public.conversation_ingest_echo(uuid, text, text, text, text, text, timestamptz),
  public.conversation_ingest_history(uuid, text, text, text, text, text, text, text, timestamptz, text),
  public.whatsapp_contact_sync(uuid, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.whatsapp_number_token(text),
  public.conversation_ingest(uuid, text, text, text, text, text, timestamptz, text),
  public.conversation_ingest_echo(uuid, text, text, text, text, text, timestamptz),
  public.conversation_ingest_history(uuid, text, text, text, text, text, text, text, timestamptz, text),
  public.whatsapp_contact_sync(uuid, text, text, boolean)
  to service_role;
