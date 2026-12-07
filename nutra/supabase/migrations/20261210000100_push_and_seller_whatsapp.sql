-- =====================================================================
-- Nutra · Notificações no celular (Web Push) e WhatsApp da atendente
-- 1) Cada notificação do sino também vai para o celular de quem ativou (inscrições Web Push).
-- 2) Venda fechada e dinheiro recebido avisam gestores (dono, administrador, gerente) e a vendedora do pedido.
-- 3) Nova ação de automação: mandar mensagem no WhatsApp da atendente (ex.: pedido entregue → cobrar).
-- =====================================================================

-- ---------------------------------------------------------------------
-- WhatsApp de cada pessoa da equipe (por organização)
-- ---------------------------------------------------------------------
alter table public.memberships add column whatsapp text check (whatsapp is null or whatsapp ~ '^[0-9]{12,15}$');

-- A própria pessoa ou quem gerencia a equipe
create or replace function public.member_set_whatsapp(p_org uuid, p_user uuid, p_phone text) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); ph text := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), '');
begin
  if uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  if not (private.is_active_member(p_org, uid) and (p_user = uid or private.has_permission(p_org, 'team.manage'))) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if ph is not null and length(ph) in (10, 11) then ph := '55' || ph; end if;   -- DDD + número: Brasil
  if ph is not null and ph !~ '^[0-9]{12,15}$' then raise exception 'WhatsApp inválido: use DDD + número' using errcode = '23514'; end if;
  update public.memberships set whatsapp = ph where organization_id = p_org and user_id = p_user and status = 'active';
  if not found then raise exception 'pessoa não encontrada' using errcode = 'P0002'; end if;
end $$;

-- WhatsApp de cada pessoa (para quem gerencia a equipe)
create or replace function public.member_whatsapp_list(p_org uuid) returns table (user_id uuid, whatsapp text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'team.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query select m.user_id, m.whatsapp from public.memberships m where m.organization_id = p_org and m.status = 'active';
end $$;

-- ---------------------------------------------------------------------
-- Inscrições Web Push (por aparelho; cada pessoa só vê as próprias)
-- ---------------------------------------------------------------------
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh text not null check (length(p256dh) between 20 and 200),
  auth text not null check (length(auth) between 8 and 100),
  device text check (device is null or length(device) <= 120),
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  failures integer not null default 0
);
create index push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
create policy push_select on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.push_subscriptions from anon, authenticated;

create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_device text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_device, 120))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
    device = excluded.device, failures = 0;
end $$;

