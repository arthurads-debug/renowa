-- =====================================================================
-- Criativo escolhido no pedido e envio manual da venda ao Facebook
-- 1) O criativo sai de uma lista (anúncios importados que contam nos relatórios + criativos com código próprio).
--    Anúncio importado sem código ganha um na hora, então todos os relatórios por criativo já enxergam a venda.
-- 2) A gestão envia a venda ao conjunto de dados (pixel) da empresa com o valor que escolher, uma vez por pedido.
--    O código de acesso fica no Vault; o telefone do cliente só sai do servidor transformado em SHA-256.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Criativo do pedido
-- ---------------------------------------------------------------------
create function public.order_creatives(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.has_permission(p_org, 'orders.create') or private.has_permission(p_org, 'orders.manage')) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  return coalesce((
    with ads as (
      select distinct on (a.external_id) 'ad:' || a.external_id as key, a.name as ad, coalesce(a.adset_name, '') as adset, pc.name as campaign, a.updated_at,
             (select max(x.day) from public.ad_platform_ad_daily x join public.ad_platform_ads y on y.id = x.platform_ad_id
               where y.organization_id = p_org and y.external_id = a.external_id and x.spend_cents > 0) as last_day
        from public.ad_platform_ads a
        join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
        join public.ad_accounts acc on acc.id = pc.ad_account_id
       where a.organization_id = p_org and acc.enabled and (acc.campaign_scope = 'all' or pc.counted)
       order by a.external_id, a.updated_at desc
    ), codes as (
      select 'code:' || ac.id as key, ac.ad_name as ad, ac.adset_name as adset, c.name as campaign, ac.updated_at, null::date as last_day
        from public.ad_codes ac join public.campaigns c on c.id = ac.campaign_id
       where ac.organization_id = p_org and ac.ad_external_id is null and c.status <> 'archived'
    ), l as (select * from ads union all select * from codes order by last_day desc nulls last, updated_at desc limit 300)
    select jsonb_agg(jsonb_build_object('key', key, 'ad', ad, 'adset', adset, 'campaign', campaign) order by last_day desc nulls last, ad, key) from l
  ), '[]'::jsonb);
end $$;

-- p_key: 'ad:<id do anúncio na Meta>', 'code:<id do criativo>' ou nulo (tira o criativo escolhido)
create function public.order_set_creative(p_org uuid, p_order uuid, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare ac public.ad_codes; r record; ext text; nm text;
begin
  if not (private.has_permission(p_org, 'orders.manage')
          or (private.has_permission(p_org, 'orders.create') and exists (select 1 from public.orders where id = p_order and organization_id = p_org
                and (created_by = auth.uid() or seller_user_id = auth.uid())))) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  perform 1 from public.orders where id = p_order and organization_id = p_org for update;
  if not found then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  if coalesce(p_key, '') = '' then
    update public.orders set ad_code_id = null, campaign_id = null, attribution = null
     where id = p_order and organization_id = p_org and ad_code_id is not null;
    return;
  end if;
  if p_key like 'code:%' then
    select * into ac from public.ad_codes where organization_id = p_org and id::text = substr(p_key, 6);
  elsif p_key like 'ad:%' then
    ext := substr(p_key, 4);
    perform pg_advisory_xact_lock(hashtextextended('creative:' || p_org || ext, 0)); -- dois pedidos do mesmo anúncio ao mesmo tempo: um código só
    select * into ac from public.ad_codes where organization_id = p_org and ad_external_id = ext order by created_at limit 1;
    if ac.id is null then
      select a.name, a.adset_name, pc.campaign_id into r
        from public.ad_platform_ads a
        join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
        join public.ad_accounts acc on acc.id = pc.ad_account_id
       where a.organization_id = p_org and a.external_id = ext and acc.enabled and (acc.campaign_scope = 'all' or pc.counted)
       order by (pc.campaign_id is null), a.updated_at desc limit 1;
      if not found then raise exception 'criativo não encontrado' using errcode = 'P0002'; end if;
      if r.campaign_id is null then raise exception 'este anúncio ainda não está ligado a uma campanha (Tráfego › Conexões)' using errcode = '23514'; end if;
      nm := left(coalesce(nullif(trim(r.name), ''), 'Anúncio ' || ext), 120);
      -- outro anúncio com o mesmo nome no mesmo conjunto: o final do ID diferencia
      if exists (select 1 from public.ad_codes where campaign_id = r.campaign_id
                  and adset_name = left(coalesce(nullif(trim(r.adset_name), ''), 'Conjunto 1'), 120) and ad_name = nm) then
        nm := left(nm, 80) || ' · ' || right(ext, 30);
      end if;
      insert into public.ad_codes (organization_id, campaign_id, code, adset_name, ad_name, ad_external_id)
      values (p_org, r.campaign_id, private.new_campaign_code(p_org), left(coalesce(nullif(trim(r.adset_name), ''), 'Conjunto 1'), 120), nm, ext)
      returning * into ac;
    end if;
  end if;
  if ac.id is null then raise exception 'criativo não encontrado' using errcode = 'P0002'; end if;
  update public.orders set ad_code_id = ac.id, campaign_id = ac.campaign_id, attribution = 'manual' where id = p_order and organization_id = p_org;
end $$;

-- Igual a antes + a chave do criativo na lista
create or replace function public.order_ad_origin(p_org uuid, p_order uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'orders.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (select jsonb_build_object('code', ac.code, 'ad', ac.ad_name, 'adset', ac.adset_name, 'campaign', c.name,
                   'key', case when ac.ad_external_id is null then 'code:' || ac.id else 'ad:' || ac.ad_external_id end)
            from public.orders o
            left join public.conversations v on v.id = o.conversation_id
            join public.ad_codes ac on ac.id = coalesce(o.ad_code_id, v.ad_code_id)
            join public.campaigns c on c.id = ac.campaign_id
           where o.id = p_order and o.organization_id = p_org);
