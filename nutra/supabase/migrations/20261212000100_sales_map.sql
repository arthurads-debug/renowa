-- =====================================================================
-- Mapa de vendas: onde estão os clientes que recebem (ou não pagam) os pedidos.
-- O CEP do endereço de entrega do pedido vira coordenada (cache global, sem dado pessoal: só CEP → ponto),
-- preenchido fora das transações pela rotina do outbox (BrasilAPI → IBGE; ViaCEP de reserva).
-- =====================================================================

-- Município (código IBGE) → centroide oficial do IBGE.
create table private.geo_city (
  ibge_code text primary key check (ibge_code ~ '^[0-9]{7}$'),
  name text not null check (length(name) between 1 and 120),
  state text not null check (state ~ '^[A-Z]{2}$'),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  looked_up_at timestamptz not null default now()
);

-- CEP → ponto. precision: 'cep' (ponto do endereço) ou 'city' (centro da cidade).
create table private.geo_zip (
  zip text primary key check (zip ~ '^[0-9]{8}$'),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  precision text check (precision in ('cep', 'city')),
  ibge_code text check (ibge_code is null or ibge_code ~ '^[0-9]{7}$'),
  source text check (source is null or length(source) <= 40),
  attempts int not null default 0,
  last_error text check (last_error is null or length(last_error) <= 300),
  looked_up_at timestamptz not null default now(),
  check ((lat is null) = (lng is null))
);
revoke all on private.geo_city, private.geo_zip from public, anon, authenticated;
grant all on private.geo_city, private.geo_zip to service_role;

create index orders_ship_zip on public.orders ((shipping_address ->> 'zip')) where shipping_address is not null;