create or replace function public.push_unsubscribe(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

-- Chaves VAPID do servidor: geradas uma vez pelo próprio servidor e guardadas fora do alcance dos usuários
create table private.web_push_keys (
  id boolean primary key default true check (id),
  public_key text not null,
  private_key text not null,
  created_at timestamptz not null default now()
);

-- Serviço: grava as chaves se ainda não existem e devolve as que valem
create or replace function public.web_push_keys_init(p_public text, p_private text) returns table (public_key text, private_key text)
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  insert into private.web_push_keys (public_key, private_key) values (p_public, p_private) on conflict (id) do nothing;
  return query select k.public_key, k.private_key from private.web_push_keys k;
end $$;

create or replace function public.web_push_keys_get() returns table (public_key text, private_key text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query select k.public_key, k.private_key from private.web_push_keys k;
end $$;

-- Serviço: a notificação e os aparelhos de quem a recebe
create or replace function public.push_targets(p_notification uuid)
returns table (title text, body text, link text, kind text, endpoint text, p256dh text, auth text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query select n.title, n.body, n.link, n.kind, s.endpoint, s.p256dh, s.auth
    from public.notifications n join public.push_subscriptions s on s.user_id = n.user_id
   where n.id = p_notification and n.read_at is null;
end $$;

-- Serviço: resultado do envio (aparelho que saiu é apagado)
create or replace function public.push_result(p_endpoint text, p_ok boolean, p_gone boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_gone then delete from public.push_subscriptions where endpoint = p_endpoint;
  elsif p_ok then update public.push_subscriptions set last_ok_at = now(), failures = 0 where endpoint = p_endpoint;
  else update public.push_subscriptions set failures = failures + 1 where endpoint = p_endpoint;
  end if;
end $$;

-- A notificação passa a levar o próprio id no evento (o envio ao celular busca título e link por ele)
create or replace function private.notify(org uuid, uid uuid, k text, t text, b text, l text) returns void
language plpgsql security definer set search_path = '' as $$
declare nid uuid;
begin
  if uid is null or not private.is_active_member(org, uid) then return; end if;
  insert into public.notifications (organization_id, user_id, kind, title, body, link) values (org, uid, k, t, b, l) returning id into nid;
  perform private.emit_event(org, 'notification.created', 'notifications', uid::text,
    jsonb_build_object('user_id', uid, 'kind', k, 'notification_id', nid), 'notif:' || nid);
end $$;

-- Teste: a própria pessoa recebe um aviso agora
create or replace function public.push_test(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_active_member(p_org, auth.uid()) then raise exception 'sem permissão' using errcode = '42501'; end if;
  perform private.notify(p_org, auth.uid(), 'push.test', 'Notificações ativadas ✓', 'É assim que os avisos do Nutra chegam neste aparelho.', '/notificacoes');
end $$;

-- ---------------------------------------------------------------------
-- Venda fechada e dinheiro recebido: gestores + vendedora (quem fez a ação não é avisado)
-- ---------------------------------------------------------------------
create or replace function private.notify_order_team(o public.orders, k text, t text, b text) returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select distinct m.user_id from public.memberships m
            where m.organization_id = o.organization_id and m.status = 'active'
              and (m.role_key in ('owner', 'admin', 'manager') or m.user_id = o.seller_user_id)
              and m.user_id is distinct from auth.uid() loop
    perform private.notify(o.organization_id, r.user_id, k, t, b, '/pedidos/' || o.id);
  end loop;
end $$;

create or replace function private.orders_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text; cust text; diff bigint;
begin
  if new.logistics_status = 'delivered' and old.logistics_status <> 'delivered' then
    perform private.notify(new.organization_id, new.seller_user_id, 'order.delivered',
      'Pedido #' || new.number || ' entregue', 'O cliente recebeu o pedido.',
      case when new.conversation_id is not null then '/atendimentos/' || new.conversation_id || '?order=' || new.id else '/pedidos/' || new.id end);
  elsif new.logistics_status = 'incident' and old.logistics_status <> 'incident' then
    perform private.notify(new.organization_id, new.seller_user_id, 'order.incident',
      'Ocorrência no pedido #' || new.number, null, '/pedidos/' || new.id);
  end if;

  if new.commercial_status = 'confirmed' and old.commercial_status <> 'confirmed' then
    select c.name into cust from public.customers c where c.id = new.customer_id;
    select coalesce(nullif(trim(p.full_name), ''), p.email) into who from public.profiles p where p.id = new.seller_user_id;
    perform private.notify_order_team(new, 'order.confirmed',
      'Venda fechada · #' || new.number || ' · ' || private.brl(new.total_cents),
      left(coalesce(cust, 'Cliente') || coalesce(' · vendedora ' || who, ''), 1000));
  end if;

  if new.received_cents > old.received_cents then
    diff := new.received_cents - old.received_cents;
    select c.name into cust from public.customers c where c.id = new.customer_id;
    perform private.notify_order_team(new, 'order.received',
      'Dinheiro recebido · ' || private.brl(diff) || ' · pedido #' || new.number,
      left(coalesce(cust, 'Cliente') || ' · ' || case when new.received_cents >= new.total_cents then 'pedido quitado'
        else 'falta receber ' || private.brl(new.total_cents - new.received_cents) end, 1000));
  end if;
  return new;
end $$;

-- R$ 1.234,56
create or replace function private.brl(c bigint) returns text
language sql immutable set search_path = '' as $$
  select 'R$ ' || replace(replace(replace(to_char(c / 100.0, 'FM999G999G999G990D00'), ',', '#'), '.', ','), '#', '.');
$$;

-- ---------------------------------------------------------------------
-- Automações: ação "WhatsApp da atendente"
-- ---------------------------------------------------------------------
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.automations'::regclass and contype = 'c'
            and pg_get_constraintdef(oid) like '%action%' loop
    execute format('alter table public.automations drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.automations
  add constraint automations_action_kind check (action in ('whatsapp', 'whatsapp_seller', 'task', 'notify')),
  add constraint automations_whatsapp_content check (action not in ('whatsapp', 'whatsapp_seller') or message is not null or template_name is not null),
  add constraint automations_text_content check (action in ('whatsapp', 'whatsapp_seller') or message is not null);

-- Contexto ganha telefone, endereço, itens, valores e o WhatsApp da vendedora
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
             'phone_number_id', (select ic.config->>'phone_number_id' from public.integration_connections ic
                                  where ic.organization_id = p_org and ic.provider = 'whatsapp_cloud' and ic.status in ('connected', 'error')))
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
             'phone_number_id', (select ic.config->>'phone_number_id' from public.integration_connections ic
                                  where ic.organization_id = p_org and ic.provider = 'whatsapp_cloud' and ic.status in ('connected', 'error')))
      into r
      from public.conversations c left join public.customers cu on cu.id = c.customer_id left join public.profiles sp on sp.id = c.assignee_user_id
      left join public.memberships sm on sm.organization_id = c.organization_id and sm.user_id = c.assignee_user_id and sm.status = 'active'
     where c.id = p_conv and c.organization_id = p_org;
  end if;
  return r;
end $$;

revoke execute on function private.notify_order_team(public.orders, text, text, text), private.brl(bigint) from public, anon, authenticated;
revoke execute on function public.member_set_whatsapp(uuid, uuid, text), public.member_whatsapp_list(uuid) from public, anon;
revoke execute on function public.push_subscribe(text, text, text, text) from public, anon;
revoke execute on function public.push_unsubscribe(text) from public, anon;
revoke execute on function public.push_test(uuid) from public, anon;
revoke execute on function public.web_push_keys_init(text, text), public.web_push_keys_get(), public.push_targets(uuid),
  public.push_result(text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.web_push_keys_init(text, text), public.web_push_keys_get(), public.push_targets(uuid),
  public.push_result(text, boolean, boolean) to service_role;
grant execute on function public.member_set_whatsapp(uuid, uuid, text), public.member_whatsapp_list(uuid), public.push_subscribe(text, text, text, text),
  public.push_unsubscribe(text), public.push_test(uuid) to authenticated;
