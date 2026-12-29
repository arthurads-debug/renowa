-- =====================================================================
-- Avisos no WhatsApp da equipe: um número só da empresa, separado dos números de atendimento.
-- A chave fica no Vault. Cada pessoa recebe só o que foi escolhido e só o que ela pode ver no Nutra (o texto é montado com as permissões dela).
-- =====================================================================
create table private.wa_alert_conn (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  token_id uuid not null, pin_id uuid,
  waba_id text not null check (waba_id ~ '^[0-9]{5,30}$'), phone_id text not null check (phone_id ~ '^[0-9]{5,30}$'),
  display text check (length(display) <= 40), name text check (length(name) <= 120),
  phone_status text check (length(phone_status) <= 40), name_status text check (length(name_status) <= 40),
  templates jsonb not null default '{}', checked_at timestamptz, last_error text check (length(last_error) <= 300),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
revoke all on private.wa_alert_conn from public, anon, authenticated;

create table public.wa_alert_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('summary', 'collect', 'arrived', 'waiting')),
  hour smallint check (hour between 6 and 22), minutes smallint check (minutes between 15 and 720),
  active boolean not null default true, agreed_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) default auth.uid(), created_at timestamptz not null default now(),
  unique (organization_id, user_id, kind),
  check ((kind in ('summary', 'collect')) = (hour is not null)), check ((kind = 'waiting') = (minutes is not null))
);
create table public.wa_alert_log (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null, dedupe text not null, template text not null, params text[] not null default '{}', refs text[] not null default '{}',
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped')),
  external_id text, error text check (length(error) <= 300), tries smallint not null default 0,
  created_at timestamptz not null default now(), sent_at timestamptz, updated_at timestamptz not null default now(),
  unique (organization_id, user_id, kind, dedupe)
);
create index wa_alert_log_recent on public.wa_alert_log (organization_id, created_at desc);
create index wa_alert_log_queue on public.wa_alert_log (created_at) where status in ('queued', 'sending');
create unique index wa_alert_log_external on public.wa_alert_log (external_id) where external_id is not null;
alter table public.wa_alert_rules enable row level security; alter table public.wa_alert_log enable row level security;
create policy wa_alert_rules_select on public.wa_alert_rules for select to authenticated using (private.has_permission(organization_id, 'integrations.read') or user_id = auth.uid());
create policy wa_alert_log_select on public.wa_alert_log for select to authenticated using (private.has_permission(organization_id, 'integrations.manage') or user_id = auth.uid());
revoke insert, update, delete on public.wa_alert_rules, public.wa_alert_log from anon, authenticated;
grant select on public.wa_alert_rules, public.wa_alert_log to authenticated;

create or replace function private.wa_alert_manage(p_org uuid) returns void language plpgsql stable set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'integrations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then raise exception 'a organização de demonstração não envia mensagens reais' using errcode = '42501'; end if;
end $$;
revoke execute on function private.wa_alert_manage(uuid) from public, anon, authenticated;