end $$;

-- Resultado por anúncio: a venda conta no criativo escolhido no pedido; sem escolha, no anúncio da conversa (como antes)
create or replace function public.traffic_ads(p_org uuid, p_from date, p_to date, p_accounts uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
  camps uuid[] := case when p_accounts is null then null else array(select distinct pc.campaign_id from public.ad_platform_campaigns pc join public.ad_accounts a on a.id = pc.ad_account_id where a.organization_id = p_org and a.id = any(p_accounts) and pc.campaign_id is not null) end;
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  return (
    with oc as (
      select o.id, o.campaign_id, o.conversation_id, o.ad_code_id, o.total_cents, o.received_cents,
             coalesce((select sum(i.quantity * i.unit_cost_cents) from public.order_items i
                        where i.organization_id = p_org and i.order_id = o.id), 0)::bigint + coalesce(o.freight_cost_cents, 0) as cost_cents
        from public.orders o
       where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
         and (p_accounts is null or o.campaign_id = any(camps))
    ), sel_ads as (
      select a.external_id from public.ad_platform_ads a join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
       where p_accounts is not null and a.organization_id = p_org and pc.ad_account_id = any(p_accounts)
    ), costs as (
      select coalesce(campaign_id::text, 'none') as k, sum(cost_cents) as cost from oc group by 1
    ), sp as (
      select a.external_id as ad, max(a.name) as name, max(a.adset_name) as adset, max(pc.name) as pcampaign,
             sum(d.spend_cents)::bigint as spend, sum(d.impressions)::bigint as imp, sum(d.clicks)::bigint as clk, sum(d.conversations)::bigint as mconv
        from public.ad_platform_ad_daily d
        join public.ad_platform_ads a on a.id = d.platform_ad_id
        join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
        join public.ad_accounts acc on acc.id = pc.ad_account_id
       where d.organization_id = p_org and d.day between p_from and p_to and acc.enabled
         and (p_accounts is null or acc.id = any(p_accounts))
         and pc.campaign_id is not null
       group by a.external_id
    ), cv as (
      select v.ad_source_id as ad, count(*) as n, max(v.ad_headline) as headline from public.conversations v
       where v.organization_id = p_org and v.ad_source_id is not null
         and (v.created_at at time zone tz)::date between p_from and p_to
         and (p_accounts is null or v.ad_source_id in (select external_id from sel_ads))
       group by 1
    ), od as (
      select x.ad, count(*) as n, sum(x.total_cents) as rev, sum(x.received_cents) as rec, sum(x.cost_cents) as cost
        from (select coalesce(ac.ad_external_id, v.ad_source_id) as ad, oc.total_cents, oc.received_cents, oc.cost_cents
                from oc left join public.ad_codes ac on ac.id = oc.ad_code_id
                left join public.conversations v on v.id = oc.conversation_id and v.organization_id = p_org) x
       where x.ad is not null and (p_accounts is null or x.ad in (select external_id from sel_ads)) group by 1
    ), keys as (
      select ad from sp union select ad from cv union select ad from od
    ), rows as (
      select k.ad, sp.name, sp.adset, sp.pcampaign, cv.headline,
             coalesce(sp.spend, 0) as spend, coalesce(sp.imp, 0) as imp, coalesce(sp.clk, 0) as clk,
             greatest(coalesce(cv.n, 0), coalesce(sp.mconv, 0)) as conversations, coalesce(od.n, 0) as orders, coalesce(od.rev, 0) as rev,
             coalesce(od.rec, 0) as rec, coalesce(od.cost, 0) as cost
        from keys k left join sp on sp.ad = k.ad left join cv on cv.ad = k.ad left join od on od.ad = k.ad
       order by coalesce(sp.spend, 0) desc, coalesce(od.rev, 0) desc, greatest(coalesce(cv.n, 0), coalesce(sp.mconv, 0)) desc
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
-- 2) Conjunto de dados (pixel) da empresa e envio manual
-- ---------------------------------------------------------------------
create table private.meta_datasets (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  dataset_id text not null check (dataset_id ~ '^[0-9]{5,30}$'),
  token_id uuid not null,
  name text check (name is null or length(name) <= 200),
  last_ok_at timestamptz,
  last_error text,
  saved_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table private.meta_datasets enable row level security;
revoke all on private.meta_datasets from public, anon, authenticated;

alter table public.ad_conversion_events
  add column channel text not null default 'automatic' check (channel in ('automatic', 'manual')),
  add column requested_by uuid references public.profiles(id) on delete set null;
create trigger ad_conversion_events_audit after insert or update on public.ad_conversion_events
  for each row when (new.channel = 'manual') execute function private.audit_emit('ad_conversion');

create function public.meta_dataset_save(p_org uuid, p_dataset text, p_token text, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare m private.meta_datasets; v text := trim(coalesce(p_token, '')); tid uuid;
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then
    raise exception 'a organização de demonstração não se conecta a contas reais' using errcode = '42501';
  end if;
  if coalesce(p_dataset, '') !~ '^[0-9]{5,30}$' then raise exception 'número do conjunto de dados inválido' using errcode = '23514'; end if;
  if length(v) < 20 or length(v) > 1000 or v !~ '^[!-~]+$' then raise exception 'código de acesso inválido: copie de novo no Gerenciador de Eventos' using errcode = '23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended('meta_dataset:' || p_org, 0));
  select * into m from private.meta_datasets where organization_id = p_org;
  tid := m.token_id;
  if tid is not null and exists (select 1 from vault.secrets where id = tid) then perform vault.update_secret(tid, v);
  else tid := vault.create_secret(v, 'nutra_meta_dataset_' || replace(gen_random_uuid()::text, '-', ''), 'API de Conversões da Meta (Nutra)'); end if;
  insert into private.meta_datasets (organization_id, dataset_id, token_id, name) values (p_org, p_dataset, tid, left(nullif(trim(p_name), ''), 200))
  on conflict (organization_id) do update set dataset_id = excluded.dataset_id, token_id = excluded.token_id, name = excluded.name,
    last_ok_at = null, last_error = null, saved_by = auth.uid(), updated_at = now();
end $$;

create function public.meta_dataset_remove(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare tid uuid;
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  delete from private.meta_datasets where organization_id = p_org returning token_id into tid;
  if tid is not null then delete from vault.secrets where id = tid; end if;
end $$;

-- Situação da conexão para a tela (nunca devolve o código)
create function public.meta_dataset_status(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (select jsonb_build_object('dataset_id', m.dataset_id, 'name', m.name, 'last_ok_at', m.last_ok_at, 'last_error', m.last_error,
      'sent', s.n, 'sent_value_cents', s.v)
    from private.meta_datasets m,
      lateral (select count(*) as n, coalesce(sum(value_cents), 0) as v from public.ad_conversion_events
                where organization_id = p_org and channel = 'manual' and status = 'sent' and sent_at > now() - interval '30 days') s
   where m.organization_id = p_org);
end $$;

-- Por que este pedido não pode ser enviado à mão agora (nulo = pode)
create function private.capi_manual_block(p_org uuid, p_order uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare o public.orders; e public.ad_conversion_events; ph text;
begin
  select * into o from public.orders where id = p_order and organization_id = p_org;
  if o.id is null then return 'Pedido não encontrado.'; end if;
  if exists (select 1 from public.organizations where id = p_org and is_demo) then return 'A demonstração não envia dados ao Facebook.'; end if;
  select * into e from public.ad_conversion_events where order_id = p_order and event_name = 'Purchase';
  if e.status = 'sent' then return 'Esta venda já foi enviada ao Facebook.'; end if;
  if o.commercial_status <> 'confirmed' or o.confirmed_at is null then return 'Só dá para enviar uma venda confirmada.'; end if;
  if o.confirmed_at <= now() - interval '6 days 23 hours 55 minutes' then return 'O Facebook só aceita vendas dos últimos 7 dias.'; end if;
  select phone into ph from public.customers where id = o.customer_id and organization_id = p_org;
  if length(regexp_replace(coalesce(ph, ''), '\D', '', 'g')) < 12 then return 'O cliente está sem telefone completo; é por ele que o Facebook reconhece a pessoa.'; end if;
  -- venda de conversa com clique de anúncio e WhatsApp oficial ligado: a rotina envia sozinha
  if coalesce(e.channel, 'automatic') = 'automatic'
     and exists (select 1 from public.conversations where id = o.conversation_id and organization_id = p_org and ad_ctwa_clid is not null)
     and exists (select 1 from public.integration_connections where organization_id = p_org and provider = 'whatsapp_cloud' and status = 'connected') then
    return 'Esta venda veio pelo WhatsApp oficial e vai para o Facebook sozinha.';
  end if;
  if not exists (select 1 from private.meta_datasets where organization_id = p_org) then return 'Falta conectar o envio de vendas ao Facebook.'; end if;
  return null;
end $$;

create function public.capi_order_status(p_org uuid, p_order uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'orders.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return jsonb_build_object('configured', exists (select 1 from private.meta_datasets where organization_id = p_org), 'block', private.capi_manual_block(p_org, p_order))
    || coalesce((select jsonb_build_object('status', status, 'reason', reason, 'value_cents', value_cents, 'sent_at', sent_at, 'channel', channel)
                   from public.ad_conversion_events where organization_id = p_org and order_id = p_order and event_name = 'Purchase'), '{}'::jsonb);
end $$;

-- A gestão pede o envio: grava o valor escolhido e reserva o pedido (uma venda, um envio)
create function public.capi_manual_start(p_org uuid, p_order uuid, p_value_cents bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare why text;
begin
  if not private.has_permission(p_org, 'orders.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_value_cents is null or p_value_cents <= 0 or p_value_cents > 100000000 then raise exception 'informe o valor da conversão' using errcode = '23514'; end if;
  perform 1 from public.orders where id = p_order and organization_id = p_org for update;
  why := private.capi_manual_block(p_org, p_order);
  if why is not null then raise exception '%', why using errcode = '23514'; end if;
  if exists (select 1 from public.ad_conversion_events where order_id = p_order and event_name = 'Purchase' and channel = 'manual'
              and status = 'pending' and updated_at > now() - interval '1 minute') then
    raise exception 'o envio desta venda já está em andamento' using errcode = '23514';
  end if;
  insert into public.ad_conversion_events (organization_id, order_id, value_cents, channel, requested_by) values (p_org, p_order, p_value_cents, 'manual', auth.uid())
  on conflict (order_id, event_name) do update set value_cents = excluded.value_cents, channel = 'manual', status = 'pending', reason = null, requested_by = excluded.requested_by;
end $$;

-- Serviço: o que o envio precisa (código de acesso e telefone nunca vão para o navegador)
create function public.capi_manual_prepare(p_org uuid, p_order uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (select jsonb_build_object('dataset_id', m.dataset_id, 'token', d.decrypted_secret, 'phone', c.phone, 'value_cents', e.value_cents,
                   'event_time', floor(extract(epoch from o.confirmed_at))::bigint)
            from public.ad_conversion_events e
            join public.orders o on o.id = e.order_id and o.organization_id = p_org
            join public.customers c on c.id = o.customer_id and c.organization_id = p_org
            join private.meta_datasets m on m.organization_id = p_org
            join vault.decrypted_secrets d on d.id = m.token_id
           where e.organization_id = p_org and e.order_id = p_order and e.event_name = 'Purchase' and e.channel = 'manual' and e.status = 'pending');
end $$;

create function public.capi_manual_result(p_org uuid, p_order uuid, p_ok boolean, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.ad_conversion_events
     set status = case when p_ok then 'sent' else 'failed' end, reason = case when p_ok then null else left(nullif(p_reason, ''), 600) end,
         attempts = attempts + 1, sent_at = case when p_ok then now() else sent_at end
   where organization_id = p_org and order_id = p_order and event_name = 'Purchase' and channel = 'manual' and status = 'pending';
  if not found then return; end if;
  update private.meta_datasets set last_ok_at = case when p_ok then now() else last_ok_at end,
         last_error = case when p_ok then null else left(nullif(p_reason, ''), 600) end, updated_at = now()
   where organization_id = p_org;
end $$;

-- ---------------------------------------------------------------------
-- O caminho automático nunca mexe no que foi enviado (ou está sendo enviado) à mão
-- ---------------------------------------------------------------------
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
   where public.ad_conversion_events.status <> 'sent' and public.ad_conversion_events.channel = 'automatic';
  select * into ev from public.ad_conversion_events where order_id = p_order and event_name = 'Purchase';
  if ev.status = 'sent' or ev.channel = 'manual' then return jsonb_build_object('skip', 'já enviado'); end if;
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
   where organization_id = p_org and order_id = p_order and event_name = 'Purchase' and status <> 'sent' and channel = 'automatic';
end $$;

create or replace function public.capi_retry_targets(p_limit integer default 50) returns table (organization_id uuid, order_id uuid)
language sql stable security definer set search_path = '' as $$
  select e.organization_id, e.order_id from public.ad_conversion_events e
   where e.status in ('pending', 'waiting', 'failed') and e.channel = 'automatic' and e.created_at > now() - interval '7 days' and e.attempts < 8
   order by e.updated_at limit least(greatest(p_limit, 1), 200);
$$;

-- O resumo do Tracking é do caminho automático; os envios à mão aparecem em Conexões
create or replace function public.capi_summary(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select jsonb_build_object(
      'sent', count(*) filter (where status = 'sent'),
      'sent_value_cents', coalesce(sum(value_cents) filter (where status = 'sent'), 0),
      'waiting', count(*) filter (where status in ('pending', 'waiting')),
      'failed', count(*) filter (where status = 'failed'),
      'last_reason', (select reason from public.ad_conversion_events x where x.organization_id = p_org and x.channel = 'automatic' and x.status in ('waiting', 'failed')
                       order by x.updated_at desc limit 1),
      'last_sent_at', max(sent_at))
    into r from public.ad_conversion_events where organization_id = p_org and channel = 'automatic' and created_at > now() - interval '30 days';
  return r || (select jsonb_build_object(
      'order_events', jsonb_build_object(
        'OrderShipped', count(*) filter (where event_name = 'OrderShipped' and status = 'sent'),
        'OrderDelivered', count(*) filter (where event_name = 'OrderDelivered' and status = 'sent'),
        'OrderCanceled', count(*) filter (where event_name = 'OrderCanceled' and status = 'sent'),
        'OrderReturned', count(*) filter (where event_name = 'OrderReturned' and status = 'sent')),
      'order_events_waiting', count(*) filter (where status in ('pending', 'waiting')),
      'order_events_failed', count(*) filter (where status = 'failed'))
    from public.ad_order_events where organization_id = p_org and created_at > now() - interval '30 days');
end $$;

revoke execute on function private.capi_manual_block(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.order_creatives(uuid), public.order_set_creative(uuid, uuid, text), public.meta_dataset_save(uuid, text, text, text), public.meta_dataset_remove(uuid),
  public.meta_dataset_status(uuid), public.capi_order_status(uuid, uuid), public.capi_manual_start(uuid, uuid, bigint) from public, anon;
grant execute on function public.order_creatives(uuid), public.order_set_creative(uuid, uuid, text), public.meta_dataset_save(uuid, text, text, text), public.meta_dataset_remove(uuid),
  public.meta_dataset_status(uuid), public.capi_order_status(uuid, uuid), public.capi_manual_start(uuid, uuid, bigint) to authenticated, service_role;
revoke execute on function public.capi_manual_prepare(uuid, uuid), public.capi_manual_result(uuid, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.capi_manual_prepare(uuid, uuid), public.capi_manual_result(uuid, uuid, boolean, text) to service_role;
