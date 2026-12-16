-- =====================================================================
-- Contas de anúncio em outra moeda (ex.: dólar) entram no relatório convertidas para real.
-- A conversão é feita na importação (servidor), pela PTAX de venda do Banco Central do dia do gasto:
-- boletim de fechamento; sem ele (hoje antes do fechamento) o último boletim do dia; sem cotação no dia
-- (fim de semana/feriado) o último fechamento anterior. Hoje e ontem são reimportados a cada minuto,
-- então o valor de hoje se ajusta sozinho quando sai a cotação de fechamento.
-- spend_cents de ad_platform_daily/ad_platform_ad_daily fica sempre em reais; a cotação usada em cada
-- dia fica em ad_fx_daily (para conferir). Os relatórios deixam de excluir contas fora de BRL.
-- =====================================================================

create table public.ad_fx_daily (
  ad_account_id uuid not null references public.ad_accounts(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  day date not null,
  currency text not null check (currency ~ '^[A-Z]{3}$' and currency <> 'BRL'),
  rate numeric(14,5) not null check (rate > 0),
  quote_date date not null check (quote_date <= day),
  bulletin text not null check (bulletin in ('Fechamento', 'Intermediário', 'Abertura')),
  primary key (ad_account_id, day)
);
create index ad_fx_daily_org_day on public.ad_fx_daily (organization_id, day);
alter table public.ad_fx_daily enable row level security;
create policy ad_fx_daily_select on public.ad_fx_daily for select to authenticated using (private.has_permission(organization_id, 'marketing.read'));
grant select on public.ad_fx_daily to authenticated;
grant all on public.ad_fx_daily to service_role;

-- Grava as cotações usadas na importação de uma conta (mesmo controle de acesso da importação)
create or replace function public.ad_fx_store(p_org uuid, p_account uuid, p_rows jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not private.ads_allowed(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  if not exists (select 1 from public.ad_accounts where id = p_account and organization_id = p_org) then
    raise exception 'conta não encontrada' using errcode = 'P0002';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then raise exception 'lista inválida' using errcode = '23514'; end if;
  insert into public.ad_fx_daily (ad_account_id, organization_id, day, currency, rate, quote_date, bulletin)
  select p_account, p_org, (x->>'day')::date, x->>'currency', (x->>'rate')::numeric, (x->>'quote_date')::date, x->>'bulletin'
    from jsonb_array_elements(p_rows) x
  on conflict (ad_account_id, day) do update
     set currency = excluded.currency, rate = excluded.rate, quote_date = excluded.quote_date, bulletin = excluded.bulletin
   where (public.ad_fx_daily.currency, public.ad_fx_daily.rate, public.ad_fx_daily.quote_date, public.ad_fx_daily.bulletin)
         is distinct from (excluded.currency, excluded.rate, excluded.quote_date, excluded.bulletin);
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.ad_fx_store(uuid, uuid, jsonb) from public, anon;
grant execute on function public.ad_fx_store(uuid, uuid, jsonb) to authenticated, service_role;

-- Relatórios: o gasto já está em reais para qualquer conta importada (antes só contas BRL eram importadas).
create or replace function private.ads_spend_agg(p_org uuid) returns table (campaign_id uuid, day date, src text, spend bigint, imp int, clk int, conv int)
language sql stable security definer set search_path = '' as $$
  select pc.campaign_id, d.day, case a.provider when 'meta' then 'meta_api' else 'google_api' end,
         sum(d.spend_cents)::bigint, least(sum(d.impressions), 2147483647)::int, least(sum(d.clicks), 2147483647)::int, least(sum(d.conversations), 2147483647)::int
    from public.ad_platform_daily d
    join public.ad_platform_campaigns pc on pc.id = d.platform_campaign_id
    join public.ad_accounts a on a.id = pc.ad_account_id
   where d.organization_id = p_org and pc.campaign_id is not null and a.enabled
   group by 1, 2, 3;
$$;
revoke execute on function private.ads_spend_agg(uuid) from public, anon, authenticated;

create or replace function public.traffic_ads(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org);
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 731 then raise exception 'período inválido (máximo 2 anos)' using errcode = '23514'; end if;
  return (
    with oc as (
      select o.id, o.campaign_id, o.conversation_id, o.total_cents, o.received_cents,
             coalesce((select sum(i.quantity * i.unit_cost_cents) from public.order_items i
                        where i.organization_id = p_org and i.order_id = o.id), 0)::bigint as cost_cents
        from public.orders o
       where o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between p_from and p_to
    ), costs as (
      select coalesce(campaign_id::text, 'none') as k, sum(cost_cents) as cost from oc group by 1
    ), sp as (
      select a.external_id as ad, max(a.name) as name, max(a.adset_name) as adset, max(pc.name) as pcampaign,
             sum(d.spend_cents)::bigint as spend, sum(d.impressions)::bigint as imp, sum(d.clicks)::bigint as clk, sum(d.conversations)::bigint as mconv
        from public.ad_platform_ad_daily d
        join public.ad_platform_ads a on a.id = d.platform_ad_id
        join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
        join public.ad_accounts acc on acc.id = pc.ad_account_id
       where d.organization_id = p_org and d.day between p_from and p_to and acc.enabled
         and pc.campaign_id is not null
       group by a.external_id
    ), cv as (
      select v.ad_source_id as ad, count(*) as n, max(v.ad_headline) as headline from public.conversations v
       where v.organization_id = p_org and v.ad_source_id is not null
         and (v.created_at at time zone tz)::date between p_from and p_to
       group by 1
    ), od as (
      select v.ad_source_id as ad, count(*) as n, sum(oc.total_cents) as rev, sum(oc.received_cents) as rec, sum(oc.cost_cents) as cost
        from oc join public.conversations v on v.id = oc.conversation_id and v.organization_id = p_org
       where v.ad_source_id is not null group by 1
    ), keys as (
      select ad from sp union select ad from cv union select ad from od
    ), rows as (
      select k.ad, sp.name, sp.adset, sp.pcampaign, cv.headline,
             coalesce(sp.spend, 0) as spend, coalesce(sp.imp, 0) as imp, coalesce(sp.clk, 0) as clk,
             greatest(coalesce(cv.n, 0), coalesce(sp.mconv, 0)) as conversations, coalesce(od.n, 0) as orders, coalesce(od.rev, 0) as rev,
             coalesce(od.rec, 0) as rec, coalesce(od.cost, 0) as cost
        from keys k left join sp on sp.ad = k.ad left join cv on cv.ad = k.ad left join od on od.ad = k.ad
       order by coalesce(sp.spend, 0) desc, coalesce(od.rev, 0) desc, greatest(coalesce(cv.n, 0), coalesce(sp.mconv, 0)) desc
       limit 100
    )
    select jsonb_build_object(
      'costs', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'cost_cents', cost)) from costs), '[]'::jsonb),
      'ads', coalesce((select jsonb_agg(jsonb_build_object(
          'ad_id', r.ad,
          'name', coalesce(r.name, (select a.name from public.ad_platform_ads a where a.organization_id = p_org and a.external_id = r.ad order by a.updated_at desc limit 1), r.headline),
          'adset', coalesce(r.adset, (select a.adset_name from public.ad_platform_ads a where a.organization_id = p_org and a.external_id = r.ad order by a.updated_at desc limit 1)),
          'campaign', coalesce((select c.name from public.campaigns c where c.id = private.ad_campaign_for(p_org, r.ad)), r.pcampaign),
          'spend_cents', r.spend, 'impressions', r.imp, 'clicks', r.clk,
          'conversations', r.conversations, 'orders', r.orders, 'revenue_cents', r.rev, 'received_cents', r.rec, 'cost_cents', r.cost,
          'profit_cents', r.rev - r.cost - r.spend,
          'roas', case when r.spend > 0 then round(r.rec::numeric / r.spend, 2) end)) from rows r), '[]'::jsonb)
    )
  );