-- ---------------------------------------------------------------------
-- Serviço: CEPs de pedidos enviados ainda sem ponto (novas tentativas espaçadas, no máximo 6).
-- ---------------------------------------------------------------------
create or replace function public.geo_pending(p_limit int default 20)
returns table (zip text, city text, state text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query
    select distinct on (z.zip) z.zip, z.city, z.state from (
      select o.shipping_address ->> 'zip' as zip, o.shipping_address ->> 'city' as city, o.shipping_address ->> 'state' as state, o.confirmed_at
        from public.orders o
       where o.commercial_status = 'confirmed' and o.shipping_address is not null
         and (o.shipping_address ->> 'zip') ~ '^[0-9]{8}$'
    ) z
    left join private.geo_zip g on g.zip = z.zip
    where g.zip is null
       or (g.lat is null and g.attempts < 6 and g.looked_up_at < now() - make_interval(hours => power(2, g.attempts)::int))
    order by z.zip, z.confirmed_at desc nulls last
    limit least(greatest(coalesce(p_limit, 20), 1), 100);
end $$;

create or replace function public.geo_city_get(p_code text)
returns table (lat double precision, lng double precision)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query select c.lat, c.lng from private.geo_city c where c.ibge_code = p_code;
end $$;

create or replace function public.geo_city_save(p_code text, p_name text, p_state text, p_lat double precision, p_lng double precision)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  insert into private.geo_city (ibge_code, name, state, lat, lng) values (p_code, left(p_name, 120), upper(p_state), p_lat, p_lng)
  on conflict (ibge_code) do update set name = excluded.name, state = excluded.state, lat = excluded.lat, lng = excluded.lng, looked_up_at = now();
end $$;

-- Grava o resultado de um CEP: com ponto (lat/lng) ou a falha (lat nulo, conta a tentativa).
create or replace function public.geo_zip_save(p_zip text, p_lat double precision, p_lng double precision, p_precision text,
  p_ibge text, p_source text, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  insert into private.geo_zip (zip, lat, lng, precision, ibge_code, source, attempts, last_error)
  values (p_zip, p_lat, p_lng, case when p_lat is null then null else p_precision end, p_ibge, p_source, 1, left(p_error, 300))
  on conflict (zip) do update set lat = excluded.lat, lng = excluded.lng, precision = excluded.precision,
    ibge_code = coalesce(excluded.ibge_code, private.geo_zip.ibge_code), source = excluded.source,
    attempts = private.geo_zip.attempts + 1, last_error = excluded.last_error, looked_up_at = now();
end $$;

revoke execute on function public.geo_pending(int), public.geo_city_get(text), public.geo_city_save(text, text, text, double precision, double precision),
  public.geo_zip_save(text, double precision, double precision, text, text, text, text) from public, anon, authenticated;
grant execute on function public.geo_pending(int), public.geo_city_get(text), public.geo_city_save(text, text, text, double precision, double precision),
  public.geo_zip_save(text, double precision, double precision, text, text, text, text) to service_role;

-- ---------------------------------------------------------------------
-- Mapa: pedidos enviados no período, agrupados por ponto, com a situação de cada um.
--   entregue  = entregue e não frustrado
--   a caminho = postado, em trânsito, saiu para entrega, aguardando retirada ou ocorrência
--   frustrado = financeiro frustrado/estornado, ou devolvendo/devolvido
-- Só números agregados por local (cidade ou CEP): nenhum nome, rua ou número de cliente.
-- ---------------------------------------------------------------------
create or replace function public.sales_map(p_org uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  tz text := private.org_tz(p_org);
begin
  if not private.has_permission(p_org, 'reports.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'período inválido' using errcode = '22023'; end if;
  return (
    with base as (
      select o.id, o.total_cents, o.received_cents,
             o.shipping_address ->> 'zip' as zip,
             coalesce(nullif(trim(o.shipping_address ->> 'city'), ''), '—') as city,
             coalesce(nullif(upper(o.shipping_address ->> 'state'), ''), '—') as state,
             case when o.financial_status in ('frustrated', 'refunded') or o.logistics_status in ('returning', 'returned') then 'frustrated'
                  when o.logistics_status = 'delivered' then 'delivered'
                  else 'transit' end as cat
        from public.orders o
       where o.organization_id = p_org and o.commercial_status = 'confirmed' and o.shipping_address is not null
         and o.logistics_status <> 'awaiting_shipment'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
    ),
    geo as (
      select b.*, g.lat, g.lng, g.precision, coalesce(g.attempts, 0) as attempts,
             -- mesmo ponto para CEPs vizinhos (~100 m) e para todos os pedidos de uma cidade sem ponto exato
             case when g.lat is null then null else round(g.lat::numeric, 3)::text || ',' || round(g.lng::numeric, 3)::text end as k
        from base b left join private.geo_zip g on g.zip = b.zip
    ),
    pts as (
      select k, avg(lat) as lat, avg(lng) as lng, min(precision) as precision,
             mode() within group (order by city) as city, mode() within group (order by state) as state,
             count(*) as orders,
             count(*) filter (where cat = 'delivered') as delivered, count(*) filter (where cat = 'transit') as transit,
             count(*) filter (where cat = 'frustrated') as frustrated,
             sum(total_cents) as cents, sum(received_cents) as received_cents,
             coalesce(sum(total_cents - received_cents) filter (where cat = 'frustrated'), 0) as frustrated_cents
        from geo where k is not null group by k
    ),
    cities as (
      select city, state, count(*) as orders,
             count(*) filter (where cat = 'delivered') as delivered, count(*) filter (where cat = 'transit') as transit,
             count(*) filter (where cat = 'frustrated') as frustrated,
             sum(total_cents) as cents, coalesce(sum(total_cents - received_cents) filter (where cat = 'frustrated'), 0) as frustrated_cents
        from base group by city, state
    ),
    states as (
      select state, count(*) as orders,
             count(*) filter (where cat = 'delivered') as delivered, count(*) filter (where cat = 'transit') as transit,
             count(*) filter (where cat = 'frustrated') as frustrated, sum(total_cents) as cents
        from base group by state
    )
    select jsonb_build_object(
      'from', p_from, 'to', p_to,
      'totals', (select jsonb_build_object(
          'orders', count(*), 'delivered', count(*) filter (where cat = 'delivered'), 'transit', count(*) filter (where cat = 'transit'),
          'frustrated', count(*) filter (where cat = 'frustrated'), 'cents', coalesce(sum(total_cents), 0),
          'frustrated_cents', coalesce(sum(total_cents - received_cents) filter (where cat = 'frustrated'), 0),
          'located', count(*) filter (where lat is not null),
          'pending', count(*) filter (where lat is null and attempts < 6),
          'unlocatable', count(*) filter (where lat is null and attempts >= 6)) from geo),
      'points', (select coalesce(jsonb_agg(jsonb_build_object(
          'lat', round(lat::numeric, 4), 'lng', round(lng::numeric, 4), 'precision', precision, 'city', city, 'state', state,
          'orders', orders, 'delivered', delivered, 'transit', transit, 'frustrated', frustrated,
          'cents', cents, 'received_cents', received_cents, 'frustrated_cents', frustrated_cents) order by orders desc), '[]'::jsonb) from pts),
      'cities', (select coalesce(jsonb_agg(to_jsonb(c) order by c.orders desc, c.cents desc), '[]'::jsonb) from (select * from cities order by orders desc, cents desc limit 200) c),
      'states', (select coalesce(jsonb_agg(to_jsonb(s) order by s.orders desc), '[]'::jsonb) from states s)
    )
  );
end $$;
revoke execute on function public.sales_map(uuid, date, date) from public, anon;
grant execute on function public.sales_map(uuid, date, date) to authenticated, service_role;
