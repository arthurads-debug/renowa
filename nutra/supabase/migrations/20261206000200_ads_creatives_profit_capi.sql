-- Rastreio de ponta a ponta das vendas vindas de anúncios no WhatsApp:
-- 1) investimento importado por ANÚNCIO (criativo), com conjunto e campanha;
-- 2) anúncio importado liga a conversa à campanha sem cadastrar o ID na mão;
-- 3) lucro por campanha e por criativo (vendido − custo congelado dos itens − investido);
-- 4) registro das compras devolvidas para a Meta (API de Conversões para mensagens), uma por pedido.

-- ---------------------------------------------------------------------
-- 1) Anúncios da plataforma e o dia × anúncio
-- ---------------------------------------------------------------------
create table public.ad_platform_ads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  platform_campaign_id uuid not null references public.ad_platform_campaigns(id) on delete cascade,
  external_id text not null check (external_id ~ '^[A-Za-z0-9_.:-]{1,80}$'),
  name text not null check (length(name) between 1 and 300),
  adset_external_id text check (adset_external_id is null or length(adset_external_id) <= 80),
  adset_name text check (adset_name is null or length(adset_name) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (platform_campaign_id, external_id)
);
create index ad_platform_ads_org_ext on public.ad_platform_ads (organization_id, external_id);
create trigger ad_platform_ads_touch before update on public.ad_platform_ads for each row execute function private.touch_updated_at();

create table public.ad_platform_ad_daily (
  platform_ad_id uuid not null references public.ad_platform_ads(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  day date not null,
  spend_cents bigint not null default 0 check (spend_cents >= 0),
  impressions bigint not null default 0 check (impressions >= 0),
  clicks bigint not null default 0 check (clicks >= 0),
  primary key (platform_ad_id, day)
);
create index ad_platform_ad_daily_org_day on public.ad_platform_ad_daily (organization_id, day);

alter table public.ad_platform_ads enable row level security;
alter table public.ad_platform_ad_daily enable row level security;
create policy ad_platform_ads_select on public.ad_platform_ads for select to authenticated using (private.has_permission(organization_id, 'marketing.read'));
create policy ad_platform_ad_daily_select on public.ad_platform_ad_daily for select to authenticated using (private.has_permission(organization_id, 'marketing.read'));
grant select on public.ad_platform_ads, public.ad_platform_ad_daily to authenticated;
grant all on public.ad_platform_ads, public.ad_platform_ad_daily to service_role;

-- ---------------------------------------------------------------------
-- 2) Anúncio → campanha do Nutra: primeiro o ID cadastrado na campanha; senão o anúncio importado
--    (anúncio → campanha da plataforma → campanha do Nutra ligada)
-- ---------------------------------------------------------------------
create or replace function private.ad_campaign_for(p_org uuid, p_ad text) returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select id from public.campaigns where organization_id = p_org and p_ad = any(ad_ids) and status <> 'archived' order by created_at limit 1),
    (select c.id from public.ad_platform_ads a
       join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
       join public.campaigns c on c.id = pc.campaign_id
      where a.organization_id = p_org and a.external_id = p_ad and c.status <> 'archived'
      order by a.updated_at desc limit 1));
$$;