end $$;

create or replace function public.ad_codes_report(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare tz text := private.org_tz(p_org); f date := least(p_from, p_to); t date := greatest(p_from, p_to);
begin
  if not private.has_permission(p_org, 'marketing.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if f is null or t is null then raise exception 'período inválido' using errcode = '22023'; end if;
  if t - f > 731 then f := t - 731; end if;
  return (
    with codes as (
      select ac.*, c.name as campaign_name from public.ad_codes ac join public.campaigns c on c.id = ac.campaign_id
       where ac.organization_id = p_org and c.status <> 'archived'
    ), sp as (
      select ac.id, sum(d.spend_cents)::bigint spend, sum(d.impressions)::bigint imp, sum(d.clicks)::bigint clk, sum(d.conversations)::bigint mconv
        from codes ac
        join public.ad_platform_ads a on a.organization_id = p_org and a.external_id = ac.ad_external_id
        join public.ad_platform_ad_daily d on d.platform_ad_id = a.id and d.day between f and t
        join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
        join public.ad_accounts acc on acc.id = pc.ad_account_id and acc.enabled
       group by ac.id
    ), cv as (
      select ac.id, count(*) n from codes ac
        join public.conversations v on v.organization_id = p_org
         and (v.ad_code_id = ac.id or (ac.ad_external_id is not null and v.ad_source_id = ac.ad_external_id))
       where (v.created_at at time zone tz)::date between f and t
       group by ac.id
    ), od as (
      select ac.id, count(distinct o.id) n, sum(o.total_cents)::bigint rev, sum(o.received_cents)::bigint rec
        from codes ac
        join public.orders o on o.organization_id = p_org and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date between f and t
        left join public.conversations v on v.id = o.conversation_id
       where o.ad_code_id = ac.id
          or (o.ad_code_id is null and (v.ad_code_id = ac.id or (ac.ad_external_id is not null and v.ad_source_id = ac.ad_external_id)))
       group by ac.id
    )
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', k.id, 'code', k.code, 'campaign_id', k.campaign_id, 'campaign', k.campaign_name, 'adset', k.adset_name, 'ad', k.ad_name,
        'ad_id', k.ad_external_id, 'spend_cents', coalesce(sp.spend, 0), 'impressions', coalesce(sp.imp, 0), 'clicks', coalesce(sp.clk, 0),
        'conversations', greatest(coalesce(cv.n, 0), coalesce(sp.mconv, 0)), 'meta_conversations', coalesce(sp.mconv, 0), 'whatsapp_conversations', coalesce(cv.n, 0), 'orders', coalesce(od.n, 0), 'revenue_cents', coalesce(od.rev, 0), 'received_cents', coalesce(od.rec, 0))
      order by k.campaign_name, k.adset_name, k.created_at, k.ad_name), '[]'::jsonb)
      from codes k left join sp on sp.id = k.id left join cv on cv.id = k.id left join od on od.id = k.id
  );
end $$;
