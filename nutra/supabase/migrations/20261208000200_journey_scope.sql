-- Linha do tempo do cliente: só os pedidos desta conversa (ou o pedido aberto).
-- Antes entravam todos os pedidos do mesmo cliente, misturando compras antigas com a jornada do anúncio.
create or replace function public.customer_journey(p_org uuid, p_conversation uuid, p_order uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  can_conv boolean := private.has_permission(p_org, 'conversations.read');
  can_orders boolean := private.has_permission(p_org, 'orders.read');
  conv uuid := p_conversation;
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
      -- pedidos desta conversa (ou o pedido aberto); os demais pedidos do cliente ficam no cartão Pedidos
      union all
      select x.created_at, 6, 'order_created', x.number::text, x.total_cents, x.id from public.orders x
       where can_orders and x.organization_id = p_org and ((c.id is not null and x.conversation_id = c.id) or x.id = p_order)
      union all
      select x.confirmed_at, 7, 'sale', x.number::text || '|' || split_part(coalesce(p.full_name, p.email, ''), ' ', 1), x.total_cents, x.id
        from public.orders x left join public.profiles p on p.id = x.seller_user_id
       where can_orders and x.confirmed_at is not null and x.organization_id = p_org
         and ((c.id is not null and x.conversation_id = c.id) or x.id = p_order)
      union all
      select coalesce(e.sent_at, e.updated_at), 8, 'meta_' || e.status, x.number::text || coalesce('|' || e.reason, ''), e.value_cents, x.id
        from public.ad_conversion_events e join public.orders x on x.organization_id = e.organization_id and x.id = e.order_id
       where can_orders and e.organization_id = p_org
         and ((c.id is not null and x.conversation_id = c.id) or x.id = p_order)
      union all
      select x.delivered_at, 9, 'delivered', x.number::text, null, x.id from public.orders x
       where can_orders and x.delivered_at is not null and x.organization_id = p_org
         and ((c.id is not null and x.conversation_id = c.id) or x.id = p_order)
      union all
      select x.received_at, 10, 'received', x.number::text, x.received_cents, x.id from public.orders x
       where can_orders and x.received_at is not null and x.organization_id = p_org
         and ((c.id is not null and x.conversation_id = c.id) or x.id = p_order)
      union all
      select x.canceled_at, 11, 'canceled', x.number::text, null, x.id from public.orders x
       where can_orders and x.canceled_at is not null and x.organization_id = p_org
         and ((c.id is not null and x.conversation_id = c.id) or x.id = p_order)
    ) e where e.at is not null)
  );
end $$;
revoke execute on function public.customer_journey(uuid, uuid, uuid) from public, anon;
grant execute on function public.customer_journey(uuid, uuid, uuid) to authenticated, service_role;
