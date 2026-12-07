-- Jornada do cliente: anúncio → funil → atendente → venda → Meta, ao vivo e por cliente.
-- Só leitura: junta o que já é gravado (conversa com o anúncio de origem, execuções do funil, mensagens, pedidos, compras enviadas à Meta).
-- Atribuição: primeiro toque. A conversa guarda o primeiro anúncio que trouxe o contato; o pedido criado nela herda a origem.

-- ---------------------------------------------------------------------
-- Origem legível de uma conversa: nome do anúncio (criativo), conjunto e campanha importados da Meta,
-- senão a campanha do Nutra (código #ABC ou escolhida pela atendente).
-- ---------------------------------------------------------------------
create or replace function private.journey_origin(p_org uuid, p_ad text, p_headline text, p_campaign uuid, p_attribution text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when p_ad is null and p_campaign is null then null else jsonb_build_object(
    'ad_id', p_ad,
    'ad_name', a.name,
    'adset', a.adset_name,
    'platform_campaign', a.campaign_name,
    'campaign', cp.name,
    'headline', p_headline,
    'attribution', p_attribution) end
  from (select 1) one
  left join lateral (
    select x.name, x.adset_name, pc.name as campaign_name
      from public.ad_platform_ads x join public.ad_platform_campaigns pc on pc.id = x.platform_campaign_id
     where p_ad is not null and x.organization_id = p_org and x.external_id = p_ad
     order by x.updated_at desc limit 1) a on true
  left join public.campaigns cp on cp.organization_id = p_org and cp.id = p_campaign
$$;
revoke execute on function private.journey_origin(uuid, text, text, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Painel Tempo real: quem está no funil, quem espera a atendente, criativos do dia e o que acabou de acontecer.
-- ---------------------------------------------------------------------
create or replace function public.journey_live(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  tz text := private.org_tz(p_org);
  today date := (now() at time zone tz)::date;
  since timestamptz := now() - interval '24 hours';
  pii boolean := private.has_permission(p_org, 'conversations.read');   -- sem acesso a atendimentos (ex.: analista): sem nome do cliente
begin
  if not private.has_permission(p_org, 'realtime.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (
    with
    conv_today as (
      select c.* from public.conversations c
       where c.organization_id = p_org and c.channel = 'whatsapp' and (c.created_at at time zone tz)::date = today
    ),
    sales_today as (
      select o.*, c.ad_source_id, c.ad_headline, coalesce(o.campaign_id, c.campaign_id) as camp
        from public.orders o left join public.conversations c on c.organization_id = o.organization_id and c.id = o.conversation_id
       where o.organization_id = p_org and o.commercial_status = 'confirmed' and (o.confirmed_at at time zone tz)::date = today
    ),
    waiting as (
      -- funil terminou passando para a atendente e ninguém da equipe respondeu depois disso
      select distinct on (r.conversation_id) r.conversation_id, r.finished_at
        from public.funnel_runs r join public.conversations c on c.id = r.conversation_id
       where r.organization_id = p_org and r.status = 'handed_off' and c.status <> 'closed'
         and not exists (select 1 from public.conversation_messages m
                          where m.conversation_id = r.conversation_id and m.direction = 'out' and m.author_user_id is not null
                            and m.occurred_at >= r.finished_at)
         and not exists (select 1 from public.funnel_runs r2 where r2.conversation_id = r.conversation_id and r2.started_at > r.started_at)
       order by r.conversation_id, r.finished_at desc
    ),
    keyed as (
      select coalesce(c.ad_source_id, 'c:' || c.campaign_id::text) as k, c.ad_source_id, c.ad_headline, c.campaign_id as camp,
             1 as contacts, 0 as orders, 0::bigint as cents
        from conv_today c where c.ad_source_id is not null or c.campaign_id is not null
      union all
      select coalesce(s.ad_source_id, 'c:' || s.camp::text), s.ad_source_id, s.ad_headline, s.camp, 0, 1, s.total_cents
        from sales_today s where s.ad_source_id is not null or s.camp is not null
    ),
    creatives as (
      select k, max(ad_source_id) as ad_id, max(ad_headline) as headline, (array_agg(camp) filter (where camp is not null))[1] as camp,
             sum(contacts)::int as contacts, sum(orders)::int as orders, sum(cents)::bigint as cents
        from keyed group by k
    ),
    feed as (
      (select c.created_at as at, 'contact' as kind, c.id as conversation_id, null::uuid as order_id,
              split_part(coalesce(nullif(trim(c.contact_name), ''), 'Contato'), ' ', 1) as who, null::text as text, null::bigint as cents,
              private.journey_origin(p_org, c.ad_source_id, c.ad_headline, c.campaign_id, c.attribution) as origin
         from public.conversations c where c.organization_id = p_org and c.created_at >= since order by c.created_at desc limit 40)
      union all
      (select s.created_at, 'answer', r.conversation_id, null, split_part(coalesce(nullif(trim(c.contact_name), ''), 'Contato'), ' ', 1),
              s.detail, null, null
         from public.funnel_run_steps s join public.funnel_runs r on r.id = s.run_id join public.conversations c on c.id = r.conversation_id
        where s.organization_id = p_org and s.kind = 'answer' and s.created_at >= since order by s.created_at desc limit 40)
      union all
      (select r.started_at, 'funnel', r.conversation_id, null, split_part(coalesce(nullif(trim(c.contact_name), ''), 'Contato'), ' ', 1),
              f.name, null, null
         from public.funnel_runs r join public.conversations c on c.id = r.conversation_id join public.funnels f on f.id = r.funnel_id
        where r.organization_id = p_org and r.started_at >= since order by r.started_at desc limit 40)
      union all
      (select r.finished_at, 'handoff', r.conversation_id, null, split_part(coalesce(nullif(trim(c.contact_name), ''), 'Contato'), ' ', 1),
              split_part(coalesce(p.full_name, p.email, ''), ' ', 1), null, null
         from public.funnel_runs r join public.conversations c on c.id = r.conversation_id left join public.profiles p on p.id = c.assignee_user_id
        where r.organization_id = p_org and r.status = 'handed_off' and r.finished_at >= since order by r.finished_at desc limit 40)
      union all
      (select m.occurred_at, 'attendant', m.conversation_id, null, split_part(coalesce(nullif(trim(c.contact_name), ''), 'Contato'), ' ', 1),
              split_part(coalesce(p.full_name, p.email, ''), ' ', 1), null, null
         from public.conversation_messages m join public.conversations c on c.id = m.conversation_id left join public.profiles p on p.id = m.author_user_id
        where m.organization_id = p_org and m.direction = 'out' and m.author_user_id is not null and m.occurred_at >= since
          and not exists (select 1 from public.conversation_messages m0 where m0.conversation_id = m.conversation_id and m0.direction = 'out'
                            and m0.author_user_id is not null and (m0.occurred_at, m0.id) < (m.occurred_at, m.id))
        order by m.occurred_at desc limit 40)
      union all
      (select o.confirmed_at, 'sale', o.conversation_id, o.id, split_part(coalesce(nullif(trim(cu.name), ''), 'Cliente'), ' ', 1),
              split_part(coalesce(p.full_name, p.email, ''), ' ', 1) || '|' || o.number::text, o.total_cents,
              private.journey_origin(p_org, c.ad_source_id, c.ad_headline, coalesce(o.campaign_id, c.campaign_id), coalesce(o.attribution, c.attribution))
         from public.orders o left join public.conversations c on c.organization_id = o.organization_id and c.id = o.conversation_id
         left join public.customers cu on cu.organization_id = o.organization_id and cu.id = o.customer_id
         left join public.profiles p on p.id = o.seller_user_id
        where o.organization_id = p_org and o.commercial_status = 'confirmed' and o.confirmed_at >= since order by o.confirmed_at desc limit 40)
      union all
      (select coalesce(e.sent_at, e.updated_at), 'meta', o.conversation_id, o.id, null, o.number::text, e.value_cents, null
         from public.ad_conversion_events e join public.orders o on o.organization_id = e.organization_id and o.id = e.order_id
        where e.organization_id = p_org and e.status = 'sent' and e.sent_at >= since order by e.sent_at desc limit 40)
    )
    select jsonb_build_object(
      'generated_at', now(),
      'in_funnel', (select count(*) from public.funnel_runs r where r.organization_id = p_org and r.status in ('running', 'waiting_reply', 'waiting_time')),
      'waiting_attendant', (select count(*) from waiting),
      'waiting_oldest', (select min(finished_at) from waiting),
      'contacts_today', (select count(*) from conv_today),
      'contacts_today_ad', (select count(*) from conv_today where ad_source_id is not null or campaign_id is not null),
      'sales_today', (select count(*) from sales_today),
      'sales_today_cents', (select coalesce(sum(total_cents), 0) from sales_today),
      'sales_today_ad', (select count(*) from sales_today where ad_source_id is not null or camp is not null),
      'sales_today_ad_cents', (select coalesce(sum(total_cents), 0) from sales_today where ad_source_id is not null or camp is not null),
      'creatives', (select coalesce(jsonb_agg(jsonb_build_object('contacts', x.contacts, 'orders', x.orders, 'cents', x.cents,
                       'origin', private.journey_origin(p_org, x.ad_id, x.headline, x.camp, null)) order by x.cents desc, x.contacts desc), '[]'::jsonb)
                      from (select * from creatives order by cents desc, contacts desc limit 8) x),
      'feed', (select coalesce(jsonb_agg(jsonb_build_object('at', f.at, 'kind', f.kind, 'conversation_id', f.conversation_id, 'order_id', f.order_id,
                   'who', case when pii then f.who end, 'text', f.text, 'cents', f.cents, 'origin', f.origin) order by f.at desc), '[]'::jsonb)
                 from (select * from feed where at is not null order by at desc limit 30) f)
    ));
end $$;
revoke execute on function public.journey_live(uuid) from public, anon;
grant execute on function public.journey_live(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Linha do tempo de um cliente (pela conversa ou pelo pedido): cada etapa com hora.
-- Mostra a parte da conversa a quem lê atendimentos e a parte dos pedidos a quem lê pedidos.
-- ---------------------------------------------------------------------
create or replace function public.customer_journey(p_org uuid, p_conversation uuid, p_order uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  can_conv boolean := private.has_permission(p_org, 'conversations.read');
  can_orders boolean := private.has_permission(p_org, 'orders.read');
  conv uuid := p_conversation;
  cust uuid;
  c public.conversations;
  o public.orders;
begin
  if not (can_conv or can_orders) then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_order is not null then
    select * into o from public.orders where organization_id = p_org and id = p_order;
    if o.id is null then return null; end if;
    if not can_orders then raise exception 'sem permissão' using errcode = '42501'; end if;
    conv := coalesce(conv, o.conversation_id);
  end if;
  if conv is not null then
    select * into c from public.conversations where organization_id = p_org and id = conv;
    if c.id is null and p_order is null then return null; end if;
    if c.id is not null and not can_conv and p_order is null then raise exception 'sem permissão' using errcode = '42501'; end if;
  end if;
  cust := coalesce(c.customer_id, o.customer_id);
  return jsonb_build_object(
    'origin', case when c.id is not null then private.journey_origin(p_org, c.ad_source_id, c.ad_headline, coalesce(c.campaign_id, o.campaign_id), c.attribution)
                   when o.id is not null then private.journey_origin(p_org, null, null, o.campaign_id, o.attribution) end,
    'ctwa', c.ad_ctwa_clid is not null,
    'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'text', e.text, 'cents', e.cents, 'order_id', e.order_id) order by e.at, e.ord), '[]'::jsonb) from (
      -- conversa
      select c.created_at as at, 1 as ord, 'contact' as kind,
             case when c.ad_source_id is not null then 'Chamou no WhatsApp pelo anúncio' else 'Chamou no WhatsApp' end as text, null::bigint as cents, null::uuid as order_id
        where c.id is not null and can_conv
      union all
      select r.started_at, 2, 'funnel', f.name, null, null
        from public.funnel_runs r join public.funnels f on f.id = r.funnel_id
       where can_conv and c.id is not null and r.conversation_id = c.id
      union all
      select s.created_at, 3, case s.kind when 'answer' then (case when s.status = 'done' then 'answer' else 'no_answer' end) else s.kind end, s.detail, null, null
        from public.funnel_run_steps s join public.funnel_runs r on r.id = s.run_id
       where can_conv and c.id is not null and r.conversation_id = c.id and s.kind in ('answer', 'handoff', 'end', 'stop')
      union all
      select r.finished_at, 4, 'funnel_' || r.status, r.detail, null, null
        from public.funnel_runs r
       where can_conv and c.id is not null and r.conversation_id = c.id and r.status in ('stopped', 'failed') and r.finished_at is not null
      union all
      select m.occurred_at, 5, 'attendant', split_part(coalesce(p.full_name, p.email, ''), ' ', 1), null, null
        from (select * from public.conversation_messages m
               where can_conv and c.id is not null and m.conversation_id = c.id and m.direction = 'out' and m.author_user_id is not null
               order by m.occurred_at, m.id limit 1) m
        left join public.profiles p on p.id = m.author_user_id
      -- pedidos do cliente (desta conversa ou do mesmo cliente)
      union all
      select x.created_at, 6, 'order_created', x.number::text, x.total_cents, x.id from public.orders x
       where can_orders and x.organization_id = p_org and ((c.id is not null and x.conversation_id = c.id) or (cust is not null and x.customer_id = cust) or x.id = p_order)
      union all
      select x.confirmed_at, 7, 'sale', x.number::text || '|' || split_part(coalesce(p.full_name, p.email, ''), ' ', 1), x.total_cents, x.id
        from public.orders x left join public.profiles p on p.id = x.seller_user_id
       where can_orders and x.confirmed_at is not null and x.organization_id = p_org
         and ((c.id is not null and x.conversation_id = c.id) or (cust is not null and x.customer_id = cust) or x.id = p_order)
      union all
      select coalesce(e.sent_at, e.updated_at), 8, 'meta_' || e.status, x.number::text || coalesce('|' || e.reason, ''), e.value_cents, x.id
        from public.ad_conversion_events e join public.orders x on x.organization_id = e.organization_id and x.id = e.order_id
       where can_orders and e.organization_id = p_org
         and ((c.id is not null and x.conversation_id = c.id) or (cust is not null and x.customer_id = cust) or x.id = p_order)
      union all
      select x.delivered_at, 9, 'delivered', x.number::text, null, x.id from public.orders x
       where can_orders and x.delivered_at is not null and x.organization_id = p_org
         and ((c.id is not null and x.conversation_id = c.id) or (cust is not null and x.customer_id = cust) or x.id = p_order)
      union all
      select x.received_at, 10, 'received', x.number::text, x.received_cents, x.id from public.orders x
       where can_orders and x.received_at is not null and x.organization_id = p_org
         and ((c.id is not null and x.conversation_id = c.id) or (cust is not null and x.customer_id = cust) or x.id = p_order)
      union all
      select x.canceled_at, 11, 'canceled', x.number::text, null, x.id from public.orders x
       where can_orders and x.canceled_at is not null and x.organization_id = p_org
         and ((c.id is not null and x.conversation_id = c.id) or (cust is not null and x.customer_id = cust) or x.id = p_order)
    ) e where e.at is not null)
  );
end $$;
revoke execute on function public.customer_journey(uuid, uuid, uuid) from public, anon;
grant execute on function public.customer_journey(uuid, uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Funil: quantos chegaram em cada passo e quantos escolheram cada botão (para ver onde os leads param).
-- ---------------------------------------------------------------------
create or replace function public.funnel_step_stats(p_org uuid, p_funnel uuid, p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare since timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365)));
begin
  if not private.has_permission(p_org, 'automations.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return jsonb_build_object(
    'days', greatest(1, least(coalesce(p_days, 30), 365)),
    'started', (select count(*) from public.funnel_runs r where r.organization_id = p_org and r.funnel_id = p_funnel and r.started_at >= since),
    'nodes', (select coalesce(jsonb_object_agg(node, reached), '{}'::jsonb) from (
      select s.node, count(distinct s.run_id) as reached
        from public.funnel_run_steps s join public.funnel_runs r on r.id = s.run_id
       where r.organization_id = p_org and r.funnel_id = p_funnel and r.started_at >= since
       group by s.node) n),
    'answers', (select coalesce(jsonb_object_agg(node || '|' || detail, total), '{}'::jsonb) from (
      select s.node, s.detail, count(distinct s.run_id) as total
        from public.funnel_run_steps s join public.funnel_runs r on r.id = s.run_id
       where r.organization_id = p_org and r.funnel_id = p_funnel and r.started_at >= since
         and s.kind = 'answer' and s.status = 'done' and s.detail is not null
       group by s.node, s.detail) a)
  );
end $$;
revoke execute on function public.funnel_step_stats(uuid, uuid, integer) from public, anon;
grant execute on function public.funnel_step_stats(uuid, uuid, integer) to authenticated, service_role;
