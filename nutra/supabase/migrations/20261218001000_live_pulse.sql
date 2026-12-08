-- =====================================================================
-- Pulso dos painéis ao vivo (Tempo real e modo TV): uma "impressão digital" barata do que muda nos números
-- (pedidos, conversas, mensagens, clientes, tarefas, negócios). A tela consulta a cada poucos segundos e só
-- recarrega os dados quando o pulso muda, então os gráficos se atualizam logo depois de cada venda.
-- =====================================================================

create or replace function public.live_pulse(p_org uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.has_permission(p_org, 'realtime.read') or private.has_permission(p_org, 'realtime.tv')) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  return concat_ws('|',
    (select max(updated_at)::text || ':' || count(*) from public.orders where organization_id = p_org),
    (select max(updated_at)::text from public.conversations where organization_id = p_org),
    (select max(id)::text from public.conversation_messages where organization_id = p_org),
    (select max(updated_at)::text || ':' || count(*) from public.customers where organization_id = p_org),
    (select max(updated_at)::text || ':' || count(*) from public.tasks where organization_id = p_org),
    (select max(updated_at)::text || ':' || count(*) from public.deals where organization_id = p_org));
end $$;
revoke execute on function public.live_pulse(uuid) from public, anon;
grant execute on function public.live_pulse(uuid) to authenticated, service_role;