create or replace function public.wa_alert_connect(p_org uuid, p_token text, p_pin text, p_waba text, p_phone text, p_display text, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare c private.wa_alert_conn; tid uuid; pid uuid;
begin
  perform private.wa_alert_manage(p_org);
  if length(coalesce(p_token, '')) not between 20 and 4000 then raise exception 'chave inválida' using errcode = '23514'; end if;
  select * into c from private.wa_alert_conn where organization_id = p_org for update;
  if c.token_id is not null and exists (select 1 from vault.secrets where id = c.token_id) then tid := c.token_id; perform vault.update_secret(tid, p_token);
  else tid := vault.create_secret(p_token, 'nutra_wa_alert_' || replace(gen_random_uuid()::text, '-', ''), 'WhatsApp de avisos (Nutra)'); end if;
  pid := case when c.phone_id = p_phone then c.pin_id end;
  if p_pin is not null and pid is null then pid := vault.create_secret(p_pin, 'nutra_wa_alert_pin_' || replace(gen_random_uuid()::text, '-', ''), 'PIN do WhatsApp de avisos (Nutra)'); end if;
  insert into private.wa_alert_conn as x (organization_id, token_id, pin_id, waba_id, phone_id, display, name) values (p_org, tid, pid, p_waba, p_phone, left(p_display, 40), left(p_name, 120))
  on conflict (organization_id) do update set token_id = excluded.token_id, pin_id = excluded.pin_id, waba_id = excluded.waba_id, phone_id = excluded.phone_id, display = excluded.display, name = excluded.name,
    templates = case when x.waba_id = excluded.waba_id then x.templates else '{}' end, checked_at = null, last_error = null, updated_at = now();
end $$;
create or replace function public.wa_alert_disconnect(p_org uuid) returns void language plpgsql security definer set search_path = '' as $$
declare c private.wa_alert_conn;
begin
  perform private.wa_alert_manage(p_org);
  delete from private.wa_alert_conn where organization_id = p_org returning * into c;
  delete from vault.secrets where id in (c.token_id, c.pin_id);
  update public.wa_alert_log set status = 'failed', error = 'WhatsApp de avisos desconectado', updated_at = now() where organization_id = p_org and status in ('queued', 'sending');
end $$;
-- Situação para a tela (nunca devolve a chave)
create or replace function public.wa_alert_status(p_org uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'integrations.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (select jsonb_build_object('display', display, 'name', name, 'phone_status', phone_status, 'name_status', name_status, 'templates', templates, 'checked_at', checked_at, 'last_error', last_error)
            from private.wa_alert_conn where organization_id = p_org);
end $$;

create or replace function public.wa_alert_rule_save(p_org uuid, p_user uuid, p_kind text, p_hour int, p_minutes int) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  perform private.wa_alert_manage(p_org);
  if not private.is_active_member(p_org, p_user) then raise exception 'escolha uma pessoa ativa da equipe' using errcode = '23514'; end if;
  if not exists (select 1 from public.memberships where organization_id = p_org and user_id = p_user and whatsapp is not null) then
    raise exception 'essa pessoa ainda não tem WhatsApp cadastrado no Nutra' using errcode = '23514'; end if;
  insert into public.wa_alert_rules (organization_id, user_id, kind, hour, minutes) values (p_org, p_user, p_kind, p_hour, p_minutes)
  on conflict (organization_id, user_id, kind) do update set hour = excluded.hour, minutes = excluded.minutes, active = true returning id into rid;
  return rid;
end $$;
create or replace function public.wa_alert_rule_remove(p_org uuid, p_rule uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_alert_manage(p_org);
  delete from public.wa_alert_rules where organization_id = p_org and id = p_rule;
end $$;

-- ---------- somente serviço ----------
create or replace function private.wa_alert_service() returns void language plpgsql stable set search_path = '' as $$
begin if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if; end $$;

create or replace function public.wa_alert_conns(p_org uuid default null) returns table (organization_id uuid, token text, pin text, waba_id text, phone_id text, phone_status text, templates jsonb, checked_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_alert_service();
  return query select c.organization_id, t.decrypted_secret::text, p.decrypted_secret::text, c.waba_id, c.phone_id, c.phone_status, c.templates, c.checked_at
    from private.wa_alert_conn c join public.organizations o on o.id = c.organization_id and not o.is_demo
    join vault.decrypted_secrets t on t.id = c.token_id left join vault.decrypted_secrets p on p.id = c.pin_id where p_org is null or c.organization_id = p_org;
end $$;
create or replace function public.wa_alert_checked(p_org uuid, p_phone_status text, p_name_status text, p_templates jsonb, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_alert_service();
  update private.wa_alert_conn set phone_status = coalesce(left(p_phone_status, 40), phone_status), name_status = coalesce(left(p_name_status, 40), name_status), templates = coalesce(p_templates, templates),
    last_error = left(p_error, 300), checked_at = now(), updated_at = now() where organization_id = p_org;
end $$;
-- Regras de quem está ativo e tem WhatsApp; hora local da empresa
create or replace function public.wa_alert_rules_due() returns table (organization_id uuid, user_id uuid, kind text, hour smallint, minutes smallint, role_key text, name text, since timestamptz, local_day date, local_hour int, last_refs text[])
language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_alert_service();
  return query select r.organization_id, r.user_id, r.kind, r.hour, r.minutes, m.role_key, split_part(coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)), ' ', 1), r.created_at,
      l.t::date, extract(hour from l.t)::int, (select g.refs from public.wa_alert_log g where g.organization_id = r.organization_id and g.user_id = r.user_id and g.kind = r.kind and g.status <> 'failed' order by g.created_at desc limit 1)
    from public.wa_alert_rules r join private.wa_alert_conn c on c.organization_id = r.organization_id
    join public.memberships m on m.organization_id = r.organization_id and m.user_id = r.user_id and m.status = 'active' and m.whatsapp is not null
    join public.profiles p on p.id = r.user_id cross join lateral (select now() at time zone private.org_tz(r.organization_id) as t) l
   where r.active and (r.hour is null or r.hour = extract(hour from l.t)::int)
     and (r.kind not in ('summary', 'collect') or not exists (select 1 from public.wa_alert_log g where g.organization_id = r.organization_id and g.user_id = r.user_id and g.kind = r.kind and g.dedupe = l.t::date::text));
end $$;
create or replace function public.wa_alert_enqueue(p_org uuid, p_user uuid, p_kind text, p_dedupe text, p_template text, p_params text[], p_refs text[], p_skip boolean default false) returns bigint
language plpgsql security definer set search_path = '' as $$
declare lid bigint;
begin
  perform private.wa_alert_service();
  insert into public.wa_alert_log (organization_id, user_id, kind, dedupe, template, params, refs, status)
  values (p_org, p_user, p_kind, p_dedupe, p_template, coalesce(p_params, '{}'), coalesce(p_refs, '{}'), case when p_skip then 'skipped' else 'queued' end)
  on conflict (organization_id, user_id, kind, dedupe) do nothing returning id into lid;
  return lid;
end $$;
-- Reserva para enviar: cada mensagem sai uma vez; a que ficou presa no meio não é repetida (melhor faltar do que duplicar)
create or replace function public.wa_alert_take(p_org uuid, p_limit int, p_only bigint default null) returns table (id bigint, phone text, template text, params text[], tries smallint)
language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_alert_service();
  update public.wa_alert_log l set status = 'failed', error = 'Não saiu a tempo', updated_at = now()
   where l.organization_id = p_org and ((l.status = 'queued' and l.created_at < now() - interval '3 hours') or (l.status = 'sending' and l.updated_at < now() - interval '10 minutes'));
  return query with q as (select l.id from public.wa_alert_log l where l.organization_id = p_org and l.status = 'queued' and (p_only is null or l.id = p_only) and l.updated_at <= now() - make_interval(mins => l.tries * 2) order by l.created_at limit p_limit for update skip locked)
  update public.wa_alert_log l set status = 'sending', tries = l.tries + 1, updated_at = now() from q, public.memberships m
   where l.id = q.id and m.organization_id = l.organization_id and m.user_id = l.user_id and m.status = 'active' and m.whatsapp is not null
  returning l.id, m.whatsapp, l.template, l.params, l.tries;
end $$;
create or replace function public.wa_alert_done(p_id bigint, p_external text, p_error text, p_retry boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_alert_service();
  update public.wa_alert_log set external_id = coalesce(p_external, external_id), error = left(p_error, 300), sent_at = case when p_external is not null then now() end, updated_at = now(),
    status = case when p_external is not null then 'sent' when p_retry and tries < 3 then 'queued' else 'failed' end where id = p_id;
end $$;
create or replace function public.wa_alert_receipt(p_external text, p_status text, p_error text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_alert_service();
  update public.wa_alert_log set status = p_status, error = left(p_error, 300), updated_at = now() where external_id = p_external and p_status in ('delivered', 'read', 'failed')
     and not (status = 'read' and p_status = 'delivered');
end $$;

do $$
declare f text;
begin
  foreach f in array array['wa_alert_connect(uuid,text,text,text,text,text,text)', 'wa_alert_disconnect(uuid)', 'wa_alert_status(uuid)', 'wa_alert_rule_save(uuid,uuid,text,int,int)', 'wa_alert_rule_remove(uuid,uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon; grant execute on function public.%s to authenticated, service_role', f, f);
  end loop;
  foreach f in array array['wa_alert_conns(uuid)', 'wa_alert_checked(uuid,text,text,jsonb,text)', 'wa_alert_rules_due()', 'wa_alert_enqueue(uuid,uuid,text,text,text,text[],text[],boolean)', 'wa_alert_take(uuid,int,bigint)',
    'wa_alert_done(bigint,text,text,boolean)', 'wa_alert_receipt(text,text,text)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated; grant execute on function public.%s to service_role', f, f);
  end loop;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') and exists (select 1 from pg_available_extensions where name = 'pg_net')
     and current_database() = 'postgres' and exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'nutra-avisos-tick';
    perform cron.schedule('nutra-avisos-tick', '* * * * *', $job$select net.http_get(url := 'https://renowa-theta.vercel.app/nutra/api/cron/avisos-tick', timeout_milliseconds := 55000)$job$);
  end if;
end $$;
revoke execute on function private.wa_alert_service() from public, anon, authenticated;
