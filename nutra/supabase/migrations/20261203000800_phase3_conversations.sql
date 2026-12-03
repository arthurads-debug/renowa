-- =====================================================================
-- Nutra · Fase 3 · Multiatendimento (parte interna)
-- Conversas e mensagens, fila e atribuição com concorrência (manual, rodízio, menor carga),
-- transferência, notas internas, vínculo com cliente e pedido criado dentro da conversa.
-- Mensagens chegam só pelo webhook oficial da WhatsApp Cloud API (public.conversation_ingest,
-- executável apenas pelo serviço). Envio pelo Nutra depende das credenciais (Aguardando credenciais).
-- =====================================================================

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  channel text not null default 'whatsapp' check (channel in ('whatsapp')),
  contact_wa_id text not null check (contact_wa_id ~ '^[0-9]{8,20}$'),
  contact_name text check (contact_name is null or length(contact_name) <= 160),
  customer_id uuid,
  status text not null default 'open' check (status in ('open', 'pending', 'closed')),
  assignee_user_id uuid references public.profiles(id),
  unread_count integer not null default 0 check (unread_count >= 0),
  last_message_at timestamptz not null default now(),
  last_inbound_at timestamptz,
  last_preview text check (last_preview is null or length(last_preview) <= 200),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, channel, contact_wa_id),
  foreign key (organization_id, customer_id) references public.customers(organization_id, id) on delete set null (customer_id)
);
create index conversations_inbox on public.conversations (organization_id, status, last_message_at desc);
create index conversations_assignee on public.conversations (organization_id, assignee_user_id) where status <> 'closed';
create index conversations_customer on public.conversations (customer_id);
create trigger conversations_touch before update on public.conversations for each row execute function private.touch_updated_at();

create table public.conversation_messages (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  conversation_id uuid not null,
  direction text not null check (direction in ('in', 'out', 'internal')),
  kind text not null default 'text' check (kind in ('text', 'image', 'audio', 'video', 'document', 'sticker', 'location', 'contacts',
                                                       'interactive', 'button', 'reaction', 'template', 'note', 'system', 'other')),
  body text check (body is null or length(body) <= 4096),
  external_id text check (external_id is null or length(external_id) <= 200),
  status text check (status is null or status in ('received', 'queued', 'sent', 'delivered', 'read', 'failed')),
  error text check (error is null or length(error) <= 1000),
  author_user_id uuid references public.profiles(id),
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check ((direction = 'internal') = (kind in ('note', 'system'))),
  foreign key (organization_id, conversation_id) references public.conversations(organization_id, id) on delete cascade
);
create index conversation_messages_thread on public.conversation_messages (conversation_id, occurred_at, id);
create unique index conversation_messages_external on public.conversation_messages (organization_id, external_id) where external_id is not null;

-- Pedido criado dentro da conversa (a coluna já existia desde a Fase 2)
alter table public.orders add constraint orders_conversation_fk
  foreign key (organization_id, conversation_id) references public.conversations(organization_id, id) on delete set null (conversation_id);
create index orders_conversation on public.orders (conversation_id) where conversation_id is not null;

-- Regras de distribuição e atendentes
create table public.conversation_settings (
  id uuid not null default gen_random_uuid() unique,   -- identificador para a auditoria
  organization_id uuid primary key references public.organizations(id) on delete restrict,
  assignment_mode text not null default 'manual' check (assignment_mode in ('manual', 'round_robin', 'least_load')),
  keep_previous_agent boolean not null default true,
  last_assigned_user_id uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);
create trigger conversation_settings_touch before update on public.conversation_settings for each row execute function private.touch_updated_at();
create trigger conversation_settings_audit after insert or update on public.conversation_settings
  for each row execute function private.audit_emit('conversation.settings');

