-- Resumo técnico para a tela de Monitoramento (sem dados pessoais).
create or replace function public.monitoring_summary(org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(org, 'monitoring.read') then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'outbox_pending', (select count(*) from public.outbox_events where published_at is null and organization_id = org),
    'outbox_oldest_pending_seconds', (select extract(epoch from now() - min(occurred_at))::int from public.outbox_events where published_at is null and organization_id = org),
    'dead_letters', (select count(*) from public.dead_letter_events d join public.outbox_events o on o.id = d.event_id where o.organization_id = org),
    'workers', coalesce((select jsonb_agg(jsonb_build_object('worker_id', worker_id, 'kind', kind, 'last_seen_at', last_seen_at,
                         'stale', last_seen_at < now() - interval '2 minutes') order by kind, worker_id) from public.worker_heartbeats), '[]'::jsonb)
  );
end $$;
revoke execute on function public.monitoring_summary(uuid) from anon;