-- Conversas que vieram de anúncio e ainda não têm campanha passam a contar (e seus pedidos sem origem também)
create or replace function private.attribute_imported_ads(p_org uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare k integer;
begin
  with c as (
    update public.conversations v set campaign_id = m.camp, attribution = 'ad_referral', attributed_at = now()
      from (select v2.id, private.ad_campaign_for(p_org, v2.ad_source_id) as camp from public.conversations v2
             where v2.organization_id = p_org and v2.campaign_id is null and v2.ad_source_id is not null) m
     where v.id = m.id and m.camp is not null
    returning v.id, v.campaign_id)
  update public.orders o set campaign_id = c.campaign_id, attribution = 'conversation'
    from c where o.organization_id = p_org and o.conversation_id = c.id and o.campaign_id is null;
  get diagnostics k = row_count;
  return k;
end $$;

-- Entrada da mensagem: igual à anterior, agora reconhecendo também o anúncio importado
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
    camp := private.ad_campaign_for(p_org, p_ad_source_id);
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

-- Importação: campanhas como antes + anúncios (quando a linha traz ad_id) + atribuição das conversas pendentes
create or replace function public.ad_sync_store(p_org uuid, p_account uuid, p_from date, p_to date, p_rows jsonb, p_currency text) returns integer
language plpgsql security definer set search_path = '' as $$
declare acc public.ad_accounts; n int;
begin
  if not private.ads_allowed(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into acc from public.ad_accounts where id = p_account and organization_id = p_org for update;
  if acc.id is null then raise exception 'conta não encontrada' using errcode = 'P0002'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'período inválido' using errcode = '23514'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 100000 then raise exception 'lista inválida' using errcode = '23514'; end if;
  insert into public.ad_platform_campaigns (organization_id, ad_account_id, external_id, name)
  select distinct on (x->>'campaign_id') p_org, p_account, x->>'campaign_id', left(coalesce(nullif(trim(x->>'campaign_name'), ''), x->>'campaign_id'), 300)
    from jsonb_array_elements(p_rows) x order by x->>'campaign_id', x->>'day' desc
  on conflict (ad_account_id, external_id) do update set name = excluded.name
   where public.ad_platform_campaigns.name is distinct from excluded.name;
  delete from public.ad_platform_daily d using public.ad_platform_campaigns pc
   where pc.id = d.platform_campaign_id and pc.ad_account_id = p_account and d.day between p_from and p_to;
  insert into public.ad_platform_daily (platform_campaign_id, organization_id, day, spend_cents, impressions, clicks)
  select pc.id, p_org, (x->>'day')::date, sum((x->>'spend_cents')::bigint), sum(coalesce((x->>'impressions')::bigint, 0)), sum(coalesce((x->>'clicks')::bigint, 0))
    from jsonb_array_elements(p_rows) x
    join public.ad_platform_campaigns pc on pc.ad_account_id = p_account and pc.external_id = x->>'campaign_id'
   where (x->>'day')::date between p_from and p_to
   group by pc.id, (x->>'day')::date;
  get diagnostics n = row_count;

  -- anúncios (criativos)
  insert into public.ad_platform_ads (organization_id, platform_campaign_id, external_id, name, adset_external_id, adset_name)
  select distinct on (x->>'ad_id') p_org, pc.id, x->>'ad_id', left(coalesce(nullif(trim(x->>'ad_name'), ''), x->>'ad_id'), 300),
         left(nullif(x->>'adset_id', ''), 80), left(nullif(trim(x->>'adset_name'), ''), 300)
    from jsonb_array_elements(p_rows) x
    join public.ad_platform_campaigns pc on pc.ad_account_id = p_account and pc.external_id = x->>'campaign_id'
   where coalesce(x->>'ad_id', '') ~ '^[A-Za-z0-9_.:-]{1,80}$'
   order by x->>'ad_id', x->>'day' desc
  on conflict (platform_campaign_id, external_id) do update
     set name = excluded.name, adset_external_id = excluded.adset_external_id, adset_name = excluded.adset_name
   where (public.ad_platform_ads.name, public.ad_platform_ads.adset_external_id, public.ad_platform_ads.adset_name)
         is distinct from (excluded.name, excluded.adset_external_id, excluded.adset_name);
  delete from public.ad_platform_ad_daily d using public.ad_platform_ads a, public.ad_platform_campaigns pc
   where a.id = d.platform_ad_id and pc.id = a.platform_campaign_id and pc.ad_account_id = p_account and d.day between p_from and p_to;
  insert into public.ad_platform_ad_daily (platform_ad_id, organization_id, day, spend_cents, impressions, clicks)
  select a.id, p_org, (x->>'day')::date, sum((x->>'spend_cents')::bigint), sum(coalesce((x->>'impressions')::bigint, 0)), sum(coalesce((x->>'clicks')::bigint, 0))
    from jsonb_array_elements(p_rows) x
    join public.ad_platform_campaigns pc on pc.ad_account_id = p_account and pc.external_id = x->>'campaign_id'
    join public.ad_platform_ads a on a.platform_campaign_id = pc.id and a.external_id = x->>'ad_id'
   where (x->>'day')::date between p_from and p_to
   group by a.id, (x->>'day')::date;

  update public.ad_accounts set last_synced_at = now(), last_error = null, currency = coalesce(nullif(p_currency, ''), currency)
   where id = p_account;
  perform private.ads_autolink(p_org, p_account);
  perform private.ads_rebuild_spend(p_org);
  perform private.attribute_imported_ads(p_org);
  return n;
end $$;

-- Ligar manualmente a campanha da plataforma também atribui as conversas dos anúncios dela
create or replace function public.ad_platform_campaign_link(p_org uuid, p_platform_campaign uuid, p_campaign uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_campaign is not null and not exists (select 1 from public.campaigns where id = p_campaign and organization_id = p_org) then
    raise exception 'campanha não encontrada' using errcode = 'P0002';
  end if;
  update public.ad_platform_campaigns set campaign_id = p_campaign, link_mode = 'manual' where id = p_platform_campaign and organization_id = p_org;
  if not found then raise exception 'campanha da plataforma não encontrada' using errcode = 'P0002'; end if;
  perform private.ads_rebuild_spend(p_org);
  perform private.attribute_imported_ads(p_org);
end $$;

-- ---------------------------------------------------------------------
-- 3) Lucro e criativos do período
--    custo = soma de quantidade × custo unitário congelado no item do pedido (order_items.unit_cost_cents)
-- ---------------------------------------------------------------------
create or replace function public.traffic_ads(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  return (
    with oc as (
      select o.id, o.campaign_id, o.conversation_id, o.total_cents, o.received_cents,
             coalesce((select sum(i.quantity * i.unit_cost_cents) from public.order_items i
                        where i.organization_id = p_org and i.order_id = o.id), 0)::bigint as cost_cents
        from public.orders o
       where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
    ), costs as (
      select coalesce(campaign_id::text, 'none') as k, sum(cost_cents) as cost from oc group by 1
    ), sp as (
      select a.external_id as ad, max(a.name) as name, max(a.adset_name) as adset, max(pc.name) as pcampaign,
             sum(d.spend_cents)::bigint as spend, sum(d.impressions)::bigint as imp, sum(d.clicks)::bigint as clk
        from public.ad_platform_ad_daily d
        join public.ad_platform_ads a on a.id = d.platform_ad_id
        join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
        join public.ad_accounts acc on acc.id = pc.ad_account_id
       where d.organization_id = p_org and d.day between p_from and p_to and acc.enabled and acc.currency = 'BRL'
         and pc.campaign_id is not null
       group by a.external_id
    ), cv as (
      select v.ad_source_id as ad, count(*) as n, max(v.ad_headline) as headline from public.conversations v
       where v.organization_id = p_org and v.ad_source_id is not null
         and (v.created_at at time zone tz)::date between p_from and p_to
       group by 1
    ), od as (
      select v.ad_source_id as ad, count(*) as n, sum(oc.total_cents) as rev, sum(oc.received_cents) as rec, sum(oc.cost_cents) as cost
        from oc join public.conversations v on v.id = oc.conversation_id and v.organization_id = p_org
       where v.ad_source_id is not null group by 1
    ), keys as (
      select ad from sp union select ad from cv union select ad from od
    ), rows as (
      select k.ad, sp.name, sp.adset, sp.pcampaign, cv.headline,
             coalesce(sp.spend, 0) as spend, coalesce(sp.imp, 0) as imp, coalesce(sp.clk, 0) as clk,
             coalesce(cv.n, 0) as conversations, coalesce(od.n, 0) as orders, coalesce(od.rev, 0) as rev,
             coalesce(od.rec, 0) as rec, coalesce(od.cost, 0) as cost
        from keys k left join sp on sp.ad = k.ad left join cv on cv.ad = k.ad left join od on od.ad = k.ad
       order by coalesce(sp.spend, 0) desc, coalesce(od.rev, 0) desc, coalesce(cv.n, 0) desc
       limit 100
    )
    select jsonb_build_object(
      'costs', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'cost_cents', cost)) from costs), '[]'::jsonb),
      'ads', coalesce((select jsonb_agg(jsonb_build_object(
          'ad_id', r.ad,
          'name', coalesce(r.name, (select a.name from public.ad_platform_ads a where a.organization_id = p_org and a.external_id = r.ad order by a.updated_at desc limit 1), r.headline),
          'adset', coalesce(r.adset, (select a.adset_name from public.ad_platform_ads a where a.organization_id = p_org and a.external_id = r.ad order by a.updated_at desc limit 1)),
          'campaign', coalesce((select c.name from public.campaigns c where c.id = private.ad_campaign_for(p_org, r.ad)), r.pcampaign),
          'spend_cents', r.spend, 'impressions', r.imp, 'clicks', r.clk,
          'conversations', r.conversations, 'orders', r.orders, 'revenue_cents', r.rev, 'received_cents', r.rec, 'cost_cents', r.cost,
          'profit_cents', r.rev - r.cost - r.spend,
          'roas', case when r.spend > 0 then round(r.rec::numeric / r.spend, 2) end)) from rows r), '[]'::jsonb)
    )
  );
