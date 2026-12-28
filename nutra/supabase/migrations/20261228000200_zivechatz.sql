-- =====================================================================
-- ZiveChatz: conversas da plataforma de atendimento, só para leitura.
-- Login OAuth (PKCE) pela tela deles; acesso e renovação ficam no Vault. A pessoa escolhe UMA conexão (número) e a vendedora dona dela.
-- As conversas entram com source = 'zivechatz' e status 'closed': não contam na fila, não avisam e não disparam automação nem funil.
-- =====================================================================
alter table public.conversations add column source text check (source is null or source in ('zivechatz'));
create index conversations_source on public.conversations (organization_id, source, last_message_at desc) where source is not null;

create table private.zive_links (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  client_id text not null check (length(client_id) between 4 and 200),
  redirect_uri text not null check (length(redirect_uri) <= 500),
  tokens_id uuid not null,
  connections jsonb not null default '[]',
  connection_id bigint, connection_name text check (length(connection_name) <= 120), connection_number text check (length(connection_number) <= 30),
  seller_user_id uuid references public.profiles(id) on delete set null,
  since timestamptz, cursor_at timestamptz, backfill_page integer not null default 1, backfill_done_at timestamptz,
  last_ok_at timestamptz, last_error text check (length(last_error) <= 500), needs_login boolean not null default false, sync_started_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table private.zive_logins (
  state_hash text primary key, organization_id uuid not null references public.organizations(id) on delete cascade, user_id uuid not null,
  verifier text not null, client_id text not null, redirect_uri text not null, created_at timestamptz not null default now()
);
create table private.zive_tickets (
  organization_id uuid not null references public.organizations(id) on delete cascade, ticket_id bigint not null,
  contact_number text not null, contact_name text, remote_at timestamptz not null, synced_at timestamptz, tries smallint not null default 0,
  primary key (organization_id, ticket_id)
);
create index zive_tickets_pending on private.zive_tickets (organization_id, remote_at desc) where synced_at is null or synced_at < remote_at;
revoke all on private.zive_links, private.zive_logins, private.zive_tickets from public, anon, authenticated;

create or replace function private.zive_manage(p_org uuid) returns void language plpgsql stable set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then
    raise exception 'a organização de demonstração não se conecta a contas reais' using errcode = '42501';
  end if;
end $$;
create or replace function private.zive_service() returns void language plpgsql stable set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
end $$;

-- Ida do login: state de uso único (15 min), amarrado à organização e à pessoa. O registro no servidor deles é reaproveitado.
create or replace function public.zive_client(p_org uuid, p_redirect text) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.zive_manage(p_org);
  return (select client_id from private.zive_links where organization_id = p_org and redirect_uri = p_redirect);
end $$;
create or replace function public.zive_begin(p_org uuid, p_state_hash text, p_verifier text, p_client text, p_redirect text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.zive_manage(p_org);
  delete from private.zive_logins where created_at < now() - interval '15 minutes' or (organization_id = p_org and user_id = auth.uid());
  insert into private.zive_logins (state_hash, organization_id, user_id, verifier, client_id, redirect_uri) values (p_state_hash, p_org, auth.uid(), p_verifier, p_client, p_redirect);
end $$;
create or replace function public.zive_take(p_org uuid, p_state_hash text) returns table (verifier text, client_id text, redirect_uri text)
language plpgsql security definer set search_path = '' as $$
begin
  perform private.zive_manage(p_org);
  return query delete from private.zive_logins l where l.state_hash = p_state_hash and l.organization_id = p_org and l.user_id = auth.uid()
     and l.created_at > now() - interval '15 minutes' returning l.verifier, l.client_id, l.redirect_uri;
end $$;

create or replace function public.zive_store(p_org uuid, p_client text, p_redirect text, p_tokens text, p_connections jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare l private.zive_links; sid uuid; keep boolean;
begin
  perform private.zive_manage(p_org);
  if length(coalesce(p_tokens, '')) not between 20 and 20000 or jsonb_typeof(p_connections) <> 'array' then raise exception 'resposta inválida da ZiveChatz' using errcode = '23514'; end if;
  select * into l from private.zive_links where organization_id = p_org for update;
  if l.tokens_id is not null and exists (select 1 from vault.secrets where id = l.tokens_id) then
    sid := l.tokens_id; perform vault.update_secret(sid, p_tokens);
  else sid := vault.create_secret(p_tokens, 'nutra_zive_' || replace(gen_random_uuid()::text, '-', ''), 'ZiveChatz (Nutra)'); end if;
  -- entrou de novo na mesma empresa: a conexão escolhida continua valendo
  keep := exists (select 1 from jsonb_array_elements(p_connections) x where (x->>'id')::bigint = l.connection_id);
  insert into private.zive_links as z (organization_id, client_id, redirect_uri, tokens_id, connections) values (p_org, p_client, p_redirect, sid, p_connections)
  on conflict (organization_id) do update set client_id = excluded.client_id, redirect_uri = excluded.redirect_uri, tokens_id = excluded.tokens_id, connections = excluded.connections,
    connection_id = case when keep then z.connection_id end, last_error = null, needs_login = false, sync_started_at = null, updated_at = now();
end $$;

create or replace function public.zive_choose(p_org uuid, p_connection bigint, p_seller uuid, p_since date) returns void
language plpgsql security definer set search_path = '' as $$
declare l private.zive_links; c jsonb;
begin
  perform private.zive_manage(p_org);
  select * into l from private.zive_links where organization_id = p_org for update;
  if not found then raise exception 'entre na ZiveChatz antes' using errcode = '23514'; end if;
  select x into c from jsonb_array_elements(l.connections) x where (x->>'id')::bigint = p_connection;
  if c is null then raise exception 'conexão não encontrada na ZiveChatz' using errcode = '23514'; end if;
  if not private.conv_can_reply(p_org, p_seller) then raise exception 'escolha uma pessoa da equipe que atende clientes' using errcode = '23514'; end if;
  if p_since > current_date or p_since < current_date - 180 then raise exception 'escolha uma data dos últimos 6 meses' using errcode = '23514'; end if;
  if l.connection_id is distinct from p_connection then delete from private.zive_tickets where organization_id = p_org; end if;
  update private.zive_links set connection_id = p_connection, connection_name = left(c->>'name', 120), connection_number = left(c->>'number', 30), seller_user_id = p_seller,
    since = p_since::timestamp at time zone 'America/Belem', cursor_at = case when l.connection_id = p_connection and p_since::timestamp at time zone 'America/Belem' >= l.since then cursor_at end,
    backfill_page = 1, backfill_done_at = null, last_error = null, updated_at = now() where organization_id = p_org;
  update public.conversations set assignee_user_id = p_seller
   where organization_id = p_org and source = 'zivechatz' and status = 'closed' and l.connection_id = p_connection and assignee_user_id is distinct from p_seller;
end $$;

create or replace function public.zive_disconnect(p_org uuid, p_erase boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  perform private.zive_manage(p_org);
  delete from private.zive_links where organization_id = p_org returning tokens_id into sid;
  delete from private.zive_tickets where organization_id = p_org;
  if sid is not null then delete from vault.secrets where id = sid; end if;
  -- só as que ninguém usou no Nutra (atendimento reaberto ou com pedido criado nele continua)
  if p_erase then
    delete from public.conversations c where c.organization_id = p_org and c.source = 'zivechatz' and c.status = 'closed' and c.whatsapp_number_id is null
       and not exists (select 1 from public.orders o where o.conversation_id = c.id);
  end if;
end $$;

-- Situação para a tela (nunca devolve o acesso)
create or replace function public.zive_status(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'integrations.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (select jsonb_build_object('connections', l.connections, 'connection_id', l.connection_id, 'connection_name', l.connection_name, 'connection_number', l.connection_number,
      'seller_id', l.seller_user_id, 'seller_name', (select coalesce(nullif(trim(p.full_name), ''), p.email) from public.profiles p where p.id = l.seller_user_id),
      'since', (l.since at time zone 'America/Belem')::date, 'last_ok_at', l.last_ok_at, 'last_error', l.last_error, 'needs_login', l.needs_login, 'history_done', l.backfill_done_at is not null,
      'pending', (select count(*) from private.zive_tickets t where t.organization_id = p_org and (t.synced_at is null or t.synced_at < t.remote_at)),
      'conversations', (select count(*) from public.conversations c where c.organization_id = p_org and c.source = 'zivechatz'))
    from private.zive_links l where l.organization_id = p_org);
end $$;

-- ---------------------------------------------------------------------
-- Somente serviço (rotina de cada minuto)
-- ---------------------------------------------------------------------
create or replace function public.zive_claim(p_org uuid default null) returns table (organization_id uuid, client_id text, tokens text, connection_id bigint, since timestamptz,
  cursor_at timestamptz, backfill_page integer, backfill_done boolean)
language plpgsql security definer set search_path = '' as $$
begin
  perform private.zive_service();
  return query with due as (
    select l.organization_id from private.zive_links l join public.organizations o on o.id = l.organization_id
     where (p_org is null or l.organization_id = p_org) and l.connection_id is not null and not l.needs_login and not o.is_demo
       and (l.sync_started_at is null or l.sync_started_at < now() - interval '3 minutes')
       and (l.last_ok_at is null or l.last_ok_at < now() - interval '45 seconds' or l.backfill_done_at is null)
     order by l.last_ok_at nulls first limit 3 for update of l skip locked)
  update private.zive_links l set sync_started_at = now() from due, vault.decrypted_secrets d
   where l.organization_id = due.organization_id and d.id = l.tokens_id
  returning l.organization_id, l.client_id, d.decrypted_secret::text, l.connection_id, l.since, l.cursor_at, l.backfill_page, l.backfill_done_at is not null;
end $$;
create or replace function public.zive_tokens(p_org uuid) returns table (client_id text, tokens text)
language plpgsql security definer set search_path = '' as $$
begin
  perform private.zive_service();
  return query select l.client_id, d.decrypted_secret::text from private.zive_links l join vault.decrypted_secrets d on d.id = l.tokens_id where l.organization_id = p_org;
end $$;
create or replace function public.zive_tokens_save(p_org uuid, p_tokens text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.zive_service();
  perform vault.update_secret(l.tokens_id, p_tokens) from private.zive_links l where l.organization_id = p_org;
end $$;

create or replace function public.zive_seen(p_org uuid, p_tickets jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.zive_service();
  insert into private.zive_tickets as t (organization_id, ticket_id, contact_number, contact_name, remote_at)
  select distinct on ((x->>'id')::bigint) p_org, (x->>'id')::bigint, x->>'number', left(nullif(trim(x->>'name'), ''), 160), (x->>'at')::timestamptz
    from jsonb_array_elements(p_tickets) x where x->>'number' ~ '^[0-9]{8,20}$' order by (x->>'id')::bigint, (x->>'at')::timestamptz desc
  on conflict (organization_id, ticket_id) do update set remote_at = excluded.remote_at, contact_name = coalesce(excluded.contact_name, t.contact_name), tries = 0
   where excluded.remote_at > t.remote_at;
  get diagnostics n = row_count; return n;
end $$;
create or replace function public.zive_pending(p_org uuid, p_limit integer) returns table (ticket_id bigint, seen text)
language plpgsql security definer set search_path = '' as $$
begin
  perform private.zive_service();
  return query select t.ticket_id, t.remote_at::text from private.zive_tickets t where t.organization_id = p_org and (t.synced_at is null or t.synced_at < t.remote_at) and t.tries < 5
    order by t.remote_at desc limit least(p_limit, 100);
end $$;
create or replace function public.zive_failed(p_org uuid, p_ticket bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin perform private.zive_service(); update private.zive_tickets set tries = tries + 1 where organization_id = p_org and ticket_id = p_ticket; end $$;

-- Mesmo telefone com ou sem 55 e com ou sem o nono dígito: DDD + 8 últimos números
create or replace function private.phone_key(v text) returns text language sql immutable set search_path = '' as $$
  select case when length(d) between 10 and 11 then left(d, 2) || right(d, 8) when length(d) between 12 and 13 and left(d, 2) = '55' then substr(d, 3, 2) || right(d, 8) else nullif(d, '') end
    from (select regexp_replace(coalesce(v, ''), '\D', '', 'g') as d) x
$$;
create index customers_phone_key on public.customers (organization_id, private.phone_key(phone)) where phone is not null;
grant execute on function private.phone_key(text) to authenticated, service_role;

create or replace function public.zive_ingest(p_org uuid, p_ticket bigint, p_seen timestamptz, p_messages jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare t private.zive_tickets; l private.zive_links; c public.conversations; m record; n int := 0; cust uuid; seller uuid;
begin
  perform private.zive_service();
  select * into l from private.zive_links where organization_id = p_org;
  select * into t from private.zive_tickets where organization_id = p_org and ticket_id = p_ticket for update;
  if l.organization_id is null or t.ticket_id is null then return 0; end if;
  select id into cust from public.customers where organization_id = p_org and phone is not null and private.phone_key(phone) = private.phone_key(t.contact_number) order by created_at desc limit 1;
  seller := case when private.conv_can_reply(p_org, l.seller_user_id) then l.seller_user_id end;
  select * into c from public.conversations where organization_id = p_org and channel = 'whatsapp' and contact_wa_id = t.contact_number for update;
  if c.id is null then
    if jsonb_array_length(p_messages) = 0 then update private.zive_tickets set synced_at = p_seen where organization_id = p_org and ticket_id = p_ticket; return 0; end if;
    insert into public.conversations (organization_id, contact_wa_id, contact_name, customer_id, status, source, assignee_user_id, last_message_at, created_at)
    values (p_org, t.contact_number, t.contact_name, cust, 'closed', 'zivechatz', seller, 'epoch', now()) returning * into c;
  end if;
  -- conversa do próprio WhatsApp do Nutra: as mensagens já chegam por lá
  if c.source is distinct from 'zivechatz' or c.whatsapp_number_id is not null then update private.zive_tickets set synced_at = p_seen where organization_id = p_org and ticket_id = p_ticket; return 0; end if;
  for m in select x->>'key' as k, x->>'dir' as dir, x->>'kind' as kind, left(x->>'body', 4096) as body, (x->>'at')::timestamptz as at from jsonb_array_elements(p_messages) x loop
    insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, occurred_at)
    values (p_org, c.id, m.dir, m.kind, m.body, 'zive:' || p_ticket || ':' || m.k, case when m.dir = 'in' then 'received' else 'sent' end, least(m.at, now()))
    on conflict (organization_id, external_id) where external_id is not null do update set body = excluded.body where public.conversation_messages.body is distinct from excluded.body;
    if found then n := n + 1; end if;
  end loop;
  update public.conversations v set customer_id = coalesce(v.customer_id, cust), contact_name = coalesce(t.contact_name, v.contact_name), assignee_user_id = case when v.status = 'closed' then seller else v.assignee_user_id end,
    created_at = least(v.created_at, s.first_at), last_inbound_at = s.last_in, last_message_at = s.last_at, last_preview = s.preview
   from (select min(occurred_at) first_at, max(occurred_at) last_at, max(occurred_at) filter (where direction = 'in') last_in,
           left((array_agg(coalesce(nullif(trim(body), ''), '[' || kind || ']') order by occurred_at desc, id desc))[1], 200) preview
           from public.conversation_messages where conversation_id = c.id and direction <> 'internal') s where v.id = c.id and s.last_at is not null;
  update private.zive_tickets set synced_at = greatest(coalesce(synced_at, p_seen), p_seen), tries = 0 where organization_id = p_org and ticket_id = p_ticket;
  return n;
end $$;

create or replace function public.zive_progress(p_org uuid, p_cursor timestamptz, p_page integer, p_done boolean, p_error text, p_login boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.zive_service();
  update private.zive_links set sync_started_at = null, cursor_at = greatest(cursor_at, p_cursor), backfill_page = coalesce(p_page, backfill_page),
    backfill_done_at = case when p_done then coalesce(backfill_done_at, now()) when p_done is null then backfill_done_at end, last_error = left(p_error, 500), needs_login = p_login,
    last_ok_at = case when p_error is null then now() else last_ok_at end where organization_id = p_org;
  -- cliente cadastrado depois da conversa (ao lançar o pedido): liga pelo telefone
  update public.conversations c set customer_id = (select u.id from public.customers u where u.organization_id = p_org and u.phone is not null and private.phone_key(u.phone) = private.phone_key(c.contact_wa_id) order by u.created_at desc limit 1)
   where c.organization_id = p_org and c.source = 'zivechatz' and c.customer_id is null
     and exists (select 1 from public.customers u where u.organization_id = p_org and u.phone is not null and private.phone_key(u.phone) = private.phone_key(c.contact_wa_id));
end $$;

do $$
declare f text;
begin
  foreach f in array array['zive_client(uuid,text)', 'zive_begin(uuid,text,text,text,text)', 'zive_take(uuid,text)', 'zive_store(uuid,text,text,text,jsonb)', 'zive_choose(uuid,bigint,uuid,date)',
    'zive_disconnect(uuid,boolean)', 'zive_status(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon; grant execute on function public.%s to authenticated, service_role', f, f);
  end loop;
  foreach f in array array['zive_claim(uuid)', 'zive_tokens(uuid)', 'zive_tokens_save(uuid,text)', 'zive_seen(uuid,jsonb)', 'zive_pending(uuid,integer)', 'zive_failed(uuid,bigint)',
    'zive_ingest(uuid,bigint,timestamptz,jsonb)', 'zive_progress(uuid,timestamptz,integer,boolean,text,boolean)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated; grant execute on function public.%s to service_role', f, f);
  end loop;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') and exists (select 1 from pg_available_extensions where name = 'pg_net')
     and current_database() = 'postgres' and exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'nutra-zive-tick';
    perform cron.schedule('nutra-zive-tick', '* * * * *',
      $job$select net.http_get(url := 'https://renowa-theta.vercel.app/nutra/api/cron/zive-tick', timeout_milliseconds := 55000)$job$);
  end if;
end $$;
revoke execute on function private.zive_manage(uuid), private.zive_service() from public, anon, authenticated;
