-- =====================================================================
-- Nutra · Fase 6 · Marketing (parte interna, sem OAuth Meta/Google)
-- Campanhas com código de rastreio, investimento lançado pela equipe, atribuição de
-- conversas e pedidos (código na mensagem, anúncio Click-to-WhatsApp, ou manual) e
-- relatório de tráfego (CPA, ROAS sobre o recebido) calculado no banco.
-- Quando Meta Ads / Google Ads forem conectados, o investimento passa a chegar com
-- source = 'meta_api' / 'google_api' na mesma tabela.
-- =====================================================================

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  name text not null check (length(trim(name)) between 2 and 120),
  platform text not null check (platform in ('meta', 'google', 'tiktok', 'instagram', 'referral', 'other')),
  code text not null check (code ~ '^[A-Z0-9]{4,8}$'),
  ad_ids text[] not null default '{}' check (cardinality(ad_ids) <= 200),
  utm_source text check (utm_source is null or length(utm_source) <= 80),
  utm_medium text check (utm_medium is null or length(utm_medium) <= 80),
  utm_campaign text check (utm_campaign is null or length(utm_campaign) <= 120),
  status text not null default 'active' check (status in ('active', 'paused', 'archived')),
  notes text check (notes is null or length(notes) <= 2000),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, code)
);
create index campaigns_ad_ids on public.campaigns using gin (ad_ids);
create trigger campaigns_touch before update on public.campaigns for each row execute function private.touch_updated_at();
create trigger campaigns_audit after insert or update or delete on public.campaigns for each row execute function private.audit_emit('campaign');

create table public.ad_spend (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  campaign_id uuid not null,
  day date not null,
  spend_cents bigint not null check (spend_cents >= 0),
  impressions integer check (impressions is null or impressions >= 0),
  clicks integer check (clicks is null or clicks >= 0),
  source text not null default 'manual' check (source in ('manual', 'meta_api', 'google_api')),
  note text check (note is null or length(note) <= 300),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, day, source),
  foreign key (organization_id, campaign_id) references public.campaigns(organization_id, id) on delete cascade
);
create index ad_spend_org_day on public.ad_spend (organization_id, day);
create trigger ad_spend_touch before update on public.ad_spend for each row execute function private.touch_updated_at();
create trigger ad_spend_audit after insert or update or delete on public.ad_spend for each row execute function private.audit_emit('ad_spend');

-- Atribuição (primeiro toque): conversa e pedido
alter table public.conversations
  add column campaign_id uuid,
  add column attribution text check (attribution is null or attribution in ('code', 'ad_referral', 'manual')),
  add column attributed_at timestamptz,
  add column ad_source_id text check (ad_source_id is null or length(ad_source_id) <= 80),
  add column ad_source_type text check (ad_source_type is null or length(ad_source_type) <= 20),
  add column ad_headline text check (ad_headline is null or length(ad_headline) <= 300),
  add column ad_ctwa_clid text check (ad_ctwa_clid is null or length(ad_ctwa_clid) <= 300),
  add constraint conversations_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns(organization_id, id) on delete set null (campaign_id);
create index conversations_campaign on public.conversations (organization_id, campaign_id) where campaign_id is not null;

alter table public.orders
  add column campaign_id uuid,
  add column attribution text check (attribution is null or attribution in ('conversation', 'manual')),
  add constraint orders_campaign_fk foreign key (organization_id, campaign_id)
    references public.campaigns(organization_id, id) on delete set null (campaign_id);
create index orders_campaign on public.orders (organization_id, campaign_id) where campaign_id is not null;

alter table public.campaigns enable row level security;
alter table public.ad_spend enable row level security;
-- Campanhas ativas são visíveis a quem atende (para escolher a origem); investimento só ao marketing
create policy campaign_select on public.campaigns for select to authenticated using (
  private.has_permission(organization_id, 'marketing.read') or private.has_permission(organization_id, 'tracking.read')
  or private.has_permission(organization_id, 'conversations.reply') or private.has_permission(organization_id, 'orders.manage'));
create policy ad_spend_select on public.ad_spend for select to authenticated using (private.has_permission(organization_id, 'marketing.read'));
revoke insert, update, delete on public.campaigns, public.ad_spend from anon, authenticated;

-- ---------------------------------------------------------------------
-- Campanhas e investimento (marketing.manage)
-- ---------------------------------------------------------------------
create or replace function private.clean_ids(ids text[]) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct x order by x), '{}') from (select trim(u) as x from unnest(coalesce(ids, '{}')) u) s
   where x ~ '^[A-Za-z0-9_.:-]{3,80}$';