end $$;

-- ---------------------------------------------------------------------
-- 4) Compras devolvidas para a Meta (uma por pedido; a Meta não deduplica eventos de mensagens)
-- ---------------------------------------------------------------------
create table public.ad_conversion_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  order_id uuid not null,
  event_name text not null default 'Purchase' check (event_name in ('Purchase')),
  status text not null default 'pending' check (status in ('pending', 'sent', 'waiting', 'failed', 'skipped')),
  reason text check (reason is null or length(reason) <= 600),
  value_cents bigint not null default 0 check (value_cents >= 0),
  attempts integer not null default 0,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id, event_name),
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete cascade
);
create index ad_conversion_events_org on public.ad_conversion_events (organization_id, created_at desc);
create index ad_conversion_events_retry on public.ad_conversion_events (status, created_at) where status in ('pending', 'waiting', 'failed');
create trigger ad_conversion_events_touch before update on public.ad_conversion_events for each row execute function private.touch_updated_at();
alter table public.ad_conversion_events enable row level security;
create policy ad_conversion_events_select on public.ad_conversion_events for select to authenticated using (private.has_permission(organization_id, 'marketing.read'));
grant select on public.ad_conversion_events to authenticated;
grant all on public.ad_conversion_events to service_role;

-- Prepara o envio (somente serviço). Devolve o que o envio precisa; registra o pedido na fila de envio.
create or replace function public.capi_purchase_prepare(p_org uuid, p_order uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders; v public.conversations; ev public.ad_conversion_events; cfg jsonb; demo boolean;
begin
  select * into o from public.orders where id = p_order and organization_id = p_org;
  if o.id is null or o.commercial_status <> 'confirmed' or o.confirmed_at is null then return jsonb_build_object('skip', 'pedido não confirmado'); end if;
  select is_demo into demo from public.organizations where id = p_org;
  if demo then return jsonb_build_object('skip', 'organização de demonstração'); end if;
  if o.conversation_id is not null then select * into v from public.conversations where id = o.conversation_id and organization_id = p_org; end if;
  if v.id is null or v.ad_ctwa_clid is null then return jsonb_build_object('skip', 'venda sem clique de anúncio do WhatsApp'); end if;
  insert into public.ad_conversion_events (organization_id, order_id, value_cents) values (p_org, p_order, o.total_cents)
  on conflict (order_id, event_name) do update set value_cents = excluded.value_cents
   where public.ad_conversion_events.status <> 'sent';
  select * into ev from public.ad_conversion_events where order_id = p_order and event_name = 'Purchase';
  if ev.status = 'sent' then return jsonb_build_object('skip', 'já enviado'); end if;
  select config into cfg from public.integration_connections where organization_id = p_org and provider = 'whatsapp_cloud' and status = 'connected';
  return jsonb_build_object('order_id', o.id, 'value_cents', o.total_cents, 'event_time', floor(extract(epoch from o.confirmed_at))::bigint,
    'ctwa_clid', v.ad_ctwa_clid, 'waba_id', cfg->>'waba_id', 'dataset_id', cfg->>'capi_dataset_id', 'attempts', ev.attempts);
end $$;

create or replace function public.capi_purchase_result(p_org uuid, p_order uuid, p_status text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('sent', 'waiting', 'failed', 'skipped') then raise exception 'situação inválida' using errcode = '23514'; end if;
  update public.ad_conversion_events
     set status = p_status, reason = left(nullif(p_reason, ''), 600), attempts = attempts + case when p_status in ('sent', 'failed') then 1 else 0 end,
         sent_at = case when p_status = 'sent' then now() else sent_at end
   where organization_id = p_org and order_id = p_order and event_name = 'Purchase' and status <> 'sent';
end $$;

-- Conjunto de dados (dataset) da conta do WhatsApp, guardado na conexão
create or replace function public.capi_dataset_save(p_org uuid, p_dataset text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_dataset !~ '^[0-9]{5,30}$' then raise exception 'conjunto de dados inválido' using errcode = '23514'; end if;
  update public.integration_connections set config = config || jsonb_build_object('capi_dataset_id', p_dataset)
   where organization_id = p_org and provider = 'whatsapp_cloud';
end $$;

-- Reenvio: o que ficou aguardando credenciais ou falhou, até 7 dias e 8 tentativas
create or replace function public.capi_retry_targets(p_limit integer default 50) returns table (organization_id uuid, order_id uuid)
language sql stable security definer set search_path = '' as $$
  select e.organization_id, e.order_id from public.ad_conversion_events e
   where e.status in ('pending', 'waiting', 'failed') and e.created_at > now() - interval '7 days' and e.attempts < 8
   order by e.updated_at limit least(greatest(p_limit, 1), 200);
$$;

-- Resumo para a tela (últimos 30 dias)
create or replace function public.capi_summary(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (
    select jsonb_build_object(
      'sent', count(*) filter (where status = 'sent'),
      'sent_value_cents', coalesce(sum(value_cents) filter (where status = 'sent'), 0),
      'waiting', count(*) filter (where status in ('pending', 'waiting')),
      'failed', count(*) filter (where status = 'failed'),
      'last_reason', (select reason from public.ad_conversion_events x where x.organization_id = p_org and x.status in ('waiting', 'failed')
                       order by x.updated_at desc limit 1),
      'last_sent_at', max(sent_at))
      from public.ad_conversion_events where organization_id = p_org and created_at > now() - interval '30 days');
end $$;

revoke execute on function public.traffic_ads(uuid, date, date) from public, anon;
grant execute on function public.traffic_ads(uuid, date, date) to authenticated, service_role;
revoke execute on function public.capi_summary(uuid) from public, anon;
grant execute on function public.capi_summary(uuid) to authenticated, service_role;
revoke execute on function public.capi_purchase_prepare(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.capi_purchase_result(uuid, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.capi_dataset_save(uuid, text) from public, anon, authenticated;
revoke execute on function public.capi_retry_targets(integer) from public, anon, authenticated;
grant execute on function public.capi_purchase_prepare(uuid, uuid) to service_role;
grant execute on function public.capi_purchase_result(uuid, uuid, text, text) to service_role;
grant execute on function public.capi_dataset_save(uuid, text) to service_role;
grant execute on function public.capi_retry_targets(integer) to service_role;
revoke execute on function public.conversation_attribute_inbound(uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_attribute_inbound(uuid, text, text, text, text, text, text) to service_role;
revoke execute on function public.ad_sync_store(uuid, uuid, date, date, jsonb, text) from public, anon;
grant execute on function public.ad_sync_store(uuid, uuid, date, date, jsonb, text) to authenticated, service_role;
revoke execute on function public.ad_platform_campaign_link(uuid, uuid, uuid) from public, anon;
grant execute on function public.ad_platform_campaign_link(uuid, uuid, uuid) to authenticated, service_role;
revoke execute on function private.ad_campaign_for(uuid, text) from public, anon, authenticated;
revoke execute on function private.attribute_imported_ads(uuid) from public, anon, authenticated;
grant execute on function private.ad_campaign_for(uuid, text) to service_role;
grant execute on function private.attribute_imported_ads(uuid) to service_role;
