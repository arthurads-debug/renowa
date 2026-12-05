-- Fluxo do funil em tempo real (painel "Tempo real"): quantos estão em cada etapa agora
-- e quantos entraram hoje / na última hora. Só leitura, por permissão realtime.read.
create or replace function public.flow_snapshot(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  tz text := private.org_tz(p_org);
  day_start timestamptz := date_trunc('day', now() at time zone tz) at time zone tz;
  hr timestamptz := now() - interval '1 hour';
begin
  if not private.has_permission(p_org, 'realtime.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return jsonb_build_object(
    'generated_at', now(),
    'leads', (select jsonb_build_object('today', count(*), 'hour', count(*) filter (where created_at > hr))
                from public.conversations where organization_id = p_org and created_at >= day_start),
    'customers', (select jsonb_build_object('today', count(*), 'hour', count(*) filter (where created_at > hr))
                from public.customers where organization_id = p_org and created_at >= day_start),
    'conversations', (select jsonb_build_object('now', count(*), 'unread', count(*) filter (where unread_count > 0),
                                                'hour', count(*) filter (where last_inbound_at > hr))
                from public.conversations where organization_id = p_org and status <> 'closed'),
    'tasks', (select jsonb_build_object('today', count(*), 'late', count(*) filter (where due_at < now()))
                from public.tasks where organization_id = p_org and status = 'open' and due_at < day_start + interval '1 day'),
    'deals', (select jsonb_build_object('now', count(*), 'cents', coalesce(sum(value_cents), 0), 'hour', count(*) filter (where created_at > hr))
                from public.deals where organization_id = p_org and status = 'open'),
    'won', (select jsonb_build_object('today', count(*), 'hour', count(*) filter (where closed_at > hr))
                from public.deals where organization_id = p_org and status = 'won' and closed_at >= day_start),
    'drafts', (select jsonb_build_object('now', count(*), 'hour', count(*) filter (where created_at > hr))
                from public.orders where organization_id = p_org and commercial_status = 'draft'),
    'confirmed', (select jsonb_build_object('today', count(*), 'cents', coalesce(sum(total_cents), 0), 'hour', count(*) filter (where confirmed_at > hr))
                from public.orders where organization_id = p_org and commercial_status = 'confirmed' and confirmed_at >= day_start),
    'to_ship', (select jsonb_build_object('now', count(*))
                from public.orders where organization_id = p_org and commercial_status = 'confirmed' and logistics_status = 'awaiting_shipment'),
    'in_transit', (select jsonb_build_object('now', count(*))
                from public.orders where organization_id = p_org and commercial_status = 'confirmed'
                 and logistics_status in ('posted', 'in_transit', 'out_for_delivery', 'awaiting_pickup')),
    'delivered', (select jsonb_build_object('today', count(*), 'hour', count(*) filter (where delivered_at > hr))
                from public.orders where organization_id = p_org and delivered_at >= day_start),
    'received', (select jsonb_build_object('today', count(*), 'cents', coalesce(sum(received_cents), 0), 'hour', count(*) filter (where received_at > hr))
                from public.orders where organization_id = p_org and received_at >= day_start)
  );
end $$;

revoke execute on function public.flow_snapshot(uuid) from public, anon;
grant execute on function public.flow_snapshot(uuid) to authenticated, service_role;
