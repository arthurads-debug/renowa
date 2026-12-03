-- =====================================================================
-- Nutra · Fase 7 · Financeiro (parte interna, sem Paylog nem emissor de NF)
-- Recebimentos com forma de pagamento e conciliação manual, contas a pagar,
-- custo congelado no item do pedido, painel financeiro e DRE calculados no banco.
-- Dinheiro sempre em centavos (bigint). Nada é calculado só no frontend.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Custo do item congelado no momento da venda (base do CMV na DRE)
-- ---------------------------------------------------------------------
alter table public.order_items add column unit_cost_cents bigint not null default 0 check (unit_cost_cents >= 0);

create or replace function private.order_item_cost() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.unit_cost_cents = 0 then
    if new.product_id is not null then
      select cost_cents into new.unit_cost_cents from public.products where id = new.product_id;
    else
      select coalesce(sum(p.cost_cents * ki.quantity), 0) into new.unit_cost_cents
        from public.kit_items ki join public.products p on p.id = ki.product_id where ki.kit_id = new.kit_id;
    end if;
    new.unit_cost_cents := coalesce(new.unit_cost_cents, 0);
  end if;
  return new;
end $$;
create trigger order_items_cost before insert on public.order_items for each row execute function private.order_item_cost();

-- Itens já existentes: custo atual do cadastro (melhor informação disponível)
update public.order_items i set unit_cost_cents = coalesce(
  case when i.product_id is not null then (select p.cost_cents from public.products p where p.id = i.product_id)
       else (select sum(p.cost_cents * ki.quantity) from public.kit_items ki join public.products p on p.id = ki.product_id where ki.kit_id = i.kit_id) end, 0)
 where i.unit_cost_cents = 0;

-- ---------------------------------------------------------------------
-- Recebimentos (cada pagamento do cliente) + conciliação
-- ---------------------------------------------------------------------
create table public.order_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  order_id uuid not null,
  amount_cents bigint not null check (amount_cents > 0),
  method text not null default 'pix' check (method in ('pix', 'boleto', 'card', 'cash', 'transfer', 'other')),
  paid_at timestamptz not null default now(),
  note text check (note is null or length(note) <= 1000),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  reconciled_at timestamptz,
  reconciled_by uuid references public.profiles(id),
  reconciliation_note text check (reconciliation_note is null or length(reconciliation_note) <= 500),
  unique (organization_id, id),
  foreign key (organization_id, order_id) references public.orders(organization_id, id) on delete cascade
);
create index order_payments_org_paid on public.order_payments (organization_id, paid_at desc);
create index order_payments_unreconciled on public.order_payments (organization_id) where reconciled_at is null;
create trigger order_payments_audit after insert or update or delete on public.order_payments
  for each row execute function private.audit_emit('payment');

-- Recebimentos já registrados antes desta fase (histórico financeiro com valor)
insert into public.order_payments (organization_id, order_id, amount_cents, method, paid_at, note, created_by, created_at)
select h.organization_id, h.order_id, h.amount_cents, 'other', h.occurred_at, h.note, h.actor_user_id, h.occurred_at
  from public.order_status_history h
 where h.axis = 'financial' and h.amount_cents is not null and h.amount_cents > 0;