create table public.conversation_agents (
  id uuid not null default gen_random_uuid() unique,   -- identificador para a auditoria
  organization_id uuid not null references public.organizations(id) on delete restrict,
  user_id uuid not null references public.profiles(id) on delete cascade,
  active boolean not null default true,
  max_open integer not null default 40 check (max_open between 1 and 500),
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create trigger conversation_agents_audit after insert or update or delete on public.conversation_agents
  for each row execute function private.audit_emit('conversation.agent');

-- ---------------------------------------------------------------------
-- Visibilidade: quem vê toda a equipe vê tudo; os demais veem a fila (sem responsável) e as suas
-- ---------------------------------------------------------------------
create or replace function private.conv_visible(org uuid, assignee uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_permission(org, 'conversations.read_all')
      or (private.has_permission(org, 'conversations.read') and (assignee is null or assignee = auth.uid()));
$$;

-- Usuário pode receber atendimentos: membro ativo cujo cargo responde atendimentos
create or replace function private.conv_can_reply(org uuid, uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships m join public.role_permissions rp on rp.role_key = m.role_key
                  where m.organization_id = org and m.user_id = uid and m.status = 'active' and rp.permission_key = 'conversations.reply');
$$;

alter table public.conversations enable row level security;
alter table public.conversation_messages enable row level security;
alter table public.conversation_settings enable row level security;
alter table public.conversation_agents enable row level security;
create policy conv_select on public.conversations for select to authenticated using (private.conv_visible(organization_id, assignee_user_id));
create policy convmsg_select on public.conversation_messages for select to authenticated using (exists (
  select 1 from public.conversations c where c.id = conversation_id and private.conv_visible(c.organization_id, c.assignee_user_id)));
create policy convset_select on public.conversation_settings for select to authenticated using (private.has_permission(organization_id, 'conversations.read'));
create policy convagent_select on public.conversation_agents for select to authenticated using (private.has_permission(organization_id, 'conversations.read'));
revoke insert, update, delete on public.conversations, public.conversation_messages, public.conversation_settings, public.conversation_agents
  from anon, authenticated;

-- Escolhe o atendente (trava a linha de configuração: duas mensagens simultâneas não pegam o mesmo "próximo")
create or replace function private.conv_pick_agent(org uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  s public.conversation_settings;
  pick uuid;
begin
  insert into public.conversation_settings (organization_id) values (org) on conflict do nothing;
  select * into s from public.conversation_settings where organization_id = org for update;
  if s.assignment_mode = 'manual' then return null; end if;
  with elig as (
    select a.user_id, a.max_open,
           (select count(*) from public.conversations c where c.organization_id = org and c.assignee_user_id = a.user_id and c.status <> 'closed') as load
      from public.conversation_agents a
     where a.organization_id = org and a.active and private.conv_can_reply(org, a.user_id)
  ), avail as (select * from elig where load < max_open)
  select user_id into pick from avail
   order by case when s.assignment_mode = 'least_load' then load else 0 end,
            case when s.assignment_mode = 'round_robin' then (user_id <= coalesce(s.last_assigned_user_id, '00000000-0000-0000-0000-000000000000'::uuid))::int else 0 end,
            user_id
   limit 1;
  if pick is not null then
    update public.conversation_settings set last_assigned_user_id = pick where organization_id = org;
  end if;
  return pick;
end $$;

create or replace function private.conv_system(org uuid, conv uuid, txt text) returns void
language sql security definer set search_path = '' as $$
  insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, author_user_id)
  values (org, conv, 'internal', 'system', txt, auth.uid());
$$;

create or replace function private.conv_user_name(uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(trim(full_name), ''), email) from public.profiles where id = uid;
$$;

-- ---------------------------------------------------------------------
-- Entrada pelo webhook (somente serviço): idempotente pelo id da mensagem do WhatsApp
-- ---------------------------------------------------------------------
create or replace function public.conversation_ingest(p_org uuid, p_wa_id text, p_name text, p_external_id text, p_kind text,
  p_body text, p_at timestamptz default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  c public.conversations;
  at timestamptz := least(coalesce(p_at, now()), now());
  mid bigint;
  cust uuid;
  s public.conversation_settings;
  new_conv boolean := false;
  reopened boolean := false;
  v_kind text := case when p_kind in ('text', 'image', 'audio', 'video', 'document', 'sticker', 'location', 'contacts', 'interactive', 'button', 'reaction')
                    then p_kind else 'other' end;
begin
  if p_external_id is null or length(p_external_id) = 0 then raise exception 'mensagem sem id' using errcode = '23514'; end if;
  if exists (select 1 from public.conversation_messages where organization_id = p_org and external_id = p_external_id) then
    return null;  -- reentrega do webhook
  end if;
  select * into c from public.conversations where organization_id = p_org and channel = 'whatsapp' and contact_wa_id = p_wa_id for update;
  if c.id is null then
    select id into cust from public.customers where organization_id = p_org and regexp_replace(coalesce(phone, ''), '\D', '', 'g') = p_wa_id limit 1;
    insert into public.conversations (organization_id, contact_wa_id, contact_name, customer_id, last_message_at)
    values (p_org, p_wa_id, nullif(left(trim(p_name), 160), ''), cust, at)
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
  if c.assignee_user_id is null then c.assignee_user_id := private.conv_pick_agent(p_org); end if;

  update public.conversations set
    status = case when status = 'closed' then 'open' else status end, closed_at = null,
    assignee_user_id = c.assignee_user_id,
    contact_name = coalesce(contact_name, nullif(left(trim(p_name), 160), '')),
    unread_count = unread_count + 1,
    last_message_at = greatest(last_message_at, at), last_inbound_at = greatest(coalesce(last_inbound_at, at), at),
    last_preview = left(coalesce(nullif(trim(p_body), ''), '[' || v_kind || ']'), 200)
   where id = c.id;

  if (new_conv or reopened) and c.assignee_user_id is not null then
    perform private.notify(p_org, c.assignee_user_id, 'conversation.assigned',
      case when new_conv then 'Novo atendimento' else 'Atendimento reaberto' end,
      coalesce(nullif(trim(p_name), ''), '+' || p_wa_id), '/atendimentos/' || c.id);
  end if;
  perform private.emit_event(p_org, 'conversation.message_received', 'conversations', c.id::text,
    jsonb_build_object('conversation_id', c.id, 'message_id', mid, 'kind', v_kind, 'new_conversation', new_conv, 'reopened', reopened,
                       'assignee_user_id', c.assignee_user_id), 'conv-in:' || p_org || ':' || p_external_id);
  return mid;
end $$;

-- Status de mensagens enviadas (sent → delivered → read; failed a qualquer momento)
create or replace function public.conversation_message_status(p_org uuid, p_external_id text, p_status text, p_error text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('sent', 'delivered', 'read', 'failed') then return; end if;
  update public.conversation_messages set status = p_status, error = case when p_status = 'failed' then left(p_error, 1000) else error end
   where organization_id = p_org and external_id = p_external_id and direction = 'out'
     and (p_status = 'failed'
          or array_position(array['queued','sent','delivered','read'], p_status) > coalesce(array_position(array['queued','sent','delivered','read'], status), 0));
end $$;

-- ---------------------------------------------------------------------
-- Ações da equipe
-- ---------------------------------------------------------------------
create or replace function private.conv_for_action(p_org uuid, p_conv uuid) returns public.conversations
language plpgsql security definer set search_path = '' as $$
declare c public.conversations;
begin
  if not private.has_permission(p_org, 'conversations.reply') and not private.has_permission(p_org, 'conversations.assign') then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  select * into c from public.conversations where id = p_conv and organization_id = p_org for update;
  if c.id is null or not private.conv_visible(p_org, c.assignee_user_id) then
    raise exception 'atendimento não encontrado' using errcode = 'P0002';
  end if;
  return c;
end $$;

-- Atribuir / transferir (supervisão) — p_user nulo devolve para a fila
create or replace function public.conversation_assign(p_org uuid, p_conv uuid, p_user uuid, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.conversations;
begin
  if not private.has_permission(p_org, 'conversations.assign') then raise exception 'sem permissão' using errcode = '42501'; end if;
  c := private.conv_for_action(p_org, p_conv);
  if p_user is not null and not private.conv_can_reply(p_org, p_user) then
    raise exception 'essa pessoa não atende conversas' using errcode = '23514';
  end if;
  if c.assignee_user_id is not distinct from p_user then return; end if;
  update public.conversations set assignee_user_id = p_user, status = case when status = 'closed' then 'open' else status end, closed_at = null
   where id = p_conv;
  perform private.conv_system(p_org, p_conv,
    case when p_user is null then 'Devolvido para a fila'
         when c.assignee_user_id is null then 'Atribuído a ' || private.conv_user_name(p_user)
         else 'Transferido de ' || private.conv_user_name(c.assignee_user_id) || ' para ' || private.conv_user_name(p_user) end
    || ' por ' || coalesce(private.conv_user_name(auth.uid()), 'sistema') || coalesce(': ' || nullif(trim(p_note), ''), ''));
  if p_user is not null and p_user <> auth.uid() then
    perform private.notify(p_org, p_user, 'conversation.assigned', 'Atendimento transferido para você',
      coalesce(c.contact_name, '+' || c.contact_wa_id) || coalesce(' — ' || nullif(trim(p_note), ''), ''), '/atendimentos/' || p_conv);
  end if;
  perform private.emit_event(p_org, 'conversation.assigned', 'conversations', p_conv::text,
    jsonb_build_object('conversation_id', p_conv, 'from', c.assignee_user_id, 'to', p_user, 'actor_user_id', auth.uid()),
    'conv-assign:' || p_conv || ':' || gen_random_uuid());
end $$;

-- Atendente puxa da fila para si (só se ainda estiver sem responsável)
create or replace function public.conversation_claim(p_org uuid, p_conv uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.conversations;
begin
  if not private.has_permission(p_org, 'conversations.reply') then raise exception 'sem permissão' using errcode = '42501'; end if;
  c := private.conv_for_action(p_org, p_conv);
  if c.assignee_user_id = auth.uid() then return; end if;
  if c.assignee_user_id is not null then raise exception 'outra pessoa já assumiu este atendimento' using errcode = '23514'; end if;
  update public.conversations set assignee_user_id = auth.uid(), status = case when status = 'closed' then 'open' else status end, closed_at = null
   where id = p_conv;
  perform private.conv_system(p_org, p_conv, private.conv_user_name(auth.uid()) || ' assumiu o atendimento');
  perform private.emit_event(p_org, 'conversation.assigned', 'conversations', p_conv::text,
    jsonb_build_object('conversation_id', p_conv, 'from', null, 'to', auth.uid(), 'actor_user_id', auth.uid()),
    'conv-assign:' || p_conv || ':' || gen_random_uuid());
end $$;

-- Status: aberto, aguardando cliente, encerrado (responsável ou supervisão)
create or replace function public.conversation_set_status(p_org uuid, p_conv uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.conversations;
begin
  c := private.conv_for_action(p_org, p_conv);
  if p_status not in ('open', 'pending', 'closed') then raise exception 'status inválido' using errcode = '23514'; end if;
  if c.assignee_user_id is distinct from auth.uid() and not private.has_permission(p_org, 'conversations.assign') then
    raise exception 'só o responsável ou a supervisão muda o status' using errcode = '42501';
  end if;
  if c.status = p_status then return; end if;
  update public.conversations set status = p_status, closed_at = case when p_status = 'closed' then now() end,
         unread_count = case when p_status = 'closed' then 0 else unread_count end
   where id = p_conv;
  perform private.conv_system(p_org, p_conv, case p_status when 'closed' then 'Atendimento encerrado' when 'pending' then 'Aguardando o cliente'
    else 'Atendimento reaberto' end || ' por ' || private.conv_user_name(auth.uid()));
  perform private.emit_event(p_org, 'conversation.status_changed', 'conversations', p_conv::text,
    jsonb_build_object('conversation_id', p_conv, 'from', c.status, 'to', p_status, 'actor_user_id', auth.uid()),
    'conv-status:' || p_conv || ':' || gen_random_uuid());
end $$;

-- Nota interna (não vai para o cliente)
create or replace function public.conversation_add_note(p_org uuid, p_conv uuid, p_body text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare mid bigint;
begin
  perform private.conv_for_action(p_org, p_conv);
  if p_body is null or length(trim(p_body)) = 0 or length(p_body) > 4000 then raise exception 'nota vazia ou longa demais' using errcode = '23514'; end if;
  insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, author_user_id)
  values (p_org, p_conv, 'internal', 'note', trim(p_body), auth.uid()) returning id into mid;
  return mid;
end $$;

-- Lido pelo responsável
create or replace function public.conversation_mark_read(p_org uuid, p_conv uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.conversations set unread_count = 0
   where id = p_conv and organization_id = p_org and unread_count > 0 and assignee_user_id = auth.uid();
end $$;

-- Vincula (ou desvincula) o cliente do cadastro
create or replace function public.conversation_link_customer(p_org uuid, p_conv uuid, p_customer uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.conversations;
begin
  c := private.conv_for_action(p_org, p_conv);
  if p_customer is not null and not exists (select 1 from public.customers where id = p_customer and organization_id = p_org) then
    raise exception 'cliente não encontrado' using errcode = 'P0002';
  end if;
  update public.conversations set customer_id = p_customer where id = p_conv;
  perform private.conv_system(p_org, p_conv, case when p_customer is null then 'Cliente desvinculado'
    else 'Vinculado ao cliente ' || (select name from public.customers where id = p_customer) end || ' por ' || private.conv_user_name(auth.uid()));
end $$;

-- Pedido criado dentro da conversa (chamado na mesma transação de create_order)
create or replace function public.order_attach_conversation(p_org uuid, p_order uuid, p_conv uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  c public.conversations;
begin
  if not private.has_permission(p_org, 'orders.create') then raise exception 'sem permissão' using errcode = '42501'; end if;
  c := private.conv_for_action(p_org, p_conv);
  select * into o from public.orders where id = p_order and organization_id = p_org for update;
  if o.id is null then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  if o.conversation_id is not null then raise exception 'o pedido já pertence a um atendimento' using errcode = '23514'; end if;
  if c.customer_id is distinct from o.customer_id then raise exception 'o cliente do pedido é diferente do cliente do atendimento' using errcode = '23514'; end if;
  update public.orders set conversation_id = p_conv where id = p_order;
  perform private.conv_system(p_org, p_conv, 'Pedido #' || o.number || ' criado neste atendimento por ' || private.conv_user_name(auth.uid()));
end $$;

-- Configuração da distribuição e dos atendentes (supervisão)
create or replace function public.conversation_configure(p_org uuid, p_mode text, p_keep_previous boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'conversations.assign') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_mode not in ('manual', 'round_robin', 'least_load') then raise exception 'modo inválido' using errcode = '23514'; end if;
  insert into public.conversation_settings (organization_id, assignment_mode, keep_previous_agent) values (p_org, p_mode, p_keep_previous)
  on conflict (organization_id) do update set assignment_mode = excluded.assignment_mode, keep_previous_agent = excluded.keep_previous_agent;
end $$;

create or replace function public.conversation_set_agent(p_org uuid, p_user uuid, p_active boolean, p_max_open integer default 40) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'conversations.assign') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_active and not private.conv_can_reply(p_org, p_user) then raise exception 'essa pessoa não atende conversas' using errcode = '23514'; end if;
  if p_max_open is null or p_max_open < 1 or p_max_open > 500 then raise exception 'limite inválido (1 a 500)' using errcode = '23514'; end if;
  insert into public.conversation_agents (organization_id, user_id, active, max_open) values (p_org, p_user, p_active, p_max_open)
  on conflict (organization_id, user_id) do update set active = excluded.active, max_open = excluded.max_open;
end $$;

-- Painel do atendimento
create or replace function public.conversation_summary(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'conversations.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (select jsonb_build_object(
    'queue', count(*) filter (where status <> 'closed' and assignee_user_id is null),
    'mine', count(*) filter (where status <> 'closed' and assignee_user_id = auth.uid()),
    'mine_unread', count(*) filter (where status <> 'closed' and assignee_user_id = auth.uid() and unread_count > 0),
    'open', count(*) filter (where status = 'open'),
    'pending', count(*) filter (where status = 'pending'),
    'waiting_reply', count(*) filter (where status = 'open' and unread_count > 0),
    'closed_today', count(*) filter (where status = 'closed' and closed_at >= date_trunc('day', now() at time zone private.org_tz(p_org)) at time zone private.org_tz(p_org))
  ) from public.conversations c where c.organization_id = p_org and private.conv_visible(p_org, c.assignee_user_id));
end $$;

-- Entrega do pedido avisa o vendedor com o link do atendimento de origem
create or replace function private.orders_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.logistics_status = 'delivered' and old.logistics_status <> 'delivered' then
    perform private.notify(new.organization_id, new.seller_user_id, 'order.delivered',
      'Pedido #' || new.number || ' entregue', 'O cliente recebeu o pedido.',
      case when new.conversation_id is not null then '/atendimentos/' || new.conversation_id || '?order=' || new.id else '/pedidos/' || new.id end);
  elsif new.logistics_status = 'incident' and old.logistics_status <> 'incident' then
    perform private.notify(new.organization_id, new.seller_user_id, 'order.incident',
      'Ocorrência no pedido #' || new.number, null, '/pedidos/' || new.id);
  end if;
  if new.financial_status = 'received' and old.financial_status <> 'received' then
    perform private.notify(new.organization_id, new.seller_user_id, 'order.received',
      'Pedido #' || new.number || ' recebido', 'Pagamento integral registrado.', '/pedidos/' || new.id);
  end if;
  return new;
end $$;

revoke execute on function public.conversation_ingest(uuid, text, text, text, text, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.conversation_message_status(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_ingest(uuid, text, text, text, text, text, timestamptz) to service_role;
grant execute on function public.conversation_message_status(uuid, text, text, text) to service_role;
revoke execute on function public.conversation_assign(uuid, uuid, uuid, text) from public, anon;
revoke execute on function public.conversation_claim(uuid, uuid) from public, anon;
revoke execute on function public.conversation_set_status(uuid, uuid, text) from public, anon;
revoke execute on function public.conversation_add_note(uuid, uuid, text) from public, anon;
revoke execute on function public.conversation_mark_read(uuid, uuid) from public, anon;
revoke execute on function public.conversation_link_customer(uuid, uuid, uuid) from public, anon;
revoke execute on function public.order_attach_conversation(uuid, uuid, uuid) from public, anon;
revoke execute on function public.conversation_configure(uuid, text, boolean) from public, anon;
revoke execute on function public.conversation_set_agent(uuid, uuid, boolean, integer) from public, anon;
revoke execute on function public.conversation_summary(uuid) from public, anon;
grant execute on function public.conversation_assign(uuid, uuid, uuid, text) to authenticated, service_role;
grant execute on function public.conversation_claim(uuid, uuid) to authenticated, service_role;
grant execute on function public.conversation_set_status(uuid, uuid, text) to authenticated, service_role;
grant execute on function public.conversation_add_note(uuid, uuid, text) to authenticated, service_role;
grant execute on function public.conversation_mark_read(uuid, uuid) to authenticated, service_role;
grant execute on function public.conversation_link_customer(uuid, uuid, uuid) to authenticated, service_role;
grant execute on function public.order_attach_conversation(uuid, uuid, uuid) to authenticated, service_role;
grant execute on function public.conversation_configure(uuid, text, boolean) to authenticated, service_role;
grant execute on function public.conversation_set_agent(uuid, uuid, boolean, integer) to authenticated, service_role;
grant execute on function public.conversation_summary(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Demonstração: conversas fictícias com clientes fictícios
-- ---------------------------------------------------------------------
create or replace function private.seed_demo_conversations(org uuid, uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  scripts text[] := array[
    'C:Oi, boa tarde! Vi o anúncio do colágeno, ainda tem?|V:Boa tarde! Tem sim 😊 O Colágeno Hidrolisado 300g sai por R$ 89,90 e o Kit Beleza (Colágeno + Ômega 3) por R$ 139,90.|C:E como funciona o pagamento?|V:Aqui é pagamento na entrega: você só paga quando receber, por Pix, cartão ou dinheiro.|C:Ah, que ótimo! Quero o kit então|V:Perfeito! Me confirma seu endereço completo com CEP?|C:Rua dos Mundurucus, 1520, Batista Campos, Belém. CEP 66035-360|V:Anotado! Pedido criado, chega em 3 a 5 dias úteis. Qualquer coisa me chama aqui.',
    'C:Olá, o whey é bom pra quem tá começando na academia?|V:Olá! É sim. O Whey Isolado ajuda na recuperação e é fácil de digerir. Muita gente leva junto com a creatina no Kit Treino.|C:Quanto fica o kit?|V:R$ 239,90 com frete grátis para a sua cidade.|C:Vou pensar e te falo amanhã',
    'C:Bom dia, meu pedido ainda não chegou|V:Bom dia! Vou verificar agora. Pode me passar seu nome completo?|C:Isso, já passei pro outro atendente ontem|V:Achei aqui: está em trânsito, saiu para entrega hoje de manhã. Deve chegar até o fim do dia.|C:Obrigada!',
    'C:Oi! Tomo ômega 3 de outra marca, o de vocês tem quantos mg de EPA e DHA?|V:Oi! Vou te mandar a tabela nutricional completa. Sobre uso com outros suplementos ou medicamentos, o ideal é confirmar com seu médico ou nutricionista, combinado?|C:Combinado, manda a tabela por favor',
    'C:Quero comprar mais 2 colágenos igual da última vez|V:Que bom que gostou! Mesmo endereço da última compra?|C:Sim, o mesmo|V:Fechado: 2 Colágenos 300g, total R$ 179,80. Confirmo o pedido?|C:Pode confirmar',
    'C:Boa noite, vocês entregam em Santarém?|V:Boa noite! Entregamos sim, o prazo para Santarém é de 6 a 9 dias úteis.|C:E o pagamento é na entrega mesmo?|V:Sim, você só paga quando receber.|C:Vou querer a melatonina então',
    'C:O entregador passou e eu não estava em casa 😕|V:Poxa! Vou abrir uma ocorrência com a transportadora para nova tentativa. Amanhã alguém vai estar no endereço?|C:Amanhã depois das 14h sim',
    'C:Oi, quanto custa a vitamina D?|V:Oi! A Vitamina D3 2000UI com 60 cápsulas sai por R$ 39,90.|C:Tem desconto levando 3?'
  ];
  steps text[]; step text; sc int; c uuid; cv uuid; i int; k int; n int;
  base timestamptz; at timestamptz; st text; asg uuid; last_in timestamptz; prev text; unread int;
  cust record; ord record; cnt int := 0;
begin
  if not exists (select 1 from public.organizations where id = org and is_demo) then
    raise exception 'apenas organizações de demonstração' using errcode = '42501';
  end if;
  perform setseed(0.4343);
  insert into public.conversation_settings (organization_id, assignment_mode, last_assigned_user_id) values (org, 'round_robin', uid)
  on conflict (organization_id) do nothing;
  insert into public.conversation_agents (organization_id, user_id, active, max_open) values (org, uid, true, 60) on conflict do nothing;

  for cust in select id, name, phone from public.customers where organization_id = org and phone is not null order by random() limit 34 loop
    cnt := cnt + 1;
    sc := 1 + ((cnt - 1) % array_length(scripts, 1));
    steps := string_to_array(scripts[sc], '|');
    -- estado: fila, minhas abertas, aguardando cliente, encerradas
    if cnt <= 7 then st := 'open'; asg := null; n := 1 + floor(random() * 2)::int; base := now() - make_interval(mins => 5 + floor(random() * 240)::int);
    elsif cnt <= 17 then st := 'open'; asg := uid; n := array_length(steps, 1); base := now() - make_interval(hours => 1 + floor(random() * 20)::int);
    elsif cnt <= 21 then st := 'pending'; asg := uid; n := array_length(steps, 1); base := now() - make_interval(hours => 20 + floor(random() * 50)::int);
    else st := 'closed'; asg := uid; n := array_length(steps, 1); base := now() - make_interval(days => 2 + floor(random() * 20)::int);
    end if;
    n := least(n, array_length(steps, 1));
    -- nas abertas atribuídas, metade termina com mensagem do cliente (esperando resposta)
    if st = 'open' and asg is not null and random() < 0.5 then
      while n > 1 and left(steps[n], 2) <> 'C:' loop n := n - 1; end loop;
    end if;
    insert into public.conversations (organization_id, contact_wa_id, contact_name, customer_id, status, assignee_user_id, created_at, last_message_at)
    values (org, regexp_replace(cust.phone, '\D', '', 'g'), cust.name, cust.id, st, asg, base, base)
    on conflict do nothing returning id into cv;
    if cv is null then continue; end if;
    at := base; last_in := null; unread := 0; prev := null;
    for k in 1..n loop
      step := steps[k];
      at := at + make_interval(mins => 1 + floor(random() * 12)::int, secs => floor(random() * 50)::int);
      if left(step, 2) = 'C:' then
        insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, occurred_at, created_at)
        values (org, cv, 'in', 'text', substr(step, 3), 'wamid.DEMO' || replace(gen_random_uuid()::text, '-', ''), 'received', at, at);
        last_in := at; unread := unread + 1;
      else
        insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, author_user_id, occurred_at, created_at)
        values (org, cv, 'out', 'text', substr(step, 3), 'wamid.DEMO' || replace(gen_random_uuid()::text, '-', ''),
                case when at < now() - interval '1 hour' then 'read' else 'delivered' end, uid, at, at);
        unread := 0;
      end if;
      prev := substr(step, 3);
    end loop;
    if cnt = 2 and asg is not null then
      insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, author_user_id, occurred_at, created_at)
      values (org, cv, 'internal', 'note', 'Cliente prefere contato à tarde.', uid, at, at);
    end if;
    -- vincula um pedido do cliente às conversas de venda (scripts 1, 5 e 6)
    if sc in (1, 5, 6) then
      select id, number into ord from public.orders where organization_id = org and customer_id = cust.id and conversation_id is null
        and commercial_status = 'confirmed' order by created_at desc limit 1;
      if ord.id is not null then
        update public.orders set conversation_id = cv where id = ord.id;
        insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, author_user_id, occurred_at, created_at)
        values (org, cv, 'internal', 'system', 'Pedido #' || ord.number || ' criado neste atendimento', uid, at, at);
      end if;
    end if;
    if st = 'closed' then
      at := at + interval '30 minutes';
      insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, author_user_id, occurred_at, created_at)
      values (org, cv, 'internal', 'system', 'Atendimento encerrado', uid, at, at);
    end if;
    update public.conversations set last_message_at = at, last_inbound_at = last_in, last_preview = left(prev, 200),
           unread_count = case when st = 'closed' then 0 else unread end, closed_at = case when st = 'closed' then at end
     where id = cv;
  end loop;
  delete from public.outbox_events where organization_id = org and published_at is null;
end $$;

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
  return org_id;
end $$;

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
  delete from public.payables where organization_id = p_org;
  delete from public.order_payments where organization_id = p_org;
  delete from public.order_returns where organization_id = p_org;
  delete from public.logistics_incidents where organization_id = p_org;
  delete from public.tracking_events where organization_id = p_org;
  delete from public.orders where organization_id = p_org;
  delete from public.conversation_messages where organization_id = p_org;
  delete from public.conversations where organization_id = p_org;
  delete from public.conversation_agents where organization_id = p_org;
  delete from public.conversation_settings where organization_id = p_org;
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

-- Demonstrações existentes ganham os atendimentos agora
do $$
declare r record;
begin
  for r in select o.id, (select m.user_id from public.memberships m where m.organization_id = o.id and m.role_key = 'owner' order by m.created_at limit 1) as uid
             from public.organizations o where o.is_demo loop
    if r.uid is not null then perform private.seed_demo_conversations(r.id, r.uid); end if;
  end loop;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema private to service_role;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.has_permission(uuid, text) to authenticated;
grant execute on function private.my_rank(uuid) to authenticated;
grant execute on function private.shares_org(uuid) to authenticated;
grant execute on function private.conv_visible(uuid, uuid) to authenticated;
