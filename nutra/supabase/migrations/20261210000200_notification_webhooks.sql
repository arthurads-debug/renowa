-- =====================================================================
-- Nutra · Notificações por webhook (Pushcut ou qualquer aplicativo que receba um POST)
-- Cada pessoa cadastra os próprios endereços. O endereço completo é segredo (a URL do Pushcut contém
-- o segredo da conta): o navegador só recebe a versão mascarada; o envio é feito pelo servidor.
-- =====================================================================

create table public.notification_webhooks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('pushcut', 'generic')),
  label text check (label is null or length(label) <= 60),
  url text not null check (url ~ '^https://[^/?#@ ]+' and length(url) <= 1000),
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  last_error text check (last_error is null or length(last_error) <= 300),
  last_error_at timestamptz,
  failures integer not null default 0,
  unique (user_id, url)
);
create index notification_webhooks_user on public.notification_webhooks (user_id);
alter table public.notification_webhooks enable row level security;
-- sem política de leitura: a URL só sai do banco pelas funções abaixo
revoke all on public.notification_webhooks from anon, authenticated;

create or replace function private.mask_url(u text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(regexp_replace(u, '[A-Za-z0-9_-]{12,}', '••••', 'g'), '=([^&]+)', '=••••', 'g');
$$;

create or replace function public.webhook_add(p_kind text, p_url text, p_label text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  if auth.uid() is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  if (select count(*) from public.notification_webhooks where user_id = auth.uid()) >= 5 then
    raise exception 'limite de 5 webhooks por pessoa' using errcode = '23514';
  end if;
  insert into public.notification_webhooks (user_id, kind, url, label) values (auth.uid(), p_kind, p_url, nullif(trim(p_label), ''))
  on conflict (user_id, url) do update set label = excluded.label, kind = excluded.kind
  returning id into rid;
  return rid;
end $$;

create or replace function public.webhook_remove(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.notification_webhooks where id = p_id and user_id = auth.uid();
  if not found then raise exception 'webhook não encontrado' using errcode = 'P0002'; end if;
end $$;

create or replace function public.my_webhooks()
returns table (id uuid, kind text, label text, url_masked text, created_at timestamptz, last_ok_at timestamptz, last_error text, last_error_at timestamptz, failures integer)
language sql stable security definer set search_path = '' as $$
  select w.id, w.kind, w.label, private.mask_url(w.url), w.created_at, w.last_ok_at, w.last_error, w.last_error_at, w.failures
    from public.notification_webhooks w where w.user_id = auth.uid() order by w.created_at;
$$;

-- Endereço completo para o servidor testar o webhook da própria pessoa (nunca é devolvido ao navegador)
create or replace function public.webhook_own_url(p_id uuid) returns table (kind text, url text)
language sql stable security definer set search_path = '' as $$
  select w.kind, w.url from public.notification_webhooks w where w.id = p_id and w.user_id = auth.uid();
$$;

-- Serviço: webhooks de quem recebeu a notificação
create or replace function public.webhook_targets(p_notification uuid)
returns table (webhook_id uuid, webhook_kind text, url text, title text, body text, link text, kind text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query select w.id, w.kind, w.url, n.title, n.body, n.link, n.kind, n.created_at
    from public.notifications n join public.notification_webhooks w on w.user_id = n.user_id
   where n.id = p_notification and n.read_at is null;
end $$;

-- Resultado de um envio (serviço ou a própria pessoa, no teste)
create or replace function public.webhook_result(p_id uuid, p_ok boolean, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (coalesce(auth.role(), '') = 'service_role'
          or exists (select 1 from public.notification_webhooks where id = p_id and user_id = auth.uid())) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if p_ok then
    update public.notification_webhooks set last_ok_at = now(), failures = 0, last_error = null, last_error_at = null where id = p_id;
  else
    update public.notification_webhooks set failures = failures + 1, last_error = left(p_error, 300), last_error_at = now() where id = p_id;
  end if;
end $$;

-- Resultado do último teste: aparelhos e webhooks que confirmaram ou falharam desde um instante
create or replace function public.notification_delivery_since(p_since timestamptz)
returns table (channel text, name text, ok boolean, error text)
language sql stable security definer set search_path = '' as $$
  select 'push', coalesce(s.device, 'aparelho'), true, null::text from public.push_subscriptions s
   where s.user_id = auth.uid() and s.last_ok_at >= p_since
  union all
  select 'webhook', coalesce(w.label, private.mask_url(w.url)), w.last_ok_at >= p_since and (w.last_error_at is null or w.last_error_at < w.last_ok_at), w.last_error
    from public.notification_webhooks w
   where w.user_id = auth.uid() and (w.last_ok_at >= p_since or w.last_error_at >= p_since);
$$;

revoke execute on function private.mask_url(text) from public, anon, authenticated;
revoke execute on function public.webhook_add(text, text, text), public.webhook_remove(uuid), public.my_webhooks(), public.webhook_own_url(uuid),
  public.webhook_result(uuid, boolean, text), public.notification_delivery_since(timestamptz) from public, anon;
revoke execute on function public.webhook_targets(uuid) from public, anon, authenticated;
grant execute on function public.webhook_targets(uuid), public.webhook_result(uuid, boolean, text) to service_role;
grant execute on function public.webhook_add(text, text, text), public.webhook_remove(uuid), public.my_webhooks(), public.webhook_own_url(uuid),
  public.webhook_result(uuid, boolean, text), public.notification_delivery_since(timestamptz) to authenticated;
