-- =====================================================================
-- Funis de automação no WhatsApp (robô de atendimento antes da atendente)
-- - funnels: o desenho do funil (passos em jsonb, validado no domínio) e o gatilho
-- - funnel_media: arquivos (áudio, imagem, vídeo, documento) que o funil envia; bytes em private.funnel_media_data
-- - funnel_runs: um contato percorrendo um funil (no máximo um ativo por conversa)
-- - funnel_run_steps: histórico de cada passo executado
-- O motor roda no servidor (rota de cada minuto e logo após o webhook); estas funções guardam o estado.
-- =====================================================================

-- id do botão/linha que o cliente tocou (resposta de mensagem interativa)
alter table public.conversation_messages
  add column reply_id text check (reply_id is null or length(reply_id) <= 256);

create table public.funnels (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 120),
  trigger text not null default 'new_conversation' check (trigger in ('new_conversation', 'ad', 'keyword', 'manual')),
  keywords text[] not null default '{}' check (cardinality(keywords) <= 30),
  campaign_ids uuid[] not null default '{}' check (cardinality(campaign_ids) <= 50),
  ad_ids text[] not null default '{}' check (cardinality(ad_ids) <= 100),
  flow jsonb not null default '{"start": null, "nodes": []}' check (jsonb_typeof(flow) = 'object' and pg_column_size(flow) <= 300000),
  enabled boolean not null default false,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create index funnels_enabled on public.funnels (organization_id, trigger) where enabled;
create trigger funnels_touch before update on public.funnels for each row execute function private.touch_updated_at();
create trigger funnels_audit after insert or update on public.funnels for each row execute function private.audit_emit('funnel', '');

create table public.funnel_media (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('image', 'audio', 'video', 'document')),
  mime text not null check (mime ~ '^[a-z]+/[a-z0-9.+-]+$' and length(mime) <= 100),
  file_name text not null check (length(file_name) between 1 and 200),
  size_bytes integer not null check (size_bytes between 1 and 4194304),
  voice boolean not null default false,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  unique (organization_id, id)
);
create index funnel_media_org on public.funnel_media (organization_id, created_at desc);

create table private.funnel_media_data (
  media_id uuid primary key references public.funnel_media(id) on delete cascade,
  data bytea not null
);
-- id da mídia já enviada ao WhatsApp (vale 30 dias; guardamos até 29)
create table private.funnel_media_wa (
  media_id uuid not null references public.funnel_media(id) on delete cascade,
  phone_number_id text not null,
  wa_media_id text not null,
  expires_at timestamptz not null,
  primary key (media_id, phone_number_id)
);

create table public.funnel_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  funnel_id uuid not null,
  conversation_id uuid not null,
  node text check (node is null or length(node) <= 40),
  status text not null default 'running' check (status in ('running', 'waiting_reply', 'waiting_time', 'done', 'handed_off', 'stopped', 'failed')),
  source text not null check (source in ('new_conversation', 'ad', 'keyword', 'manual')),
  wake_at timestamptz,
  attempts integer not null default 0 check (attempts between 0 and 20),
  reply_message_id bigint,
  reply_id text,
  reply_text text,
  detail text check (detail is null or length(detail) <= 1000),
  locked_until timestamptz,
  started_by uuid references public.profiles(id),
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (organization_id, id),
  foreign key (organization_id, funnel_id) references public.funnels(organization_id, id) on delete cascade,
  foreign key (organization_id, conversation_id) references public.conversations(organization_id, id) on delete cascade
);
create unique index funnel_runs_active on public.funnel_runs (conversation_id) where status in ('running', 'waiting_reply', 'waiting_time');
create index funnel_runs_due on public.funnel_runs (wake_at) where status in ('running', 'waiting_reply', 'waiting_time');
create index funnel_runs_funnel on public.funnel_runs (organization_id, funnel_id, started_at desc);
create trigger funnel_runs_touch before update on public.funnel_runs for each row execute function private.touch_updated_at();