-- Recebimento agora registra também a forma de pagamento e a data
drop function public.order_receive(uuid, uuid, bigint, text);
create or replace function public.order_receive(p_org uuid, p_order uuid, p_amount_cents bigint, p_note text default null,
  p_method text default 'pix', p_paid_at timestamptz default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  newv bigint;
  st text;
  at timestamptz := coalesce(p_paid_at, now());
  pid uuid;
begin
  if not private.has_permission(p_org, 'finance.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order and organization_id = p_org for update;
  if o.id is null then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  if o.commercial_status <> 'confirmed' then raise exception 'o pedido precisa estar confirmado' using errcode = '23514'; end if;
  if o.financial_status not in ('to_receive', 'partially_received', 'frustrated') then
    raise exception 'pedido não aceita recebimento no estado atual' using errcode = '23514';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 then raise exception 'valor inválido' using errcode = '23514'; end if;
  if at > now() + interval '5 minutes' then raise exception 'a data do pagamento não pode estar no futuro' using errcode = '23514'; end if;
  if p_method not in ('pix', 'boleto', 'card', 'cash', 'transfer', 'other') then raise exception 'forma de pagamento inválida' using errcode = '23514'; end if;
  newv := o.received_cents + p_amount_cents;
  if newv > o.total_cents then raise exception 'valor maior que o saldo a receber' using errcode = '23514'; end if;
  st := case when newv = o.total_cents then 'received' else 'partially_received' end;
  update public.orders set received_cents = newv, financial_status = st,
         received_at = case when st = 'received' then at else received_at end
   where id = p_order;
  insert into public.order_payments (organization_id, order_id, amount_cents, method, paid_at, note)
  values (p_org, p_order, p_amount_cents, p_method, at, nullif(trim(p_note), '')) returning id into pid;
  insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, amount_cents, note)
  values (p_org, p_order, 'financial', o.financial_status, st, p_amount_cents, nullif(trim(p_note), ''));
  perform private.emit_event(p_org, 'order.financial_status_changed', 'orders', p_order::text,
    jsonb_build_object('order_id', p_order, 'from', o.financial_status, 'to', st, 'amount_cents', p_amount_cents, 'method', p_method, 'actor_user_id', auth.uid()),
    'order-status:' || p_order || ':' || (select max(id) from public.order_status_history where order_id = p_order));
  return pid;
end $$;

-- Conciliação manual (conferido no extrato do banco/maquininha)
create or replace function public.reconcile_payment(p_org uuid, p_id uuid, p_reconciled boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'finance.reconcile') then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.order_payments set
    reconciled_at = case when p_reconciled then coalesce(reconciled_at, now()) end,
    reconciled_by = case when p_reconciled then coalesce(reconciled_by, auth.uid()) end,
    reconciliation_note = case when p_reconciled then nullif(trim(p_note), '') end
   where id = p_id and organization_id = p_org;
  if not found then raise exception 'pagamento não encontrado' using errcode = 'P0002'; end if;
end $$;

-- ---------------------------------------------------------------------
-- Contas a pagar
-- ---------------------------------------------------------------------
create table public.payables (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  description text not null check (length(trim(description)) between 2 and 200),
  category text not null check (category in ('goods', 'shipping', 'marketing', 'payroll', 'commission', 'taxes', 'rent', 'software', 'fees', 'other')),
  supplier text check (supplier is null or length(supplier) <= 120),
  amount_cents bigint not null check (amount_cents > 0),
  due_date date not null,
  competence_date date not null,
  status text not null default 'open' check (status in ('open', 'paid', 'canceled')),
  paid_at timestamptz,
  paid_cents bigint check (paid_cents is null or paid_cents > 0),
  method text check (method is null or method in ('pix', 'boleto', 'card', 'cash', 'transfer', 'other')),
  notes text check (notes is null or length(notes) <= 2000),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  check (status <> 'paid' or (paid_at is not null and paid_cents is not null))
);
create index payables_org_due on public.payables (organization_id, status, due_date);
create trigger payables_touch before update on public.payables for each row execute function private.touch_updated_at();
create trigger payables_audit after insert or update or delete on public.payables
  for each row execute function private.audit_emit('payable');

create or replace function public.create_payable(p_org uuid, p_description text, p_category text, p_supplier text, p_amount_cents bigint,
  p_due_date date, p_competence_date date default null, p_notes text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare pid uuid;
begin
  if not private.has_permission(p_org, 'finance.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  insert into public.payables (organization_id, description, category, supplier, amount_cents, due_date, competence_date, notes)
  values (p_org, trim(p_description), p_category, nullif(trim(p_supplier), ''), p_amount_cents, p_due_date,
          coalesce(p_competence_date, p_due_date), nullif(trim(p_notes), '')) returning id into pid;
  return pid;
end $$;

create or replace function public.pay_payable(p_org uuid, p_id uuid, p_paid_cents bigint default null, p_method text default 'pix',
  p_paid_at timestamptz default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  p public.payables;
  at timestamptz := coalesce(p_paid_at, now());
begin
  if not private.has_permission(p_org, 'finance.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into p from public.payables where id = p_id and organization_id = p_org for update;
  if p.id is null then raise exception 'conta não encontrada' using errcode = 'P0002'; end if;
  if p.status <> 'open' then raise exception 'esta conta não está em aberto' using errcode = '23514'; end if;
  if at > now() + interval '5 minutes' then raise exception 'a data do pagamento não pode estar no futuro' using errcode = '23514'; end if;
  update public.payables set status = 'paid', paid_at = at, paid_cents = coalesce(p_paid_cents, p.amount_cents), method = p_method
   where id = p_id;
end $$;

create or replace function public.cancel_payable(p_org uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'finance.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  update public.payables set status = 'canceled' where id = p_id and organization_id = p_org and status = 'open';
  if not found then raise exception 'conta não encontrada ou já encerrada' using errcode = 'P0002'; end if;
end $$;

alter table public.order_payments enable row level security;
alter table public.payables enable row level security;
create policy pay_select on public.order_payments for select to authenticated using (private.has_permission(organization_id, 'finance.read'));
create policy payable_select on public.payables for select to authenticated using (private.has_permission(organization_id, 'finance.read'));
revoke insert, update, delete on public.order_payments, public.payables from anon, authenticated;

-- ---------------------------------------------------------------------
-- Painel financeiro (ao vivo)
-- ---------------------------------------------------------------------
create or replace function public.finance_summary(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  tz text := private.org_tz(p_org);
  today date := (now() at time zone tz)::date;
  m1 date := date_trunc('month', (now() at time zone tz))::date;
begin
  if not private.has_permission(p_org, 'finance.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (
    with conf as (select * from public.orders where organization_id = p_org and commercial_status = 'confirmed'),
    pay as (select *, (paid_at at time zone tz)::date as d from public.order_payments where organization_id = p_org),
    pb as (select * from public.payables where organization_id = p_org and status <> 'canceled')
    select jsonb_build_object(
      'to_receive_cents', (select coalesce(sum(total_cents - received_cents), 0) from conf where financial_status in ('to_receive', 'partially_received')),
      'to_receive_delivered_cents', (select coalesce(sum(total_cents - received_cents), 0) from conf
                                      where financial_status in ('to_receive', 'partially_received') and logistics_status = 'delivered'),
      'overdue_cents', (select coalesce(sum(total_cents - received_cents), 0) from conf
                         where financial_status in ('to_receive', 'partially_received') and logistics_status = 'delivered' and delivered_at < now() - interval '7 days'),
      'overdue_count', (select count(*) from conf where financial_status in ('to_receive', 'partially_received') and logistics_status = 'delivered' and delivered_at < now() - interval '7 days'),
      'received_today_cents', (select coalesce(sum(amount_cents), 0) from pay where d = today),
      'received_month_cents', (select coalesce(sum(amount_cents), 0) from pay where d >= m1),
      'paid_month_cents', (select coalesce(sum(paid_cents), 0) from pb where status = 'paid' and (paid_at at time zone tz)::date >= m1),
      'payables_open_cents', (select coalesce(sum(amount_cents), 0) from pb where status = 'open'),
      'payables_overdue_cents', (select coalesce(sum(amount_cents), 0) from pb where status = 'open' and due_date < today),
      'payables_overdue_count', (select count(*) from pb where status = 'open' and due_date < today),
      'payables_next7_cents', (select coalesce(sum(amount_cents), 0) from pb where status = 'open' and due_date between today and today + 7),
      'frustrated_month_cents', (select coalesce(sum(o.total_cents - o.received_cents), 0) from conf o
                                  where o.financial_status = 'frustrated' and exists (select 1 from public.order_status_history h where h.order_id = o.id
                                    and h.axis = 'financial' and h.to_status = 'frustrated' and (h.occurred_at at time zone tz)::date >= m1)),
      'frustration_rate', (select case when count(*) = 0 then null else round(100.0 * count(*) filter (where financial_status = 'frustrated') / count(*), 1) end
                             from conf where logistics_status = 'delivered' and delivered_at between now() - interval '60 days' and now() - interval '7 days'),
      'unreconciled_count', (select count(*) from pay where reconciled_at is null),
      'unreconciled_cents', (select coalesce(sum(amount_cents), 0) from pay where reconciled_at is null),
      'by_method', (select coalesce(jsonb_object_agg(method, c), '{}'::jsonb) from (select method, sum(amount_cents) c from pay where d >= m1 group by 1) x),
      'series', (select coalesce(jsonb_agg(jsonb_build_object('day', g.day,
                    'in', coalesce((select sum(amount_cents) from pay where d = g.day), 0),
                    'out', coalesce((select sum(paid_cents) from pb where status = 'paid' and (paid_at at time zone tz)::date = g.day), 0)) order by g.day), '[]'::jsonb)
                   from (select today - i as day from generate_series(0, 29) i) g),
      'today', today, 'month_start', m1
    ));
end $$;

-- ---------------------------------------------------------------------
-- DRE gerencial (competência: pedidos pela data de confirmação, despesas pela competência)
-- ---------------------------------------------------------------------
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
       where organization_id = p_org and status <> 'canceled' and competence_date between p_from and p_to group by category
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
      'commissions_cents', (select c from comm),
      'expenses', (select coalesce(jsonb_object_agg(category, c), '{}'::jsonb) from exp where category <> 'commission'),
      'commission_payables_cents', (select coalesce(sum(c), 0) from exp where category = 'commission'),
      'cash_in_cents', (select coalesce(sum(amount_cents), 0) from public.order_payments where organization_id = p_org
                          and (paid_at at time zone tz)::date between p_from and p_to),
      'cash_out_cents', (select coalesce(sum(paid_cents), 0) from public.payables where organization_id = p_org and status = 'paid'
                           and (paid_at at time zone tz)::date between p_from and p_to)
    ));
end $$;

revoke execute on function public.order_receive(uuid, uuid, bigint, text, text, timestamptz) from public, anon;
revoke execute on function public.reconcile_payment(uuid, uuid, boolean, text) from public, anon;
revoke execute on function public.create_payable(uuid, text, text, text, bigint, date, date, text) from public, anon;
revoke execute on function public.pay_payable(uuid, uuid, bigint, text, timestamptz) from public, anon;
revoke execute on function public.cancel_payable(uuid, uuid) from public, anon;
revoke execute on function public.finance_summary(uuid) from public, anon;
revoke execute on function public.dre(uuid, date, date) from public, anon;
grant execute on function public.order_receive(uuid, uuid, bigint, text, text, timestamptz) to authenticated, service_role;
grant execute on function public.reconcile_payment(uuid, uuid, boolean, text) to authenticated, service_role;
grant execute on function public.create_payable(uuid, text, text, text, bigint, date, date, text) to authenticated, service_role;
grant execute on function public.pay_payable(uuid, uuid, bigint, text, timestamptz) to authenticated, service_role;
grant execute on function public.cancel_payable(uuid, uuid) to authenticated, service_role;
grant execute on function public.finance_summary(uuid) to authenticated, service_role;
grant execute on function public.dre(uuid, date, date) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Demonstração: recebimentos com forma de pagamento/conciliação e contas a pagar fictícias
-- ---------------------------------------------------------------------
create or replace function private.seed_demo_finance(org uuid, uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  tz text := 'America/Belem';
  today date := (now() at time zone tz)::date;
  m date; dd date; w int; rev bigint;
  methods text[] := array['pix','pix','pix','pix','boleto','card','card','cash','transfer'];
begin
  if not exists (select 1 from public.organizations where id = org and is_demo) then
    raise exception 'apenas organizações de demonstração' using errcode = '42501';
  end if;
  perform setseed(0.2424);
  -- recebimentos: um por lançamento financeiro com valor (o backfill já cobre os povoados antes desta fase)
  insert into public.order_payments (organization_id, order_id, amount_cents, method, paid_at, created_by, created_at)
  select h.organization_id, h.order_id, h.amount_cents, 'pix', h.occurred_at, uid, h.occurred_at
    from public.order_status_history h
   where h.organization_id = org and h.axis = 'financial' and h.amount_cents > 0
     and not exists (select 1 from public.order_payments p where p.order_id = h.order_id);
  update public.order_payments set method = methods[1 + floor(random() * 9)::int],
         reconciled_at = case when paid_at < now() - interval '3 days' and random() < 0.9 then paid_at + interval '2 days' end
   where organization_id = org;
  update public.order_payments set reconciled_by = uid where organization_id = org and reconciled_at is not null;

  -- contas a pagar: mês passado, mês atual e as próximas duas semanas
  for m in select (date_trunc('month', today::timestamp) - make_interval(months => i))::date from generate_series(1, 0, -1) i loop
    insert into public.payables (organization_id, description, category, supplier, amount_cents, due_date, competence_date, created_by, created_at) values
      (org, 'Aluguel do galpão', 'rent', 'Imobiliária Demo', 250000, m + 4, m, uid, m - 5),
      (org, 'Folha de pagamento', 'payroll', null, 980000, m + 4, m, uid, m - 3),
      (org, 'Sistema de gestão e internet', 'software', 'Fornecedor Demo TI', 39000, m + 9, m, uid, m),
      (org, 'Contador', 'fees', 'Escritório Contábil Demo', 65000, m + 9, m, uid, m),
      (org, 'Compra de mercadoria — colágeno e whey', 'goods', 'Distribuidora Demo', 1180000 + floor(random() * 200000)::bigint, m + 7, m, uid, m),
      (org, 'Compra de mercadoria — cápsulas', 'goods', 'Laboratório Demo', 640000 + floor(random() * 150000)::bigint, m + 21, m + 14, uid, m + 14);
    rev := (select coalesce(sum(total_cents), 0) from public.orders where organization_id = org and commercial_status = 'confirmed'
             and (confirmed_at at time zone tz)::date between (m - interval '1 month')::date and m - 1);
    if rev > 0 then
      insert into public.payables (organization_id, description, category, supplier, amount_cents, due_date, competence_date, created_by, created_at)
      values (org, 'Simples Nacional (DAS)', 'taxes', 'Receita Federal', greatest(10000, rev * 6 / 100), m + 19, (m - interval '1 month')::date, uid, m);
    end if;
    for w in 0..3 loop
      dd := m + w * 7 + 1;
      insert into public.payables (organization_id, description, category, supplier, amount_cents, due_date, competence_date, created_by, created_at) values
        (org, 'Anúncios Meta Ads — semana ' || (w + 1), 'marketing', 'Meta', 120000 + floor(random() * 100000)::bigint, dd + 6, dd, uid, dd),
        (org, 'Fretes da semana ' || (w + 1), 'shipping', 'Transportadoras', 90000 + floor(random() * 60000)::bigint, dd + 9, dd, uid, dd);
    end loop;
  end loop;
  delete from public.payables where organization_id = org and due_date > today + 14;
  -- vencidas até 2 dias atrás ficam pagas (no vencimento), exceto duas, deixadas em atraso
  update public.payables set status = 'paid', paid_cents = amount_cents,
         paid_at = (due_date + time '10:00') at time zone tz, method = case when category in ('marketing') then 'card' else 'pix' end
   where organization_id = org and due_date < today - 2;
  update public.payables set status = 'open', paid_at = null, paid_cents = null, method = null
   where id in (select id from public.payables where organization_id = org and status = 'paid' and category in ('shipping', 'fees')
                 order by due_date desc limit 2);
  delete from public.outbox_events where organization_id = org and published_at is null;
end $$;

-- Novas demonstrações já nascem com o financeiro
create or replace function public.create_demo_organization() returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  org_id uuid;
begin
  if uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  select o.id into org_id from public.organizations o join public.memberships m on m.organization_id = o.id
   where o.is_demo and m.user_id = uid limit 1;
  if org_id is not null then return org_id; end if;
  insert into public.organizations (name, slug, is_demo)
  values ('Demonstração · Nutra', 'demo-' || left(replace(uid::text, '-', ''), 16), true) returning id into org_id;
  insert into public.memberships (organization_id, user_id, role_key) values (org_id, uid, 'owner');
  insert into public.operations (organization_id, name, slug) values (org_id, 'Operação principal', 'principal');
  insert into public.integration_connections (organization_id, provider)
  select org_id, p from unnest(array['whatsapp_cloud','meta_ads','google_ads','paylog','ai','invoice_provider']) p;
  perform private.seed_default_pipeline(org_id);
  perform private.seed_demo(org_id, uid);
  perform private.seed_demo_finance(org_id, uid);
  return org_id;
end $$;

-- Apagar a demonstração inclui as tabelas novas
create or replace function public.delete_demo_organization(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.organizations where id = p_org and is_demo) then
    raise exception 'só organizações de demonstração podem ser apagadas' using errcode = '42501';
  end if;
  if not exists (select 1 from public.memberships where organization_id = p_org and user_id = auth.uid()
                  and role_key = 'owner' and status = 'active') then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  perform set_config('nutra.demo_purge', p_org::text, true);
  delete from public.notifications where organization_id = p_org;
  delete from public.awards where organization_id = p_org;
  delete from public.goals where organization_id = p_org;
  delete from public.commission_plan_versions where organization_id = p_org;
  delete from public.commission_plans where organization_id = p_org;
  delete from public.tasks where organization_id = p_org;
  delete from public.payables where organization_id = p_org;
  delete from public.order_payments where organization_id = p_org;
  delete from public.order_returns where organization_id = p_org;
  delete from public.logistics_incidents where organization_id = p_org;
  delete from public.tracking_events where organization_id = p_org;
  delete from public.orders where organization_id = p_org;
  delete from public.deals where organization_id = p_org;
  delete from public.pipelines where organization_id = p_org;
  delete from public.kit_items where organization_id = p_org;
  delete from public.kits where organization_id = p_org;
  delete from public.products where organization_id = p_org;
  delete from public.customers where organization_id = p_org;
  delete from public.invitations where organization_id = p_org;
  delete from public.memberships where organization_id = p_org;
  delete from public.operations where organization_id = p_org;
  delete from public.integration_connections where organization_id = p_org;
  delete from public.org_counters where organization_id = p_org;
  delete from public.outbox_events where organization_id = p_org and published_at is null;
  delete from public.organizations where id = p_org;
  perform set_config('nutra.demo_purge', '', true);
end $$;

-- Demonstrações que já existem ganham o financeiro agora
do $$
declare r record;
begin
  for r in select o.id, (select m.user_id from public.memberships m where m.organization_id = o.id and m.role_key = 'owner' order by m.created_at limit 1) as uid
             from public.organizations o where o.is_demo loop
    if r.uid is not null then perform private.seed_demo_finance(r.id, r.uid); end if;
  end loop;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema private to service_role;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.has_permission(uuid, text) to authenticated;
grant execute on function private.my_rank(uuid) to authenticated;
grant execute on function private.shares_org(uuid) to authenticated;
