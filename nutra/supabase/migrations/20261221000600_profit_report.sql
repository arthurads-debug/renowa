-- =====================================================================
-- Custos em 7 partes (produto, frete, tráfego pago, salário fixo, comissão, ferramentas, impostos) e lucro por
-- período, dia, kit, vendedora e pedido, todos a partir das mesmas duas fontes: private.profit_orders e private.cost_days.
-- Nome do kit vendido: a 123log manda a oferta e a quantidade; fica guardado no item (order_items.kit_label).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Kit do item
-- ---------------------------------------------------------------------
alter table public.order_items add column kit_label text check (kit_label is null or length(kit_label) <= 200),
  add column kit_units integer check (kit_units is null or kit_units > 0);

create or replace function private.item_kit(p_org uuid, p_product uuid, p_kit uuid, p_desc text, p_qty integer, out label text, out units integer)
language plpgsql stable security definer set search_path = '' as $$
declare f record;
begin
  if p_kit is not null then
    select k.name, greatest(1, coalesce((select sum(x.quantity) from public.kit_items x where x.kit_id = k.id), 1))::int as n into f
      from public.kits k where k.organization_id = p_org and k.id = p_kit;
    label := left(coalesce(f.name, p_desc), 200); units := coalesce(f.n, 1) * p_qty; return;
  end if;
  -- oferta própria da 123log (conteúdo fixo): vale o nome dela
  select o.name, coalesce(o.stock_units, 1) as n into f from public.log123_offers o
   where o.organization_id = p_org and not o.per_unit and o.name = p_desc and coalesce(o.stock_units, 1) > 1 limit 1;
  if found then label := left(f.name, 200); units := f.n * p_qty; return; end if;
  units := p_qty;
  label := case when p_qty in (4, 6) then 'Kit ' || p_qty || ' unidades' else 'Oferta personalizada · ' || p_qty || ' un.' end;
end $$;

create or replace function private.order_item_kit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select k.label, k.units into new.kit_label, new.kit_units from private.item_kit(new.organization_id, new.product_id, new.kit_id, new.description, new.quantity) k;
  return new;
end $$;
create trigger order_items_kit before insert or update of quantity, description, product_id, kit_id on public.order_items
  for each row execute function private.order_item_kit();
update public.order_items i set (kit_label, kit_units) = (select k.label, k.units from private.item_kit(i.organization_id, i.product_id, i.kit_id, i.description, i.quantity) k);

-- ---------------------------------------------------------------------
-- Valores definidos pela empresa: salário fixo e ferramentas (por mês) e impostos (% sobre a venda), com histórico
-- ---------------------------------------------------------------------
create table public.cost_settings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('salary', 'tools', 'tax')),
  effective_from date not null check (effective_from = date_trunc('month', effective_from)::date),
  -- centavos por mês; em 'tax', pontos-base (600 = 6%)
  value bigint not null check (value between 0 and 100000000 and (kind <> 'tax' or value <= 10000)),
  created_by uuid references public.profiles(id) default auth.uid(),
  updated_at timestamptz not null default now(),
  unique (organization_id, kind, effective_from)
);
create trigger cost_settings_audit after insert or update or delete on public.cost_settings for each row execute function private.audit_emit('cost.setting');
alter table public.cost_settings enable row level security;
create policy cost_settings_select on public.cost_settings for select to authenticated using (private.has_permission(organization_id, 'finance.read'));
revoke insert, update, delete on public.cost_settings from anon, authenticated;
grant select on public.cost_settings to authenticated;