$$;

-- Conversas que já chegaram de um anúncio ainda sem campanha passam a contar quando o anúncio é ligado a uma campanha
create or replace function private.attribute_ad_backlog(p_org uuid, p_campaign uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare k integer;
begin
  with c as (
    update public.conversations v set campaign_id = p_campaign, attribution = 'ad_referral', attributed_at = now()
      from public.campaigns cp
     where cp.id = p_campaign and cp.organization_id = p_org and cp.status <> 'archived'
       and v.organization_id = p_org and v.campaign_id is null and v.ad_source_id = any(cp.ad_ids)
    returning v.id)
  update public.orders o set campaign_id = p_campaign, attribution = 'conversation'
    from c where o.organization_id = p_org and o.conversation_id = c.id and o.campaign_id is null;
  get diagnostics k = row_count;
  return k;
end $$;

create or replace function public.create_campaign(p_org uuid, p_name text, p_platform text, p_ad_ids text[] default '{}',
  p_utm_source text default null, p_utm_medium text default null, p_utm_campaign text default null, p_notes text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare cid uuid; cd text; tries int := 0;
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  loop
    cd := upper(substr(translate(encode(extensions.gen_random_bytes(8), 'base64'), '+/=0O1I', ''), 1, 5));
    exit when length(cd) = 5 and not exists (select 1 from public.campaigns where organization_id = p_org and code = cd);
    tries := tries + 1;
    if tries > 50 then raise exception 'não foi possível gerar o código' using errcode = '23514'; end if;
  end loop;
  insert into public.campaigns (organization_id, name, platform, code, ad_ids, utm_source, utm_medium, utm_campaign, notes)
  values (p_org, trim(p_name), p_platform, cd, private.clean_ids(p_ad_ids), nullif(trim(p_utm_source), ''), nullif(trim(p_utm_medium), ''),
          nullif(trim(p_utm_campaign), ''), nullif(trim(p_notes), '')) returning id into cid;
  perform private.attribute_ad_backlog(p_org, cid);
  return cid;
end $$;

create or replace function public.update_campaign(p_org uuid, p_id uuid, p_name text, p_platform text, p_ad_ids text[], p_utm_source text,
  p_utm_medium text, p_utm_campaign text, p_status text, p_notes text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.campaigns set name = trim(p_name), platform = p_platform, ad_ids = private.clean_ids(p_ad_ids),
         utm_source = nullif(trim(p_utm_source), ''), utm_medium = nullif(trim(p_utm_medium), ''), utm_campaign = nullif(trim(p_utm_campaign), ''),
         status = p_status, notes = nullif(trim(p_notes), '')
   where id = p_id and organization_id = p_org;
  if not found then raise exception 'campanha não encontrada' using errcode = 'P0002'; end if;
  perform private.attribute_ad_backlog(p_org, p_id);
end $$;

-- Investimento do dia (lançamento manual; o mesmo dia é substituído)
create or replace function public.record_ad_spend(p_org uuid, p_campaign uuid, p_day date, p_spend_cents bigint,
  p_impressions integer default null, p_clicks integer default null, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if not exists (select 1 from public.campaigns where id = p_campaign and organization_id = p_org) then
    raise exception 'campanha não encontrada' using errcode = 'P0002';
  end if;
  if p_day > (now() at time zone private.org_tz(p_org))::date then raise exception 'o dia não pode estar no futuro' using errcode = '23514'; end if;
  if p_day < (now() at time zone private.org_tz(p_org))::date - 730 then raise exception 'dia muito antigo' using errcode = '23514'; end if;
  if p_spend_cents is null or p_spend_cents < 0 then raise exception 'valor inválido' using errcode = '23514'; end if;
  insert into public.ad_spend (organization_id, campaign_id, day, spend_cents, impressions, clicks, note)
  values (p_org, p_campaign, p_day, p_spend_cents, p_impressions, p_clicks, nullif(trim(p_note), ''))
  on conflict (campaign_id, day, source) do update set spend_cents = excluded.spend_cents, impressions = excluded.impressions,
     clicks = excluded.clicks, note = excluded.note;
end $$;

-- ---------------------------------------------------------------------
-- Atribuição automática da mensagem recebida (somente serviço, após conversation_ingest)
-- Anúncio Click-to-WhatsApp: messages[].referral.source_id = id do anúncio. Senão, código "#XXXXX" no texto.
-- Primeiro toque: conversa já atribuída não muda.
-- ---------------------------------------------------------------------
create or replace function public.conversation_attribute_inbound(p_org uuid, p_wa_id text, p_body text,
  p_ad_source_id text default null, p_ad_source_type text default null, p_ctwa_clid text default null, p_ad_headline text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c public.conversations;
  camp uuid;
  how text;
  m text[];
begin
  select * into c from public.conversations where organization_id = p_org and channel = 'whatsapp' and contact_wa_id = p_wa_id for update;
  if c.id is null then return null; end if;
  if p_ad_source_id is not null and c.ad_source_id is null then
    update public.conversations set ad_source_id = left(p_ad_source_id, 80), ad_source_type = left(p_ad_source_type, 20),
           ad_ctwa_clid = left(p_ctwa_clid, 300), ad_headline = left(p_ad_headline, 300)
     where id = c.id;
  end if;
  if c.campaign_id is not null then return c.campaign_id; end if;
  if p_ad_source_id is not null then
    select id into camp from public.campaigns where organization_id = p_org and p_ad_source_id = any(ad_ids) and status <> 'archived' limit 1;
    how := 'ad_referral';
  end if;
  if camp is null and p_body is not null then
    for m in select regexp_matches(upper(p_body), '#([A-Z0-9]{4,8})', 'g') loop
      select id into camp from public.campaigns where organization_id = p_org and code = m[1] and status <> 'archived';
      exit when camp is not null;
    end loop;
    how := 'code';
  end if;
  if camp is null then return null; end if;
  update public.conversations set campaign_id = camp, attribution = how, attributed_at = now() where id = c.id;
  update public.orders set campaign_id = camp, attribution = 'conversation'
   where organization_id = p_org and conversation_id = c.id and campaign_id is null;
  return camp;
end $$;

-- Origem informada pela equipe
create or replace function public.conversation_set_campaign(p_org uuid, p_conv uuid, p_campaign uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.conversations;
begin
  c := private.conv_for_action(p_org, p_conv);
  if c.assignee_user_id is distinct from auth.uid() and not private.has_permission(p_org, 'conversations.assign') then
    raise exception 'só o responsável ou a supervisão informa a origem' using errcode = '42501';
  end if;
  if p_campaign is not null and not exists (select 1 from public.campaigns where id = p_campaign and organization_id = p_org) then
    raise exception 'campanha não encontrada' using errcode = 'P0002';
  end if;
  update public.conversations set campaign_id = p_campaign, attribution = case when p_campaign is null then null else 'manual' end,
         attributed_at = case when p_campaign is null then null else now() end
   where id = p_conv;
  update public.orders set campaign_id = p_campaign, attribution = case when p_campaign is null then null else 'conversation' end
   where organization_id = p_org and conversation_id = p_conv and (attribution is null or attribution = 'conversation');
  perform private.conv_system(p_org, p_conv, case when p_campaign is null then 'Origem removida'
    else 'Origem: ' || (select name from public.campaigns where id = p_campaign) end || ' (informada por ' || private.conv_user_name(auth.uid()) || ')');
end $$;

create or replace function public.order_set_campaign(p_org uuid, p_order uuid, p_campaign uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'orders.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_campaign is not null and not exists (select 1 from public.campaigns where id = p_campaign and organization_id = p_org) then
    raise exception 'campanha não encontrada' using errcode = 'P0002';
  end if;
  update public.orders set campaign_id = p_campaign, attribution = case when p_campaign is null then null else 'manual' end
   where id = p_order and organization_id = p_org;
  if not found then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
end $$;

-- Pedido criado no atendimento herda a origem da conversa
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
  update public.orders set conversation_id = p_conv,
         campaign_id = coalesce(o.campaign_id, c.campaign_id),
         attribution = case when o.campaign_id is null and c.campaign_id is not null then 'conversation' else o.attribution end
   where id = p_order;
  perform private.conv_system(p_org, p_conv, 'Pedido #' || o.number || ' criado neste atendimento por ' || private.conv_user_name(auth.uid()));
end $$;

-- ---------------------------------------------------------------------
-- Relatório de tráfego (marketing.read)
-- Investimento por dia do lançamento; conversas pela data de criação; pedidos pela confirmação
-- (no fuso da organização). Recebido = o que já entrou desses pedidos (coorte), base do ROAS.
-- ---------------------------------------------------------------------
create or replace function public.marketing_report(p_org uuid, p_from date, p_to date, p_group text default 'campaign') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  if p_group not in ('campaign', 'platform', 'day') then raise exception 'agrupamento inválido' using errcode = '23514'; end if;
  return (
    with sp as (
      select s.campaign_id, s.day, s.spend_cents, coalesce(s.impressions, 0) as impressions, coalesce(s.clicks, 0) as clicks
        from public.ad_spend s where s.organization_id = p_org and s.day between p_from and p_to
    ), cv as (
      select c.campaign_id, (c.created_at at time zone tz)::date as day from public.conversations c
       where c.organization_id = p_org and (c.created_at at time zone tz)::date between p_from and p_to
    ), od as (
      select o.campaign_id, (o.confirmed_at at time zone tz)::date as day, o.total_cents, o.received_cents, o.financial_status, o.logistics_status
        from public.orders o where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
    ), keys as (
      select case p_group when 'campaign' then coalesce(campaign_id::text, 'none')
                          when 'platform' then coalesce((select platform from public.campaigns where id = campaign_id), 'none')
                          else day::text end as k, 'sp' as t, spend_cents as v1, impressions as v2, clicks as v3, 0::bigint as v4, null::text as fs, null::text as ls
        from sp
      union all
      select case p_group when 'campaign' then coalesce(campaign_id::text, 'none')
                          when 'platform' then coalesce((select platform from public.campaigns where id = campaign_id), 'none')
                          else day::text end, 'cv', 0, 0, 0, 0, null, null from cv
      union all
      select case p_group when 'campaign' then coalesce(campaign_id::text, 'none')
                          when 'platform' then coalesce((select platform from public.campaigns where id = campaign_id), 'none')
                          else day::text end, 'od', total_cents, 0, 0, received_cents, financial_status, logistics_status from od
    ), agg as (
      select k,
             sum(v1) filter (where t = 'sp') as spend, sum(v2) filter (where t = 'sp') as impressions, sum(v3) filter (where t = 'sp') as clicks,
             count(*) filter (where t = 'cv') as conversations,
             count(*) filter (where t = 'od') as orders, sum(v1) filter (where t = 'od') as revenue, sum(v4) filter (where t = 'od') as received,
             sum(v1 - v4) filter (where t = 'od' and fs = 'frustrated') as frustrated,
             count(*) filter (where t = 'od' and ls = 'delivered') as delivered
        from keys group by k
    )
    select jsonb_build_object(
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'key', a.k,
          'label', case when a.k = 'none' then null when p_group = 'campaign' then (select name from public.campaigns where id = a.k::uuid) else a.k end,
          'platform', case when p_group = 'campaign' and a.k <> 'none' then (select platform from public.campaigns where id = a.k::uuid) end,
          'status', case when p_group = 'campaign' and a.k <> 'none' then (select status from public.campaigns where id = a.k::uuid) end,
          'spend_cents', coalesce(a.spend, 0), 'impressions', coalesce(a.impressions, 0), 'clicks', coalesce(a.clicks, 0),
          'conversations', a.conversations, 'orders', a.orders, 'revenue_cents', coalesce(a.revenue, 0), 'received_cents', coalesce(a.received, 0),
          'frustrated_cents', coalesce(a.frustrated, 0), 'delivered', a.delivered,
          'cpa_cents', case when a.orders > 0 and coalesce(a.spend, 0) > 0 then round(a.spend::numeric / a.orders)::bigint end,
          'roas', case when coalesce(a.spend, 0) > 0 then round(coalesce(a.received, 0)::numeric / a.spend, 2) end,
          'roas_booked', case when coalesce(a.spend, 0) > 0 then round(coalesce(a.revenue, 0)::numeric / a.spend, 2) end)
          order by case when p_group = 'day' then a.k end, coalesce(a.spend, 0) desc, coalesce(a.revenue, 0) desc) from agg a), '[]'::jsonb),
      'totals', (select jsonb_build_object('spend_cents', coalesce(sum(spend), 0), 'conversations', coalesce(sum(conversations), 0),
                   'orders', coalesce(sum(orders), 0), 'revenue_cents', coalesce(sum(revenue), 0), 'received_cents', coalesce(sum(received), 0),
                   'attributed_orders', coalesce(sum(orders) filter (where k <> 'none'), 0),
                   'attributed_revenue_cents', coalesce(sum(revenue) filter (where k <> 'none'), 0),
                   'attributed_received_cents', coalesce(sum(received) filter (where k <> 'none'), 0),
                   'cpa_cents', case when coalesce(sum(orders) filter (where k <> 'none'), 0) > 0 and coalesce(sum(spend), 0) > 0
                                     then round(sum(spend)::numeric / sum(orders) filter (where k <> 'none'))::bigint end,
                   'roas', case when coalesce(sum(spend), 0) > 0 then round(coalesce(sum(received) filter (where k <> 'none'), 0)::numeric / sum(spend), 2) end,
                   'roas_booked', case when coalesce(sum(spend), 0) > 0 then round(coalesce(sum(revenue) filter (where k <> 'none'), 0)::numeric / sum(spend), 2) end) from agg)
    ));
end $$;

-- Painel de tracking: de onde vieram as conversas e pedidos, anúncios ainda não ligados a campanhas
create or replace function public.tracking_summary(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
begin
  if not private.has_permission(p_org, 'tracking.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  return (
    with cv as (select * from public.conversations where organization_id = p_org and (created_at at time zone tz)::date between p_from and p_to),
    od as (select * from public.orders where organization_id = p_org and commercial_status = 'confirmed' and (confirmed_at at time zone tz)::date between p_from and p_to)
    select jsonb_build_object(
      'conversations', (select count(*) from cv),
      'conversations_by', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (select coalesce(attribution, 'none') k, count(*) n from cv group by 1) x),
      'orders', (select count(*) from od),
      'orders_by', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (select coalesce(attribution, 'none') k, count(*) n from od group by 1) x),
      'orders_from_conversation', (select count(*) from od where conversation_id is not null),
      'unmapped_ads', (select coalesce(jsonb_agg(jsonb_build_object('source_id', ad_source_id, 'headline', headline, 'conversations', n) order by n desc), '[]'::jsonb)
                         from (select ad_source_id, max(ad_headline) headline, count(*) n from cv where ad_source_id is not null and campaign_id is null
                               group by ad_source_id limit 50) u)
    ));
end $$;

revoke execute on function public.conversation_attribute_inbound(uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_attribute_inbound(uuid, text, text, text, text, text, text) to service_role;
revoke execute on function public.create_campaign(uuid, text, text, text[], text, text, text, text) from public, anon;
revoke execute on function public.update_campaign(uuid, uuid, text, text, text[], text, text, text, text, text) from public, anon;
revoke execute on function public.record_ad_spend(uuid, uuid, date, bigint, integer, integer, text) from public, anon;
revoke execute on function public.conversation_set_campaign(uuid, uuid, uuid) from public, anon;
revoke execute on function public.order_set_campaign(uuid, uuid, uuid) from public, anon;
revoke execute on function public.marketing_report(uuid, date, date, text) from public, anon;
revoke execute on function public.tracking_summary(uuid, date, date) from public, anon;
grant execute on function public.create_campaign(uuid, text, text, text[], text, text, text, text) to authenticated, service_role;
grant execute on function public.update_campaign(uuid, uuid, text, text, text[], text, text, text, text, text) to authenticated, service_role;
grant execute on function public.record_ad_spend(uuid, uuid, date, bigint, integer, integer, text) to authenticated, service_role;
grant execute on function public.conversation_set_campaign(uuid, uuid, uuid) to authenticated, service_role;
grant execute on function public.order_set_campaign(uuid, uuid, uuid) to authenticated, service_role;
grant execute on function public.marketing_report(uuid, date, date, text) to authenticated, service_role;
grant execute on function public.tracking_summary(uuid, date, date) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Demonstração: campanhas, investimento diário e atribuição fictícios
-- ---------------------------------------------------------------------
create or replace function private.seed_demo_marketing(org uuid, uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  tz text := 'America/Belem';
  today date := (now() at time zone tz)::date;
  names text[] := array['Colágeno — Reels', 'Kit Treino — Stories', 'Remarketing — carrinho', 'Pesquisa — suplementos Belém', 'Instagram orgânico', 'Indicação de clientes'];
  plats text[] := array['meta', 'meta', 'meta', 'google', 'instagram', 'referral'];
  codes text[] := array['COLRE', 'TREIN', 'REMKT', 'GPESQ', 'INSTA', 'INDIC'];
  daily int[] := array[14000, 9000, 4500, 7000, 0, 0];         -- investimento médio por dia (centavos)
  weight float8[] := array[0.30, 0.17, 0.10, 0.13, 0.08, 0.07]; -- participação nos pedidos (o resto fica sem origem)
  ids uuid[] := '{}'; cid uuid; i int; d int; r float8; acc float8; pick int; o record; cv record;
begin
  if not exists (select 1 from public.organizations where id = org and is_demo) then
    raise exception 'apenas organizações de demonstração' using errcode = '42501';
  end if;
  perform setseed(0.4545);
  for i in 1..6 loop
    insert into public.campaigns (organization_id, name, platform, code, ad_ids, utm_source, utm_medium, utm_campaign, created_by, created_at)
    values (org, names[i], plats[i], codes[i],
            case plats[i] when 'meta' then array['1202263058548' || lpad((i * 7)::text, 5, '0')] else '{}' end,
            case plats[i] when 'meta' then 'facebook' when 'google' then 'google' when 'instagram' then 'instagram' else null end,
            case plats[i] when 'meta' then 'paid_social' when 'google' then 'cpc' when 'instagram' then 'social' else null end,
            lower(codes[i]), uid, now() - interval '60 days')
    returning id into cid;
    ids := ids || cid;
    if daily[i] > 0 then
      for d in 0..44 loop
        insert into public.ad_spend (organization_id, campaign_id, day, spend_cents, impressions, clicks, created_by, created_at)
        values (org, cid, today - d, (daily[i] * (0.7 + random() * 0.6))::bigint,
                (daily[i] / 100 * (90 + random() * 60))::int, (daily[i] / 100 * (1.4 + random() * 1.2))::int, uid, now() - make_interval(days => d));
      end loop;
    end if;
  end loop;

  -- Pedidos: origem por sorteio ponderado (a conversa de origem, se houver, recebe a mesma campanha)
  for o in select id, conversation_id from public.orders where organization_id = org and commercial_status <> 'draft' loop
    r := random(); acc := 0; pick := null;
    for i in 1..6 loop acc := acc + weight[i]; if r < acc then pick := i; exit; end if; end loop;
    if pick is not null then
      update public.orders set campaign_id = ids[pick], attribution = case when conversation_id is not null then 'conversation' else 'manual' end where id = o.id;
      if o.conversation_id is not null then
        update public.conversations set campaign_id = ids[pick], attributed_at = created_at,
               attribution = case when plats[pick] = 'meta' then 'ad_referral' when plats[pick] in ('google', 'instagram') then 'code' else 'manual' end,
               ad_source_id = case when plats[pick] = 'meta' then (select ad_ids[1] from public.campaigns where id = ids[pick]) end,
               ad_source_type = case when plats[pick] = 'meta' then 'ad' end,
               ad_headline = case when plats[pick] = 'meta' then names[pick] end
         where id = o.conversation_id;
      end if;
    end if;
  end loop;
  -- Conversas sem pedido: metade vem de anúncio; duas de um anúncio ainda não ligado a campanha
  for cv in select id from public.conversations where organization_id = org and campaign_id is null order by created_at loop
    r := random();
    if r < 0.12 then
      update public.conversations set ad_source_id = '120226399900011', ad_source_type = 'ad', ad_headline = 'Vitamina D — promoção de inverno' where id = cv.id;
    elsif r < 0.6 then
      pick := 1 + floor(random() * 4)::int;
      update public.conversations set campaign_id = ids[pick], attributed_at = created_at,
             attribution = case when plats[pick] = 'meta' then 'ad_referral' else 'code' end,
             ad_source_id = case when plats[pick] = 'meta' then (select ad_ids[1] from public.campaigns where id = ids[pick]) end,
             ad_source_type = case when plats[pick] = 'meta' then 'ad' end,
             ad_headline = case when plats[pick] = 'meta' then names[pick] end
       where id = cv.id;
    end if;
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
  perform private.seed_demo_marketing(org_id, uid);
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
  delete from public.ad_spend where organization_id = p_org;
  delete from public.campaigns where organization_id = p_org;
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

do $$
declare r record;
begin
  for r in select o.id, (select m.user_id from public.memberships m where m.organization_id = o.id and m.role_key = 'owner' order by m.created_at limit 1) as uid
             from public.organizations o where o.is_demo loop
    if r.uid is not null then perform private.seed_demo_marketing(r.id, r.uid); end if;
  end loop;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema private to service_role;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.has_permission(uuid, text) to authenticated;
grant execute on function private.my_rank(uuid) to authenticated;
grant execute on function private.shares_org(uuid) to authenticated;
grant execute on function private.conv_visible(uuid, uuid) to authenticated;
