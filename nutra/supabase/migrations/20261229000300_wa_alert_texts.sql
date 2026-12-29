-- =====================================================================
-- Textos editáveis dos avisos no WhatsApp e avisos criados pela empresa.
-- Cada mudança é uma versão nova (um modelo novo na Meta); a versão aprovada continua saindo até a nova ser aprovada.
-- O texto guarda os campos pelo nome ({vendido}); a numeração {{1}} da Meta é feita no envio.
-- =====================================================================
create table public.wa_alert_texts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('summary', 'collect', 'arrived', 'waiting') or kind ~ '^c_[0-9a-f]{8}$'),
  title text check (length(title) between 3 and 60), body text not null check (length(body) between 20 and 1024),
  version int not null check (version > 0), template text not null check (template ~ '^nutra_[a-z0-9_]{3,80}$'),
  created_by uuid references public.profiles(id) default auth.uid(), created_at timestamptz not null default now(), archived_at timestamptz,
  unique (organization_id, kind, version), check ((kind like 'c\_%') = (title is not null))
);
alter table public.wa_alert_texts enable row level security;
create policy wa_alert_texts_select on public.wa_alert_texts for select to authenticated using (private.has_permission(organization_id, 'integrations.read'));
revoke insert, update, delete on public.wa_alert_texts from anon, authenticated;
grant select on public.wa_alert_texts to authenticated, service_role;

alter table public.wa_alert_rules drop constraint wa_alert_rules_kind_check, drop constraint wa_alert_rules_check;
alter table public.wa_alert_rules add constraint wa_alert_rules_kind_check check (kind in ('summary', 'collect', 'arrived', 'waiting') or kind ~ '^c_[0-9a-f]{8}$'),
  add constraint wa_alert_rules_check check ((kind not in ('arrived', 'waiting')) = (hour is not null));

-- p_kind nulo: aviso novo. Devolve a identificação do aviso.
create or replace function public.wa_alert_text_save(p_org uuid, p_kind text, p_title text, p_body text) returns text
language plpgsql security definer set search_path = '' as $$
declare k text := p_kind; v int; base text;
begin
  perform private.wa_alert_manage(p_org);
  perform pg_advisory_xact_lock(hashtextextended('wa_alert_texts:' || p_org::text, 0));
  if k is null then
    if (select count(distinct t.kind) from public.wa_alert_texts t where t.organization_id = p_org and t.archived_at is null and t.kind like 'c\_%') >= 30 then raise exception 'limite de 30 avisos criados' using errcode = '23514'; end if;
    k := 'c_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  elsif k like 'c\_%' and not exists (select 1 from public.wa_alert_texts t where t.organization_id = p_org and t.kind = k and t.archived_at is null) then
    raise exception 'aviso não encontrado' using errcode = '23514';
  end if;
  base := case k when 'summary' then 'nutra_resumo_dia' when 'collect' then 'nutra_cobrancas_dia' when 'arrived' then 'nutra_pedido_chegou' when 'waiting' then 'nutra_sem_atendimento' else 'nutra_aviso_' || substr(k, 3) end;
  -- as versões descartadas continuam contando: o nome do modelo nunca se repete na Meta
  select coalesce(max(t.version), case when k like 'c\_%' then 0 else 1 end) + 1 into v from public.wa_alert_texts t where t.organization_id = p_org and t.kind = k;
  insert into public.wa_alert_texts (organization_id, kind, title, body, version, template) values (p_org, k, case when k like 'c\_%' then p_title end, p_body, v, base || '_v' || v);
  return k;
end $$;
create or replace function public.wa_alert_text_discard(p_org uuid, p_kind text, p_version int) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_alert_manage(p_org);
  update public.wa_alert_texts set archived_at = now() where organization_id = p_org and kind = p_kind and version = p_version and archived_at is null;
end $$;
create or replace function public.wa_alert_notice_remove(p_org uuid, p_kind text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_alert_manage(p_org);
  if p_kind not like 'c\_%' then raise exception 'só dá para excluir avisos criados por você' using errcode = '23514'; end if;
  delete from public.wa_alert_rules where organization_id = p_org and kind = p_kind;
  update public.wa_alert_log set status = 'failed', error = 'Aviso excluído', updated_at = now() where organization_id = p_org and kind = p_kind and status = 'queued';
  update public.wa_alert_texts set archived_at = now() where organization_id = p_org and kind = p_kind and archived_at is null;
end $$;

create or replace function public.wa_alert_rule_save(p_org uuid, p_user uuid, p_kind text, p_hour int, p_minutes int) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  perform private.wa_alert_manage(p_org);
  if not private.is_active_member(p_org, p_user) then raise exception 'escolha uma pessoa ativa da equipe' using errcode = '23514'; end if;
  if not exists (select 1 from public.memberships where organization_id = p_org and user_id = p_user and whatsapp is not null) then
    raise exception 'essa pessoa ainda não tem WhatsApp cadastrado no Nutra' using errcode = '23514'; end if;
  if p_kind like 'c\_%' and not exists (select 1 from public.wa_alert_texts where organization_id = p_org and kind = p_kind and archived_at is null) then raise exception 'aviso não encontrado' using errcode = '23514'; end if;
  insert into public.wa_alert_rules (organization_id, user_id, kind, hour, minutes) values (p_org, p_user, p_kind, p_hour, p_minutes)
  on conflict (organization_id, user_id, kind) do update set hour = excluded.hour, minutes = excluded.minutes, active = true returning id into rid;
  return rid;
end $$;
-- igual à anterior, com os avisos criados também uma vez por dia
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
     and (r.hour is null or not exists (select 1 from public.wa_alert_log g where g.organization_id = r.organization_id and g.user_id = r.user_id and g.kind = r.kind and g.dedupe = l.t::date::text));
end $$;
do $$
declare f text;
begin
  foreach f in array array['wa_alert_text_save(uuid,text,text,text)', 'wa_alert_text_discard(uuid,text,int)', 'wa_alert_notice_remove(uuid,text)'] loop
    execute format('revoke execute on function public.%s from public, anon; grant execute on function public.%s to authenticated, service_role', f, f);
  end loop;
end $$;
