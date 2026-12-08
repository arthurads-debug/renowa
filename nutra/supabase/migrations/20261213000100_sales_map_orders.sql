-- =====================================================================
-- Mapa de vendas, um ponto por venda: o endereço de entrega de cada pedido vira um ponto na rua
-- (Nominatim/OpenStreetMap, no máximo 3 consultas por minuto para todo o sistema, resultado guardado).
-- Enquanto o endereço não é localizado, a venda aparece no ponto do CEP ou no centro da cidade (aproximado).
-- O cache guarda só um código do endereço (hash) e o ponto: nenhum texto de endereço sai dos pedidos.
-- =====================================================================

create table private.geo_address (
  key text primary key check (key ~ '^[0-9a-f]{32}$'),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  precision text check (precision in ('address', 'street')),
  attempts int not null default 0,
  last_error text check (last_error is null or length(last_error) <= 300),
  looked_up_at timestamptz not null default now(),
  check ((lat is null) = (lng is null)),
  check ((lat is null) = (precision is null))
);
create index geo_address_recent on private.geo_address (looked_up_at);
revoke all on private.geo_address from public, anon, authenticated;
grant all on private.geo_address to service_role;

-- Código do endereço: rua, número, CEP, cidade e UF normalizados. Mesmo endereço = mesma consulta.
create or replace function private.addr_key(a jsonb)
returns text language sql immutable set search_path = '' as $$
  select case when nullif(trim(a ->> 'street'), '') is null then null else
    md5(lower(regexp_replace(concat_ws('|', trim(a ->> 'street'), trim(a ->> 'number'), a ->> 'zip', trim(a ->> 'city'), upper(a ->> 'state')), '\s+', ' ', 'g')))
  end
$$;

-- ---------------------------------------------------------------------
-- Serviço: endereços de pedidos enviados ainda sem ponto. Organizações reais antes da demonstração.
-- Teto global: 3 consultas por minuto (a política do Nominatim pede no máximo 4 para rotinas periódicas).
-- Falha volta a ser tentada depois de 7 dias, no máximo 2 vezes.
-- ---------------------------------------------------------------------
create or replace function public.geo_address_pending(p_limit int default 3)
returns table (key text, street text, number text, zip text, city text, state text, ref_lat double precision, ref_lng double precision)
language plpgsql stable security definer set search_path = '' as $$
declare
  budget int;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  select greatest(0, 3 - count(*)) into budget from private.geo_address where looked_up_at > now() - interval '60 seconds';
  return query
    select q.key, q.street, q.number, q.zip, q.city, q.state, z.lat, z.lng from (
      select distinct on (private.addr_key(o.shipping_address))
             private.addr_key(o.shipping_address) as key,
             trim(o.shipping_address ->> 'street') as street, nullif(trim(o.shipping_address ->> 'number'), '') as number,
             o.shipping_address ->> 'zip' as zip, trim(o.shipping_address ->> 'city') as city, upper(o.shipping_address ->> 'state') as state,
             org.is_demo, o.confirmed_at
        from public.orders o join public.organizations org on org.id = o.organization_id
       where o.commercial_status = 'confirmed' and o.shipping_address is not null and o.logistics_status <> 'awaiting_shipment'
         and o.confirmed_at > now() - interval '400 days'
         and private.addr_key(o.shipping_address) is not null
       order by private.addr_key(o.shipping_address), o.confirmed_at desc
    ) q
    left join private.geo_address g on g.key = q.key
    left join private.geo_zip z on z.zip = q.zip
    where g.key is null or (g.lat is null and g.attempts < 2 and g.looked_up_at < now() - interval '7 days')
    order by q.is_demo, q.confirmed_at desc nulls last
    limit least(greatest(coalesce(p_limit, 3), 0), budget);
end $$;

create or replace function public.geo_address_save(p_key text, p_lat double precision, p_lng double precision, p_precision text, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  insert into private.geo_address (key, lat, lng, precision, attempts, last_error)
  values (p_key, p_lat, p_lng, case when p_lat is null then null else p_precision end, 1, left(p_error, 300))
  on conflict (key) do update set lat = excluded.lat, lng = excluded.lng, precision = excluded.precision,
    attempts = private.geo_address.attempts + 1, last_error = excluded.last_error, looked_up_at = now();
end $$;

revoke execute on function public.geo_address_pending(int), public.geo_address_save(text, double precision, double precision, text, text) from public, anon, authenticated;
grant execute on function public.geo_address_pending(int), public.geo_address_save(text, double precision, double precision, text, text) to service_role;

-- ---------------------------------------------------------------------
-- Vendas do mapa, uma por pedido enviado no período (as 5.000 mais recentes).
-- Relatórios: ponto, situação e valores. Nome do cliente só com customers.read; endereço só com customers.pii.
-- ---------------------------------------------------------------------
create or replace function public.sales_map_orders(p_org uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  tz text := private.org_tz(p_org);
  can_name boolean := private.has_permission(p_org, 'customers.read');
  can_addr boolean := private.has_permission(p_org, 'customers.pii');
begin
  if not private.has_permission(p_org, 'reports.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'período inválido' using errcode = '22023'; end if;
  return (
    select coalesce(jsonb_agg(x.j order by x.at desc), '[]'::jsonb) from (
      select o.confirmed_at as at, jsonb_build_object(
        'id', o.id, 'number', o.number,
        'cat', case when o.financial_status in ('frustrated', 'refunded') or o.logistics_status in ('returning', 'returned') then 'frustrated'
                    when o.logistics_status = 'delivered' then 'delivered' else 'transit' end,
        'logistics', o.logistics_status, 'financial', o.financial_status,
        'total_cents', o.total_cents, 'received_cents', o.received_cents, 'confirmed_at', o.confirmed_at,
        'city', coalesce(nullif(trim(a ->> 'city'), ''), '—'), 'state', coalesce(nullif(upper(a ->> 'state'), ''), '—'),
        'lat', round(coalesce(ga.lat, z.lat)::numeric, 6), 'lng', round(coalesce(ga.lng, z.lng)::numeric, 6),
        'precision', coalesce(ga.precision, z.precision),
        'customer', case when can_name then c.name end,
        'address', case when can_addr then concat_ws(', ',
            nullif(concat_ws(' ', nullif(trim(a ->> 'street'), ''), nullif(trim(a ->> 'number'), '')), ''),
            nullif(trim(a ->> 'complement'), ''), nullif(trim(a ->> 'district'), ''),
            nullif(concat_ws('/', nullif(trim(a ->> 'city'), ''), nullif(upper(a ->> 'state'), '')), ''),
            case when (a ->> 'zip') ~ '^[0-9]{8}$' then 'CEP ' || substr(a ->> 'zip', 1, 5) || '-' || substr(a ->> 'zip', 6) end) end
      ) as j
        from public.orders o
        cross join lateral (select o.shipping_address as a) s
        join public.customers c on c.id = o.customer_id
        left join private.geo_address ga on ga.key = private.addr_key(a) and ga.lat is not null
        left join private.geo_zip z on z.zip = a ->> 'zip' and z.lat is not null
       where o.organization_id = p_org and o.commercial_status = 'confirmed' and a is not null
         and o.logistics_status <> 'awaiting_shipment'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
         and coalesce(ga.lat, z.lat) is not null
       order by o.confirmed_at desc
       limit 5000
    ) x
  );
end $$;
revoke execute on function public.sales_map_orders(uuid, date, date) from public, anon;
grant execute on function public.sales_map_orders(uuid, date, date) to authenticated, service_role;
