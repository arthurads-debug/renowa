-- =====================================================================
-- Aviso de pedido confirmado que continua sem código de rastreio no segundo dia útil depois da venda.
-- Vale para empresa com a 123log ligada. Vai para a gestão e para quem vendeu, uma vez por pedido, das 9h às 20h.
-- A rotina de cada minuto chama public.tracking_watch().
-- =====================================================================
create table private.tracking_alerts (
  order_id uuid primary key references public.orders(id) on delete cascade,
  created_at timestamptz not null default now()
);
revoke all on private.tracking_alerts from public, anon, authenticated;

create or replace function public.tracking_watch(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; u uuid; why text; total int := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  for r in
    select o.id, o.organization_id, o.number, o.seller_user_id, s.status, s.message, s.sent_at, c.name as customer
      from public.orders o join private.log123_links l on l.organization_id = o.organization_id
      join public.organizations g on g.id = o.organization_id and not g.is_demo
      left join public.log123_shipments s on s.order_id = o.id
      left join public.customers c on c.id = o.customer_id
      cross join lateral (select private.org_tz(o.organization_id) as tz) z
     where o.commercial_status = 'confirmed' and o.tracking_code is null and o.logistics_status in ('awaiting_shipment', 'posted', 'in_transit')
       and o.confirmed_at between p_now - interval '30 days' and p_now
       and extract(hour from p_now at time zone z.tz) between 9 and 19
       -- dias úteis contados depois do dia da venda (sexta à noite só avisa na terça)
       and (select count(*) from generate_series((o.confirmed_at at time zone z.tz)::date + 1, (p_now at time zone z.tz)::date, interval '1 day') d
             where extract(isodow from d) < 6) >= 2
       and not exists (select 1 from private.tracking_alerts a where a.order_id = o.id)
     order by o.number limit 50
  loop
    insert into private.tracking_alerts (order_id) values (r.id) on conflict do nothing;
    if not found then continue; end if;
    why := case when r.status is null then 'ainda não foi enviado para a 123log'
                when r.status = 'sent' then coalesce(r.message, 'está na 123log, mas eles ainda não informaram o código')
                else coalesce(r.message, 'o envio para a 123log não terminou') end;
    for u in select r.seller_user_id where r.seller_user_id is not null
             union select m.user_id from public.memberships m where m.organization_id = r.organization_id and m.status = 'active' and m.role_key in ('owner', 'admin', 'manager') loop
      perform private.notify(r.organization_id, u, 'logistics.tracking', 'Pedido #' || r.number || ' sem código de rastreio',
        left(coalesce(nullif(trim(r.customer), ''), 'Cliente') || ' · ' || why, 300), '/pedidos/' || r.id);
      total := total + 1;
    end loop;
  end loop;
  return total;
end $$;
revoke execute on function public.tracking_watch(timestamptz) from public, anon, authenticated;
grant execute on function public.tracking_watch(timestamptz) to service_role;