create or replace function public.cost_setting_save(p_org uuid, p_kind text, p_value bigint, p_from date) returns void
language plpgsql security definer set search_path = '' as $$
declare m date := date_trunc('month', p_from)::date;
begin
  if not private.has_permission(p_org, 'finance.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_value is null then
    delete from public.cost_settings where organization_id = p_org and kind = p_kind and effective_from = m;
  else
    insert into public.cost_settings (organization_id, kind, effective_from, value) values (p_org, p_kind, m, p_value)
    on conflict (organization_id, kind, effective_from) do update set value = excluded.value, updated_at = now()
      where public.cost_settings.value <> excluded.value;
  end if;
end $$;

-- Categorias de Despesas substituídas por um valor definido (ou pelos anúncios importados), para não somar duas vezes
create or replace function private.cost_overrides(p_org uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select array_remove(array[
    case when exists (select 1 from public.ad_platform_daily where organization_id = p_org and spend_cents > 0)
           or exists (select 1 from public.ad_spend where organization_id = p_org and spend_cents > 0) then 'marketing' end,
    case when exists (select 1 from public.cost_settings where organization_id = p_org and kind = 'salary') then 'payroll' end,
    case when exists (select 1 from public.cost_settings where organization_id = p_org and kind = 'tools') then 'software' end,
    case when exists (select 1 from public.cost_settings where organization_id = p_org and kind = 'tax') then 'taxes' end], null)
$$;

-- Pedidos confirmados do período, com o que se espera receber e os custos que dependem de cada pedido.
-- net: o total do pedido; perdido (frustrado, devolvido ou estornado) conta só o que entrou.
create or replace function private.profit_orders(p_org uuid, p_from date, p_to date)
returns table (id uuid, number bigint, code text, d date, seller uuid, seller_code text, kit text, units bigint, sold bigint, net bigint, received bigint,
               product bigint, freight bigint, freight_state text, commission bigint, tax bigint, logistics text, financial text)
language sql stable security definer set search_path = '' as $$
  with o as (
    select x.*, (x.confirmed_at at time zone private.org_tz(p_org))::date as day,
           (case when x.financial_status = 'refunded' then 0
                 when x.financial_status = 'frustrated' or x.logistics_status = 'returned' then x.received_cents else x.total_cents end)::bigint as expected
      from public.orders x
     where x.organization_id = p_org and x.commercial_status = 'confirmed'
       and (x.confirmed_at at time zone private.org_tz(p_org))::date between p_from and p_to
  )
  select o.id, o.number::bigint, o.external_code, o.day, o.seller_user_id, o.external_seller_code, coalesce(i.kit, 'Sem itens'), coalesce(i.units, 0), o.total_cents::bigint, o.expected,
         o.received_cents::bigint, case when o.logistics_status = 'returned' then 0 else coalesce(i.cost, 0) end, coalesce(o.freight_cost_cents, 0),
         case when o.freight_cost_cents is not null then 'ok' when o.logistics_status = 'awaiting_shipment' then 'waiting' else 'missing' end,
         case when o.seller_user_id is null then 0 else private.apply_bp(o.expected, coalesce((
           select v.rate_bp from public.commission_plans pl join public.commission_plan_versions v on v.plan_id = pl.id
            where pl.organization_id = p_org and pl.active and (pl.user_id = o.seller_user_id or pl.user_id is null) and v.effective_from <= o.day
            order by (pl.user_id is null), v.effective_from desc limit 1), 0)) end,
         private.apply_bp(o.expected, coalesce((select s.value::int from public.cost_settings s where s.organization_id = p_org and s.kind = 'tax'
            and s.effective_from <= o.day order by s.effective_from desc limit 1), 0)),
         o.logistics_status, o.financial_status
    from o left join lateral (
      select string_agg(coalesce(it.kit_label, it.description), ' + ' order by it.total_cents desc, it.id) as kit, sum(coalesce(it.kit_units, it.quantity))::bigint as units,
             sum(it.unit_cost_cents * it.quantity)::bigint as cost
        from public.order_items it where it.order_id = o.id) i on true
$$;

-- Custos que não dependem de um pedido, dia a dia. configured: vem dos anúncios ou de um valor definido; senão, das Despesas.
create or replace function private.cost_days(p_org uuid, p_from date, p_to date)
returns table (day date, kind text, cents bigint, configured boolean)
language sql stable security definer set search_path = '' as $$
  with ov as (select private.cost_overrides(p_org) as c),
  days as (select g::date as day, extract(day from g)::int as dom, extract(day from (date_trunc('month', g) + interval '1 month - 1 day'))::int as dim
             from generate_series(p_from, p_to, interval '1 day') g)
  -- anúncios das contas marcadas + lançamentos manuais de campanhas sem importação no dia
  select d.day, 'ads', sum(d.spend_cents)::bigint, true
    from public.ad_platform_daily d join public.ad_platform_campaigns pc on pc.id = d.platform_campaign_id join public.ad_accounts a on a.id = pc.ad_account_id
   where d.organization_id = p_org and a.enabled and d.day between p_from and p_to group by d.day
  union all
  select s.day, 'ads', sum(s.spend_cents)::bigint, true from public.ad_spend s
   where s.organization_id = p_org and s.source = 'manual' and s.day between p_from and p_to
     and not exists (select 1 from public.ad_spend x where x.campaign_id = s.campaign_id and x.day = s.day and x.source <> 'manual') group by s.day
  union all
  -- valor mensal repartido pelos dias sem perder centavos no mês
  select x.day, k.kind, (round(v.value::numeric * x.dom / x.dim) - round(v.value::numeric * (x.dom - 1) / x.dim))::bigint, true
    from days x cross join (values ('salary'), ('tools')) k(kind)
    join lateral (select s.value from public.cost_settings s where s.organization_id = p_org and s.kind = k.kind and s.effective_from <= x.day
                   order by s.effective_from desc limit 1) v on true
  union all
  select o.d, 'tax', sum(o.tax)::bigint, true from private.profit_orders(p_org, p_from, p_to) o, ov where 'taxes' = any(ov.c) group by o.d
  union all
  select p.competence_date, case p.category when 'marketing' then 'ads' when 'payroll' then 'salary' when 'software' then 'tools' when 'taxes' then 'tax' else 'other' end,
         sum(p.amount_cents)::bigint, false
    from public.payables p, ov
   where p.organization_id = p_org and p.status <> 'canceled' and p.competence_date between p_from and p_to
     -- mercadoria e comissão já entram pelo custo do produto e pela comissão de cada pedido
     and p.category not in ('goods', 'commission') and not (p.category = any(ov.c))
   group by 1, 2
$$;

create or replace function public.profit_report(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.has_permission(p_org, 'reports.read') and private.has_permission(p_org, 'finance.read')) then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  return (
    with o as materialized (select * from private.profit_orders(p_org, p_from, p_to)),
    c as materialized (select * from private.cost_days(p_org, p_from, p_to)),
    s as (
      select o.*, case when o.seller is not null then o.seller::text else coalesce(o.seller_code, 'none') end as skey,
             coalesce(nullif(trim(pr.full_name), ''), pr.email, case when o.seller_code is not null then 'AfterPay · ' || o.seller_code end, 'Sem vendedora') as sname
        from o left join public.profiles pr on pr.id = o.seller
    ),
    od as (select d, count(*) as orders, sum(units) as units, sum(sold) as sold, sum(net) as net, sum(received) as received, sum(product) as product, sum(freight) as freight,
                  sum(commission) as commission, count(*) filter (where freight_state = 'waiting') as waiting, count(*) filter (where freight_state = 'missing') as missing from o group by d),
    cd as (select day, coalesce(sum(cents) filter (where kind = 'ads'), 0) as ads, coalesce(sum(cents) filter (where kind = 'salary'), 0) as salary,
                  coalesce(sum(cents) filter (where kind = 'tools'), 0) as tools, coalesce(sum(cents) filter (where kind = 'tax'), 0) as tax,
                  coalesce(sum(cents) filter (where kind = 'other'), 0) as other from c group by day),
    g as (select x::date as key, x::date::text as label, coalesce(od.orders, 0) as orders, coalesce(od.units, 0) as units, coalesce(od.sold, 0) as sold, coalesce(od.net, 0) as net,
                 coalesce(od.received, 0) as received, coalesce(od.product, 0) as product, coalesce(od.freight, 0) as freight, coalesce(od.commission, 0) as commission,
                 coalesce(od.waiting, 0) as waiting, coalesce(od.missing, 0) as missing, coalesce(cd.ads, 0) as ads, coalesce(cd.salary, 0) as salary,
                 coalesce(cd.tools, 0) as tools, coalesce(cd.tax, 0) as tax, coalesce(cd.other, 0) as other
            from generate_series(p_from, p_to, interval '1 day') x left join od on od.d = x::date left join cd on cd.day = x::date),
    kits as (select kit as key, kit as label, count(*) as orders, sum(units) as units, sum(sold) as sold, sum(net) as net, sum(received) as received, sum(product) as product,
                    sum(freight) as freight, sum(commission) as commission, sum(tax) as tax, count(*) filter (where freight_state = 'waiting') as waiting,
                    count(*) filter (where freight_state = 'missing') as missing, min(sold) as min_sold, max(sold) as max_sold from o group by kit),
    sel as (select skey as key, max(sname) as label, count(*) as orders, sum(units) as units, sum(sold) as sold, sum(net) as net, sum(received) as received, sum(product) as product,
                   sum(freight) as freight, sum(commission) as commission, sum(tax) as tax, count(*) filter (where freight_state = 'waiting') as waiting,
                   count(*) filter (where freight_state = 'missing') as missing from s group by skey)
    select jsonb_build_object(
      'total', (select jsonb_build_object('orders', sum(orders), 'units', sum(units), 'sold', sum(sold), 'net', sum(net), 'received', sum(received), 'product', sum(product),
                  'freight', sum(freight), 'ads', sum(ads), 'salary', sum(salary), 'commission', sum(commission), 'tools', sum(tools), 'tax', sum(tax), 'other', sum(other),
                  'waiting', sum(waiting), 'missing', sum(missing)) from g),
      'configured', to_jsonb(private.cost_overrides(p_org)),
      'settings', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'from', effective_from, 'value', value) order by kind, effective_from desc), '[]'::jsonb)
                     from public.cost_settings where organization_id = p_org),
      'commission_bp', (select v.rate_bp from public.commission_plans pl join public.commission_plan_versions v on v.plan_id = pl.id
                         where pl.organization_id = p_org and pl.active and pl.user_id is null and v.effective_from <= (now() at time zone private.org_tz(p_org))::date
                         order by v.effective_from desc limit 1),
      'commission_plans', (select count(*) from public.commission_plans where organization_id = p_org and active),
      'no_seller', (select count(*) from o where seller is null),
      'days', (select coalesce(jsonb_agg(to_jsonb(g) order by key), '[]'::jsonb) from g),
      'kits', (select coalesce(jsonb_agg(to_jsonb(k) order by sold desc, key), '[]'::jsonb) from kits k),
      'sellers', (select coalesce(jsonb_agg(to_jsonb(x) order by sold desc, key), '[]'::jsonb) from sel x),
      'orders', (select coalesce(jsonb_agg(to_jsonb(x) order by x.d desc, x.number desc), '[]'::jsonb) from (
          select id, number, code, d, sname as seller, kit, units, sold, net, received, product, freight, freight_state, commission, tax, logistics, financial
            from s order by d desc, number desc limit 1000) x)
    )
  );
