-- =====================================================================
-- Fluxo ao vivo com as etapas que a operação usa, e espera de quem termina o funil.
-- Regra (28/12/2026): terminou o funil e ninguém da equipe falou depois = esperando, tenha a pessoa escrito ou não.
-- A espera conta da última mensagem do funil. Uma regra só, usada pelas telas e por estas contas.
-- =====================================================================
create or replace function private.zive_stage(c public.conversations) returns text
language sql stable set search_path = '' as $$
  select case when c.source = 'zivechatz' and c.funnel_ended_at is not null and c.last_message_at > now() - interval '24 hours'
                and not private.conv_sold(c.organization_id, c.id, c.customer_id, c.funnel_ended_at)
              then case when c.attended_at is not null then 'attending' else 'waiting' end end
$$;
revoke execute on function private.zive_stage(public.conversations) from public, anon;
grant execute on function private.zive_stage(public.conversations) to authenticated, service_role;

create or replace function public.flow_snapshot(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  tz text := private.org_tz(p_org);
  day_start timestamptz := date_trunc('day', now() at time zone tz) at time zone tz;
  hr timestamptz := now() - interval '1 hour';
begin
  if not private.has_permission(p_org, 'realtime.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (
    with
    -- conversas da ZiveChatz que passaram pelo funil
    z as (select c.funnel_ended_at, c.attended_at, c.last_inbound_at, c.last_message_at, private.zive_stage(c) as stage
            from public.conversations c where c.organization_id = p_org and c.source = 'zivechatz' and c.funnel_ended_at is not null and c.last_message_at > now() - interval '24 hours'),
    -- funil do próprio Nutra: último de cada conversa aberta
    f as (select c.id, c.unread_count, c.last_inbound_at, r.status, r.started_at, r.finished_at,
                 r.status = 'handed_off' and not exists (select 1 from public.conversation_messages m where m.conversation_id = c.id and m.direction = 'out'
                                                           and m.author_user_id is not null and m.occurred_at >= r.finished_at) as waiting
            from public.conversations c
            left join lateral (select x.status, x.started_at, x.finished_at from public.funnel_runs x where x.conversation_id = c.id order by x.started_at desc limit 1) r on true
           where c.organization_id = p_org and c.status <> 'closed'),
    w as (select funnel_ended_at as since, last_inbound_at > funnel_ended_at as replied from z where stage = 'waiting'
          union all select finished_at, last_inbound_at > finished_at from f where waiting),
    -- chegaram nas últimas 24 h, ainda recebem as mensagens automáticas e não chegaram ao fim
    i as (select c.created_at as at from public.conversations c join private.zive_links l on l.organization_id = c.organization_id and l.funnel_end is not null
           where c.organization_id = p_org and c.source = 'zivechatz' and c.funnel_ended_at is null and c.created_at > now() - interval '24 hours'
             and not private.conv_sold(c.organization_id, c.id, c.customer_id, c.created_at)
          union all select started_at from f where status in ('running', 'waiting_reply', 'waiting_time')),
    -- atendimento de quem terminou o funil hoje
    s as (select extract(epoch from attended_at - funnel_ended_at) as secs from z where funnel_ended_at >= day_start)
    select jsonb_build_object(
      'generated_at', now(),
      'leads', (select jsonb_build_object('today', count(*), 'hour', count(*) filter (where created_at > hr)) from public.conversations where organization_id = p_org and created_at >= day_start),
      'in_funnel', (select jsonb_build_object('now', count(*), 'hour', count(*) filter (where at > hr)) from i),
      'waiting', (select jsonb_build_object('now', count(*), 'hour', count(*) filter (where since > hr), 'extra', count(*) filter (where replied), 'oldest', min(since)) from w),
      'attending', (select jsonb_build_object('now', count(*), 'hour', count(*) filter (where recent), 'extra', count(*) filter (where client_waits)) from (
          select attended_at > hr as recent, coalesce(last_inbound_at >= last_message_at, false) as client_waits from z where stage = 'attending'
          union all select last_inbound_at > hr, unread_count > 0 from f where not coalesce(waiting, false) and status is distinct from 'running' and status is distinct from 'waiting_reply' and status is distinct from 'waiting_time') a),
      'confirmed', (select jsonb_build_object('today', count(*), 'cents', coalesce(sum(total_cents), 0), 'hour', count(*) filter (where confirmed_at > hr))
                      from public.orders where organization_id = p_org and commercial_status = 'confirmed' and confirmed_at >= day_start),
      'to_ship', (select jsonb_build_object('now', count(*)) from public.orders where organization_id = p_org and commercial_status = 'confirmed' and logistics_status = 'awaiting_shipment'),
      'in_transit', (select jsonb_build_object('now', count(*)) from public.orders where organization_id = p_org and commercial_status = 'confirmed'
                      and logistics_status in ('posted', 'in_transit', 'out_for_delivery', 'awaiting_pickup')),
      'delivered', (select jsonb_build_object('today', count(*), 'hour', count(*) filter (where delivered_at > hr)) from public.orders where organization_id = p_org and delivered_at >= day_start),
      'received', (select jsonb_build_object('today', count(*), 'cents', coalesce(sum(received_cents), 0), 'hour', count(*) filter (where received_at > hr))
                     from public.orders where organization_id = p_org and received_at >= day_start),
      -- na hora = até 1 minuto (a ZiveChatz é lida de minuto em minuto)
      'speed', (select jsonb_build_object('finished', count(*), 'attended', count(secs), 'on_time', count(*) filter (where secs <= 60), 'median', percentile_cont(0.5) within group (order by secs)) from s)
    ));
end $$;
revoke execute on function public.flow_snapshot(uuid) from public, anon;
grant execute on function public.flow_snapshot(uuid) to authenticated, service_role;