create table public.funnel_run_steps (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  run_id uuid not null,
  node text not null check (length(node) <= 40),
  kind text not null check (kind in ('text', 'media', 'wait', 'question', 'answer', 'handoff', 'end', 'start', 'stop')),
  status text not null check (status in ('done', 'skipped', 'failed')),
  detail text check (detail is null or length(detail) <= 1000),
  created_at timestamptz not null default now(),
  foreign key (organization_id, run_id) references public.funnel_runs(organization_id, id) on delete cascade
);
create index funnel_run_steps_run on public.funnel_run_steps (run_id, id);
create index funnel_run_steps_recent on public.funnel_run_steps (organization_id, created_at desc);

alter table public.funnels enable row level security;
alter table public.funnel_media enable row level security;
alter table public.funnel_runs enable row level security;
alter table public.funnel_run_steps enable row level security;
create policy funnels_select on public.funnels for select to authenticated using (private.has_permission(organization_id, 'automations.read'));
create policy funnel_media_select on public.funnel_media for select to authenticated using (private.has_permission(organization_id, 'automations.read'));
create policy funnel_runs_select on public.funnel_runs for select to authenticated
  using (private.has_permission(organization_id, 'automations.read') or private.has_permission(organization_id, 'conversations.read'));
create policy funnel_run_steps_select on public.funnel_run_steps for select to authenticated using (private.has_permission(organization_id, 'automations.read'));
revoke insert, update, delete on public.funnels, public.funnel_media, public.funnel_runs, public.funnel_run_steps from anon, authenticated;
revoke all on private.funnel_media_data, private.funnel_media_wa from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Edição (quem gerencia automações)
-- ---------------------------------------------------------------------
create or replace function public.funnel_save(p_org uuid, p_id uuid, p_name text, p_trigger text, p_keywords text[], p_campaigns uuid[],
  p_ads text[], p_flow jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  if not private.has_permission(p_org, 'automations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from unnest(coalesce(p_campaigns, '{}')) c where not exists (select 1 from public.campaigns where id = c and organization_id = p_org)) then
    raise exception 'campanha não encontrada' using errcode = 'P0002';
  end if;
  if p_id is null then
    insert into public.funnels (organization_id, name, trigger, keywords, campaign_ids, ad_ids, flow)
    values (p_org, trim(p_name), p_trigger, coalesce(p_keywords, '{}'), coalesce(p_campaigns, '{}'), coalesce(p_ads, '{}'), p_flow)
    returning id into rid;
  else
    update public.funnels set name = trim(p_name), trigger = p_trigger, keywords = coalesce(p_keywords, '{}'),
           campaign_ids = coalesce(p_campaigns, '{}'), ad_ids = coalesce(p_ads, '{}'), flow = p_flow
     where id = p_id and organization_id = p_org returning id into rid;
    if rid is null then raise exception 'funil não encontrado' using errcode = 'P0002'; end if;
  end if;
  return rid;
end $$;

create or replace function public.funnel_set_enabled(p_org uuid, p_id uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'automations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.funnels set enabled = p_enabled where id = p_id and organization_id = p_org;
  if not found then raise exception 'funil não encontrado' using errcode = 'P0002'; end if;
  if not p_enabled then  -- desligar encerra quem estava no meio do funil
    update public.funnel_runs set status = 'stopped', detail = 'Funil desligado', finished_at = now(), locked_until = null
     where organization_id = p_org and funnel_id = p_id and status in ('running', 'waiting_reply', 'waiting_time');
  end if;
end $$;

create or replace function public.funnel_delete(p_org uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'automations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  delete from public.funnels where id = p_id and organization_id = p_org;
  if not found then raise exception 'funil não encontrado' using errcode = 'P0002'; end if;
end $$;

create or replace function public.funnel_media_add(p_org uuid, p_kind text, p_mime text, p_name text, p_voice boolean, p_data bytea) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  if not private.has_permission(p_org, 'automations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if (select count(*) from public.funnel_media where organization_id = p_org) >= 200 then
    raise exception 'limite de 200 arquivos: apague os que não usa mais' using errcode = '23514';
  end if;
  insert into public.funnel_media (organization_id, kind, mime, file_name, size_bytes, voice)
  values (p_org, p_kind, p_mime, left(trim(p_name), 200), octet_length(p_data), coalesce(p_voice, false) and p_kind = 'audio')
  returning id into rid;
  insert into private.funnel_media_data (media_id, data) values (rid, p_data);
  return rid;
end $$;

create or replace function public.funnel_media_delete(p_org uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'automations.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.funnels f,
                   jsonb_array_elements(case when jsonb_typeof(f.flow->'nodes') = 'array' then f.flow->'nodes' else '[]'::jsonb end) n
              where f.organization_id = p_org and n->>'mediaId' = p_id::text) then
    raise exception 'arquivo em uso num funil: tire do funil antes de apagar' using errcode = '23514';
  end if;
  delete from public.funnel_media where id = p_id and organization_id = p_org;
  if not found then raise exception 'arquivo não encontrado' using errcode = 'P0002'; end if;
end $$;

-- ---------------------------------------------------------------------
-- Entrada no funil
-- ---------------------------------------------------------------------
create or replace function private.funnel_begin(p_org uuid, p_funnel uuid, p_conv uuid, p_source text, p_by uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid; f public.funnels;
begin
  select * into f from public.funnels where id = p_funnel and organization_id = p_org;
  if f.id is null then raise exception 'funil não encontrado' using errcode = 'P0002'; end if;
  if f.flow->>'start' is null then raise exception 'o funil ainda não tem passos' using errcode = '23514'; end if;
  update public.funnel_runs set status = 'stopped', detail = 'Entrou em outro funil', finished_at = now(), locked_until = null
   where conversation_id = p_conv and status in ('running', 'waiting_reply', 'waiting_time');
  insert into public.funnel_runs (organization_id, funnel_id, conversation_id, node, status, source, wake_at, started_by)
  values (p_org, p_funnel, p_conv, f.flow->>'start', 'running', p_source, now(), p_by)
  returning id into rid;
  insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail)
  values (p_org, rid, f.flow->>'start', 'start', 'done',
          case p_source when 'manual' then 'Colocado no funil pela equipe' when 'ad' then 'Veio do anúncio'
                        when 'keyword' then 'Escreveu a palavra-chave' else 'Primeira mensagem' end);
  return rid;
end $$;

-- A atendente coloca o contato no funil a partir da conversa
create or replace function public.funnel_start_manual(p_org uuid, p_funnel uuid, p_conv uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c public.conversations;
begin
  if not private.has_permission(p_org, 'conversations.reply') then raise exception 'sem permissão' using errcode = '42501'; end if;
  c := private.conv_for_action(p_org, p_conv);
  if not exists (select 1 from public.funnels where id = p_funnel and organization_id = p_org and enabled) then
    raise exception 'funil desligado ou inexistente' using errcode = 'P0002';
  end if;
  return private.funnel_begin(p_org, p_funnel, c.id, 'manual', auth.uid());
end $$;

-- Encerra o funil da conversa (atendente assumiu ou clicou em "Parar funil")
create or replace function public.funnel_stop_conversation(p_org uuid, p_conv uuid, p_reason text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    if not private.has_permission(p_org, 'conversations.reply') then raise exception 'sem permissão' using errcode = '42501'; end if;
    perform private.conv_for_action(p_org, p_conv);
  end if;
  update public.funnel_runs set status = 'stopped', detail = left(coalesce(nullif(trim(p_reason), ''), 'Parado pela equipe'), 1000),
         finished_at = now(), locked_until = null
   where organization_id = p_org and conversation_id = p_conv and status in ('running', 'waiting_reply', 'waiting_time')
  returning id into rid;
  if rid is not null then
    insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail)
    select p_org, rid, coalesce(node, '-'), 'stop', 'done', detail from public.funnel_runs where id = rid;
  end if;
  return rid is not null;
end $$;

-- Mensagem recebida: responde a pergunta do funil em andamento ou escolhe o funil que deve começar (somente serviço)
create or replace function public.funnel_on_inbound(p_org uuid, p_conv uuid, p_message bigint, p_new boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare
  r public.funnel_runs; c public.conversations; m public.conversation_messages; f uuid; src text; txt text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into c from public.conversations where id = p_conv and organization_id = p_org;
  if c.id is null then return 'sem conversa'; end if;
  select * into m from public.conversation_messages where id = p_message and organization_id = p_org and direction = 'in';
  if m.id is null then return 'sem mensagem'; end if;

  select * into r from public.funnel_runs where conversation_id = p_conv and status in ('running', 'waiting_reply', 'waiting_time') for update;
  if r.id is not null then
    if r.status = 'waiting_reply' then
      update public.funnel_runs set reply_message_id = m.id, reply_id = m.reply_id, reply_text = left(m.body, 1000), wake_at = now()
       where id = r.id;
      return 'resposta';
    end if;
    return 'em andamento';
  end if;

  if exists (select 1 from public.organizations where id = p_org and is_demo) then return 'demonstração'; end if;
  txt := lower(coalesce(m.body, ''));
  -- 1) conversa nova vinda de anúncio: funil do criativo ou da campanha
  if p_new and (c.ad_source_id is not null or c.campaign_id is not null) then
    select id into f from public.funnels
     where organization_id = p_org and enabled and trigger = 'ad'
       and ((c.ad_source_id is not null and c.ad_source_id = any(ad_ids)) or (c.campaign_id is not null and c.campaign_id = any(campaign_ids))
            or (cardinality(ad_ids) = 0 and cardinality(campaign_ids) = 0))
     order by (c.ad_source_id = any(ad_ids)) desc nulls last, (cardinality(ad_ids) + cardinality(campaign_ids)) = 0, created_at
     limit 1;
    src := 'ad';
  end if;
  -- 2) palavra-chave (qualquer mensagem, se não há funil em andamento)
  if f is null and length(txt) > 0 then
    select id into f from public.funnels
     where organization_id = p_org and enabled and trigger = 'keyword'
       and exists (select 1 from unnest(keywords) k where length(trim(k)) > 0 and position(lower(trim(k)) in txt) > 0)
     order by created_at limit 1;
    src := 'keyword';
  end if;
  -- 3) primeira mensagem de um contato novo
  if f is null and p_new then
    select id into f from public.funnels where organization_id = p_org and enabled and trigger = 'new_conversation' order by created_at limit 1;
    src := 'new_conversation';
  end if;
  if f is null then return 'nenhum funil'; end if;
  if not exists (select 1 from public.funnels where id = f and flow->>'start' is not null) then return 'funil vazio'; end if;
  perform private.funnel_begin(p_org, f, p_conv, src, null);
  return 'iniciado';
end $$;

-- ---------------------------------------------------------------------
-- Motor (somente serviço)
-- ---------------------------------------------------------------------
-- Pega os funis que têm algo a fazer agora (trava por 2 min para não rodar em dobro)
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
         (select ic.config->>'phone_number_id' from public.integration_connections ic
           where ic.organization_id = l.organization_id and ic.provider = 'whatsapp_cloud' and ic.status in ('connected', 'error'))
    from locked l join public.funnels f on f.id = l.funnel_id join public.conversations c on c.id = l.conversation_id;
end $$;

-- Grava o novo estado do contato no funil e libera a trava
create or replace function public.funnel_run_update(p_run uuid, p_node text, p_status text, p_wake timestamptz, p_attempts integer,
  p_clear_reply boolean, p_detail text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.funnel_runs set node = p_node, status = p_status, wake_at = p_wake, attempts = least(coalesce(p_attempts, 0), 20),
         reply_message_id = case when p_clear_reply then null else reply_message_id end,
         reply_id = case when p_clear_reply then null else reply_id end,
         reply_text = case when p_clear_reply then null else reply_text end,
         detail = left(p_detail, 1000), locked_until = null,
         finished_at = case when p_status in ('done', 'handed_off', 'stopped', 'failed') then now() else null end
   where id = p_run and status in ('running', 'waiting_reply', 'waiting_time');
end $$;

create or replace function public.funnel_step_log(p_run uuid, p_node text, p_kind text, p_status text, p_detail text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail)
  select organization_id, id, left(coalesce(p_node, '-'), 40), p_kind, p_status, left(p_detail, 1000) from public.funnel_runs where id = p_run;
end $$;

-- Ainda está no funil? (a atendente pode ter assumido no meio de uma espera)
create or replace function public.funnel_run_active(p_run uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.funnel_runs where id = p_run and status in ('running', 'waiting_reply', 'waiting_time'))
     and coalesce(auth.role(), '') = 'service_role';
$$;

-- Registra no atendimento a mensagem que o robô vai mandar (texto, mídia ou pergunta com botões)
create or replace function public.funnel_send_begin(p_org uuid, p_conv uuid, p_kind text, p_body text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare mid bigint;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, status)
  values (p_org, p_conv, 'out', case when p_kind in ('text', 'image', 'audio', 'video', 'document', 'interactive') then p_kind else 'text' end,
          left(coalesce(nullif(trim(p_body), ''), '[' || p_kind || ']'), 4096), 'queued')
  returning id into mid;
  update public.conversations set last_message_at = now(), last_preview = left(coalesce(nullif(trim(p_body), ''), '[' || p_kind || ']'), 200)
   where id = p_conv and organization_id = p_org;
  return mid;
end $$;

-- Passa para a atendente: garante alguém responsável, avisa e marca na conversa
create or replace function public.funnel_handoff(p_run uuid, p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.funnel_runs; c public.conversations; who uuid; fname text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into r from public.funnel_runs where id = p_run;
  if r.id is null then return null; end if;
  select * into c from public.conversations where id = r.conversation_id for update;
  select name into fname from public.funnels where id = r.funnel_id;
  who := c.assignee_user_id;
  if who is null then who := private.conv_pick_agent(r.organization_id); end if;
  update public.conversations set assignee_user_id = who, status = case when status = 'closed' then 'open' else status end, closed_at = null,
         unread_count = greatest(unread_count, 1)
   where id = c.id;
  insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body)
  values (r.organization_id, c.id, 'internal', 'system',
          left('Funil "' || coalesce(fname, '') || '" concluído: passou para a atendente.' || coalesce(' ' || nullif(trim(p_note), ''), ''), 4096));
  if who is not null then
    perform private.notify(r.organization_id, who, 'conversation.assigned', 'Lead pronto para atendimento',
      coalesce(c.contact_name, '+' || c.contact_wa_id) || coalesce(' · ' || nullif(trim(p_note), ''), ''), '/atendimentos/' || c.id);
  end if;
  return who;
end $$;

-- Mídia para envio: bytes e id já enviado ao WhatsApp (se ainda vale)
create or replace function public.funnel_media_for_send(p_media uuid, p_phone text) returns table (
  kind text, mime text, file_name text, voice boolean, wa_media_id text, data bytea)
language plpgsql stable security definer set search_path = '' as $$
declare cached text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  select w.wa_media_id into cached from private.funnel_media_wa w where w.media_id = p_media and w.phone_number_id = p_phone and w.expires_at > now();
  return query select m.kind, m.mime, m.file_name, m.voice, cached, case when cached is null then d.data else null end
    from public.funnel_media m join private.funnel_media_data d on d.media_id = m.id where m.id = p_media;
end $$;

create or replace function public.funnel_media_cache(p_media uuid, p_phone text, p_wa_media text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  insert into private.funnel_media_wa (media_id, phone_number_id, wa_media_id, expires_at)
  values (p_media, p_phone, left(p_wa_media, 200), now() + interval '29 days')
  on conflict (media_id, phone_number_id) do update set wa_media_id = excluded.wa_media_id, expires_at = excluded.expires_at;
end $$;

-- id do botão tocado pelo cliente (gravado junto com a mensagem recebida)
create or replace function public.conversation_message_reply(p_org uuid, p_external_id text, p_reply_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.conversation_messages set reply_id = left(p_reply_id, 256)
   where organization_id = p_org and external_id = p_external_id and direction = 'in';
end $$;

revoke execute on function public.funnel_save(uuid, uuid, text, text, text[], uuid[], text[], jsonb) from public, anon;
revoke execute on function public.funnel_set_enabled(uuid, uuid, boolean) from public, anon;
revoke execute on function public.funnel_delete(uuid, uuid) from public, anon;
revoke execute on function public.funnel_media_add(uuid, text, text, text, boolean, bytea) from public, anon;
revoke execute on function public.funnel_media_delete(uuid, uuid) from public, anon;
revoke execute on function public.funnel_start_manual(uuid, uuid, uuid) from public, anon;
revoke execute on function public.funnel_stop_conversation(uuid, uuid, text) from public, anon;
grant execute on function public.funnel_save(uuid, uuid, text, text, text[], uuid[], text[], jsonb) to authenticated, service_role;
grant execute on function public.funnel_set_enabled(uuid, uuid, boolean) to authenticated, service_role;
grant execute on function public.funnel_delete(uuid, uuid) to authenticated, service_role;
grant execute on function public.funnel_media_add(uuid, text, text, text, boolean, bytea) to authenticated, service_role;
grant execute on function public.funnel_media_delete(uuid, uuid) to authenticated, service_role;
grant execute on function public.funnel_start_manual(uuid, uuid, uuid) to authenticated, service_role;
grant execute on function public.funnel_stop_conversation(uuid, uuid, text) to authenticated, service_role;

revoke execute on function public.funnel_on_inbound(uuid, uuid, bigint, boolean) from public, anon, authenticated;
revoke execute on function public.funnel_claim(integer) from public, anon, authenticated;
revoke execute on function public.funnel_run_update(uuid, text, text, timestamptz, integer, boolean, text) from public, anon, authenticated;
revoke execute on function public.funnel_step_log(uuid, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.funnel_run_active(uuid) from public, anon, authenticated;
revoke execute on function public.funnel_send_begin(uuid, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.funnel_handoff(uuid, text) from public, anon, authenticated;
revoke execute on function public.funnel_media_for_send(uuid, text) from public, anon, authenticated;
revoke execute on function public.funnel_media_cache(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.conversation_message_reply(uuid, text, text) from public, anon, authenticated;
revoke execute on function private.funnel_begin(uuid, uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.funnel_on_inbound(uuid, uuid, bigint, boolean) to service_role;
grant execute on function public.funnel_claim(integer) to service_role;
grant execute on function public.funnel_run_update(uuid, text, text, timestamptz, integer, boolean, text) to service_role;
grant execute on function public.funnel_step_log(uuid, text, text, text, text) to service_role;
grant execute on function public.funnel_run_active(uuid) to service_role;
grant execute on function public.funnel_send_begin(uuid, uuid, text, text) to service_role;
grant execute on function public.funnel_handoff(uuid, text) to service_role;
grant execute on function public.funnel_media_for_send(uuid, text) to service_role;
grant execute on function public.funnel_media_cache(uuid, text, text) to service_role;
grant execute on function public.conversation_message_reply(uuid, text, text) to service_role;