end $$;

-- ---------------------------------------------------------------------
-- Frete do relatório da 123log (a API deles não informa): grava pelo número do pedido de lá
-- ---------------------------------------------------------------------
create or replace function public.log123_freight_save(p_org uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r record; oid uuid; saved int := 0; same int := 0; unknown text[] := '{}';
begin
  if not private.has_permission(p_org, 'finance.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then raise exception 'lista inválida' using errcode = '23514'; end if;
  for r in select x ->> 'number' as num, (x ->> 'cents')::bigint as cents from jsonb_array_elements(p_rows) x loop
    select h.order_id into oid from public.log123_shipments h where h.organization_id = p_org and h.remote_number = r.num;
    if oid is null then unknown := unknown || r.num; continue; end if;
    update public.orders set freight_cost_cents = r.cents where id = oid and organization_id = p_org and freight_cost_cents is distinct from r.cents;
    if found then saved := saved + 1; else same := same + 1; end if;
  end loop;
  return jsonb_build_object('saved', saved, 'same', same, 'unknown', to_jsonb(unknown));
end $$;

create or replace function public.dre(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
begin
  if not private.has_permission(p_org, 'finance.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  return (
    with o as (
      select * from public.orders where organization_id = p_org and commercial_status = 'confirmed'
         and (confirmed_at at time zone tz)::date between p_from and p_to
    ), rec as (
      select x.seller_user_id as uid, x.received_cents, (x.received_at at time zone tz)::date as d
        from public.orders x where x.organization_id = p_org and x.financial_status = 'received' and x.seller_user_id is not null
         and (x.received_at at time zone tz)::date between p_from and p_to
    ), comm as (
      select coalesce(sum(private.apply_bp(r.received_cents, coalesce((
        select v.rate_bp from public.commission_plans pl join public.commission_plan_versions v on v.plan_id = pl.id
         where pl.organization_id = p_org and pl.active and (pl.user_id = r.uid or pl.user_id is null) and v.effective_from <= r.d
         order by (pl.user_id is null), v.effective_from desc limit 1), 0))), 0) as c from rec r
    ), exp as (
      select category, sum(amount_cents) as c from public.payables
       where organization_id = p_org and status <> 'canceled' and competence_date between p_from and p_to
         and not (category = any(private.cost_overrides(p_org))) group by category
      union all
      -- anúncios importados e valores definidos em Relatórios › Custos e lucro ocupam o lugar das despesas da mesma categoria
      select case kind when 'ads' then 'marketing' when 'salary' then 'payroll' when 'tools' then 'software' else 'taxes' end, sum(cents)::bigint
        from private.cost_days(p_org, p_from, p_to) where configured and cents <> 0 group by 1
    )
    select jsonb_build_object(
      'orders', (select count(*) from o),
      'gross_cents', (select coalesce(sum(subtotal_cents), 0) from o),
      'discounts_cents', (select coalesce(sum(discount_cents), 0) from o),
      'shipping_cents', (select coalesce(sum(shipping_cents), 0) from o),
      'frustrated_cents', (select coalesce(sum(total_cents - received_cents), 0) from o where financial_status = 'frustrated'),
      'refunded_cents', (select coalesce(sum(total_cents), 0) from o where financial_status = 'refunded'),
      'returned_cents', (select coalesce(sum(total_cents - received_cents), 0) from o where logistics_status = 'returned' and financial_status not in ('frustrated', 'refunded')),
      'cogs_cents', (select coalesce(sum(i.unit_cost_cents * i.quantity), 0) from public.order_items i join o on o.id = i.order_id
                       where o.logistics_status <> 'returned'),
      -- devolvido também paga o transporte, então entra aqui (ao contrário do custo da mercadoria, que volta)
      'freight_cost_cents', (select coalesce(sum(freight_cost_cents), 0) from o),
      'freight_missing', (select count(*) from o where freight_cost_cents is null),
      'commissions_cents', (select c from comm),
      'expenses', (select coalesce(jsonb_object_agg(category, c), '{}'::jsonb) from exp where category <> 'commission'),
      'commission_payables_cents', (select coalesce(sum(c), 0) from exp where category = 'commission'),
      'cash_in_cents', (select coalesce(sum(amount_cents), 0) from public.order_payments where organization_id = p_org
                          and (paid_at at time zone tz)::date between p_from and p_to),
      'cash_out_cents', (select coalesce(sum(paid_cents), 0) from public.payables where organization_id = p_org and status = 'paid'
                           and (paid_at at time zone tz)::date between p_from and p_to)
    ));
end $$;

-- ---------------------------------------------------------------------
-- Convite que recebe as vendas sem vendedora (pedidos lançados direto na 123log) assim que a pessoa entra. Vale uma vez.
-- ---------------------------------------------------------------------
alter table public.invitations add column takes_orders boolean not null default false;
create or replace function private.membership_takes_orders() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.invitations set takes_orders = false
   where organization_id = new.organization_id and accepted_by = new.user_id and accepted_at is not null and takes_orders;
  if found then
    update public.orders set seller_user_id = new.user_id where organization_id = new.organization_id and external_source = '123log' and seller_user_id is null;
  end if;
  return new;
end $$;
revoke execute on function private.membership_takes_orders() from public, anon, authenticated;
create trigger memberships_takes_orders after insert on public.memberships for each row execute function private.membership_takes_orders();

do $$
declare f text;
begin
  foreach f in array array['private.item_kit(uuid, uuid, uuid, text, integer)', 'private.order_item_kit()', 'private.cost_overrides(uuid)',
      'private.profit_orders(uuid, date, date)', 'private.cost_days(uuid, date, date)'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  foreach f in array array['public.cost_setting_save(uuid, text, bigint, date)', 'public.profit_report(uuid, date, date)', 'public.log123_freight_save(uuid, jsonb)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
