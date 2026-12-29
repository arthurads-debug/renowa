-- Vendas confirmadas vão sozinhas para o conjunto de dados do Facebook.
-- Antes só iam sozinhas as vendas com clique do anúncio (WhatsApp oficial); as outras dependiam de um botão em cada pedido.
-- Reserva o envio (channel 'manual' = pelo conjunto de dados, reconhecendo a pessoa pelo telefone) e devolve o que enviar agora.
-- capi_manual_block continua sendo a única regra de quem pode ir: confirmada, até 7 dias, com telefone, ainda não enviada.
create function public.capi_sale_targets(p_limit int default 10) returns table (organization_id uuid, order_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
declare r record; n int := 0; lim int := least(greatest(coalesce(p_limit, 10), 1), 50);
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  for r in
    select o.organization_id as org, o.id as oid, o.total_cents as cents
      from private.meta_datasets m
      join public.orders o on o.organization_id = m.organization_id
      left join public.ad_conversion_events e on e.order_id = o.id and e.event_name = 'Purchase'
     where o.commercial_status = 'confirmed' and o.confirmed_at > now() - interval '7 days' and o.total_cents > 0
       and (e.id is null
            or e.channel = 'automatic' and e.status <> 'sent'
            -- o servidor caiu no meio do envio: a Meta junta repetidos pelo event_id
            or e.channel = 'manual' and e.status = 'pending' and e.updated_at < now() - interval '5 minutes'
            -- falhou: tenta de novo com espera crescente; código de acesso trocado depois da falha tenta logo
            or e.channel = 'manual' and e.status = 'failed'
               and (e.attempts < 8 and e.updated_at < now() - make_interval(mins => 5 * e.attempts * e.attempts)
                    or m.last_error is null and m.last_ok_at is null and m.updated_at > e.updated_at))
     order by o.confirmed_at
       for update of o skip locked
  loop
    exit when n >= lim;
    continue when private.capi_manual_block(r.org, r.oid) is not null;
    insert into public.ad_conversion_events as ev (organization_id, order_id, value_cents, channel) values (r.org, r.oid, r.cents, 'manual')
    on conflict on constraint ad_conversion_events_order_id_event_name_key do update
      set channel = 'manual', status = 'pending', reason = null,
          value_cents = case when ev.channel = 'manual' then ev.value_cents else excluded.value_cents end;
    n := n + 1; organization_id := r.org; order_id := r.oid;
    return next;
  end loop;
end $$;
revoke execute on function public.capi_sale_targets(int) from public, anon, authenticated;
grant execute on function public.capi_sale_targets(int) to service_role;
