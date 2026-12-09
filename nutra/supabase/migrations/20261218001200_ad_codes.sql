-- =====================================================================
-- Rastreio por criativo (código do anúncio)
-- Cada criativo de uma campanha ganha um código curto (ex.: K7P2Q). O código vai:
--   1) no nome do anúncio no Gerenciador, entre colchetes: "Depoimento Maria [K7P2Q]";
--   2) na mensagem pronta do anúncio de WhatsApp: "Olá! Quero saber mais #K7P2Q".
-- Quando a importação diária traz o anúncio, o código no nome liga sozinho o ID do anúncio ao criativo,
-- ao conjunto e à campanha (gasto por criativo). Quando o pedido é feito, quem atende cola a mensagem do
-- cliente (ou só o código) e a venda fica ligada ao criativo. Com o WhatsApp oficial conectado, o código
-- na primeira mensagem e o clique do anúncio fazem isso sozinhos.
-- =====================================================================

create table public.ad_codes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid not null,
  code text not null check (code ~ '^[A-Z0-9]{4,8}$'),
  adset_name text not null check (length(trim(adset_name)) between 1 and 120),
  ad_name text not null check (length(trim(ad_name)) between 1 and 120),
  ad_external_id text check (ad_external_id is null or ad_external_id ~ '^[A-Za-z0-9_.:-]{1,80}$'),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (organization_id, id),
  unique (campaign_id, adset_name, ad_name),
  foreign key (organization_id, campaign_id) references public.campaigns(organization_id, id) on delete cascade
);
create index ad_codes_ad on public.ad_codes (organization_id, ad_external_id) where ad_external_id is not null;
create trigger ad_codes_touch before update on public.ad_codes for each row execute function private.touch_updated_at();
create trigger ad_codes_audit after insert or update or delete on public.ad_codes for each row execute function private.audit_emit('ad_code');
alter table public.ad_codes enable row level security;
create policy ad_codes_select on public.ad_codes for select to authenticated using (private.has_permission(organization_id, 'marketing.read'));
grant select on public.ad_codes to authenticated;
grant all on public.ad_codes to service_role;

alter table public.orders add column ad_code_id uuid references public.ad_codes(id) on delete set null;
alter table public.conversations add column ad_code_id uuid references public.ad_codes(id) on delete set null;
create index orders_ad_code on public.orders (ad_code_id) where ad_code_id is not null;
create index conversations_ad_code on public.conversations (ad_code_id) where ad_code_id is not null;

-- Código novo, sem repetir os das campanhas nem os dos criativos
create or replace function private.new_campaign_code(p_org uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare cd text; tries int := 0;
begin
  loop
    cd := upper(substr(translate(encode(extensions.gen_random_bytes(8), 'base64'), '+/=0O1I', ''), 1, 5));
    exit when length(cd) = 5 and cd ~ '[0-9]'
      and not exists (select 1 from public.campaigns where organization_id = p_org and code = cd)
      and not exists (select 1 from public.ad_codes where organization_id = p_org and code = cd);
    tries := tries + 1;
    if tries > 80 then raise exception 'não foi possível gerar o código' using errcode = '23514'; end if;
  end loop;
  return cd;
end $$;

-- Código citado num texto ("Olá! Quero saber mais #K7P2Q", "k7p2q", "[K7P2Q]"): primeiro os com # ou [ ], depois palavras soltas
-- de 5 a 8 letras/números com pelo menos um número (para não confundir com palavras comuns).
create or replace function private.ad_code_find(p_org uuid, p_text text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m text[]; t text := upper(coalesce(p_text, '')); ac public.ad_codes; cid uuid;
begin
  for m in select x from regexp_matches(t, '[#\[]([A-Z0-9]{4,8})\]?', 'g') x
           union all select x from regexp_matches(t, '(?:^|[^A-Z0-9#\[])([A-Z0-9]{5,8})(?=$|[^A-Z0-9])', 'g') x loop
    if m[1] !~ '[0-9]' and t !~ ('[#\[]' || m[1]) then continue; end if;
    select a.* into ac from public.ad_codes a join public.campaigns c on c.id = a.campaign_id
     where a.organization_id = p_org and a.code = m[1] and c.status <> 'archived';
    if ac.id is not null then return jsonb_build_object('ad_code_id', ac.id, 'campaign_id', ac.campaign_id, 'code', ac.code); end if;
    select id into cid from public.campaigns where organization_id = p_org and code = m[1] and status <> 'archived';
    if cid is not null then return jsonb_build_object('ad_code_id', null, 'campaign_id', cid, 'code', m[1]); end if;
  end loop;
  return null;
end $$;

-- Liga anúncios importados que têm o código no nome (ou já são conhecidos) ao criativo e à campanha
create or replace function private.ad_codes_autolink(p_org uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; k integer := 0;
begin
  for r in
    select distinct on (a.external_id) a.external_id, a.platform_campaign_id, ac.id as code_id, ac.campaign_id
      from public.ad_platform_ads a
      join public.ad_codes ac on ac.organization_id = p_org
       and upper(a.name) ~ ('(\[|#)' || ac.code || '(\]|$|[^A-Z0-9])')
     where a.organization_id = p_org
     order by a.external_id, a.updated_at desc
  loop
    update public.ad_codes set ad_external_id = r.external_id
     where id = r.code_id and ad_external_id is distinct from r.external_id;
    if found then k := k + 1; end if;
    update public.campaigns set ad_ids = array(select distinct unnest(ad_ids || r.external_id))
     where id = r.campaign_id and not (r.external_id = any(ad_ids)) and cardinality(ad_ids) < 200;
    -- campanha da plataforma ainda sem ligação (ou ligada sozinha a outra): passa a contar na campanha dos códigos
    update public.ad_platform_campaigns pc set campaign_id = r.campaign_id
     where pc.id = r.platform_campaign_id and pc.link_mode = 'auto' and pc.campaign_id is distinct from r.campaign_id;
    -- conversas que chegaram por esse anúncio (WhatsApp oficial) passam a contar no criativo
    update public.conversations set ad_code_id = r.code_id
     where organization_id = p_org and ad_source_id = r.external_id and ad_code_id is null;
  end loop;
  perform private.attribute_imported_ads(p_org);
  return k;
end $$;

create or replace function private.ad_codes_on_ad() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.name ~ '[#\[][A-Za-z0-9]{4,8}' then perform private.ad_codes_autolink(new.organization_id); end if;
  return null;
end $$;
-- roda antes de ads_autolink (que fica no fim de ad_sync_store), então a campanha da Meta não ganha uma duplicada
create trigger ad_platform_ads_codes after insert or update of name on public.ad_platform_ads
  for each row execute function private.ad_codes_on_ad();

-- Montar o rastreio: campanha (pelo nome do Gerenciador) + uma linha por criativo {adset, ad}
create or replace function public.ad_codes_create(p_org uuid, p_campaign_name text, p_items jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare cid uuid; nm text := left(trim(coalesce(p_campaign_name, '')), 120); x jsonb; s text; a text;
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  if length(nm) < 2 then raise exception 'informe o nome da campanha' using errcode = '23514'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'informe ao menos um criativo' using errcode = '23514'; end if;
  if jsonb_array_length(p_items) > 100 then raise exception 'no máximo 100 criativos por vez' using errcode = '23514'; end if;
  select id into cid from public.campaigns where organization_id = p_org and lower(name) = lower(nm) and status <> 'archived'
   order by created_at limit 1;
  if cid is null then
    insert into public.campaigns (organization_id, name, platform, code, utm_source, utm_medium)
    values (p_org, nm, 'meta', private.new_campaign_code(p_org), 'facebook', 'paid_social') returning id into cid;
  end if;
  for x in select * from jsonb_array_elements(p_items) loop
    s := left(trim(coalesce(x->>'adset', '')), 120); a := left(trim(coalesce(x->>'ad', '')), 120);
    if s = '' or a = '' then raise exception 'cada linha precisa de conjunto e criativo' using errcode = '23514'; end if;
    insert into public.ad_codes (organization_id, campaign_id, code, adset_name, ad_name)
    values (p_org, cid, private.new_campaign_code(p_org), s, a)
    on conflict (campaign_id, adset_name, ad_name) do nothing;
  end loop;
  perform private.ad_codes_autolink(p_org);
  return cid;
end $$;

create or replace function public.ad_code_delete(p_org uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'marketing.manage') then raise exception 'sem permissão' using errcode = '42501'; end if;
  delete from public.ad_codes where id = p_id and organization_id = p_org;
  if not found then raise exception 'código não encontrado' using errcode = 'P0002'; end if;
end $$;

-- Origem do pedido pela mensagem do cliente ou pelo código. Texto vazio tira a origem.
create or replace function public.order_set_ad_code(p_org uuid, p_order uuid, p_text text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare f jsonb;
begin
  -- quem gerencia pedidos, ou quem criou/vende o próprio pedido
  if not (private.has_permission(p_org, 'orders.manage')
          or (private.has_permission(p_org, 'orders.create') and exists (select 1 from public.orders where id = p_order and organization_id = p_org
                and (created_by = auth.uid() or seller_user_id = auth.uid())))) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if coalesce(trim(p_text), '') = '' then
    update public.orders set ad_code_id = null, campaign_id = null, attribution = null where id = p_order and organization_id = p_org;
    if not found then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
    return null;
  end if;
  if length(p_text) > 4000 then raise exception 'texto muito longo' using errcode = '23514'; end if;
  f := private.ad_code_find(p_org, p_text);
  if f is null then raise exception 'nenhum código de anúncio encontrado no texto' using errcode = 'P0002'; end if;
  update public.orders set ad_code_id = (f->>'ad_code_id')::uuid, campaign_id = (f->>'campaign_id')::uuid, attribution = 'manual'
   where id = p_order and organization_id = p_org;
  if not found then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  return f;
end $$;

-- Origem de um pedido (para a tela do pedido)
create or replace function public.order_ad_origin(p_org uuid, p_order uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'orders.read') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return (select jsonb_build_object('code', ac.code, 'ad', ac.ad_name, 'adset', ac.adset_name, 'campaign', c.name)
            from public.orders o
            left join public.conversations v on v.id = o.conversation_id
            join public.ad_codes ac on ac.id = coalesce(o.ad_code_id, v.ad_code_id)
            join public.campaigns c on c.id = ac.campaign_id
           where o.id = p_order and o.organization_id = p_org);
end $$;

-- Resultado por criativo no período: gasto (importado da Meta), conversas, pedidos confirmados, faturado, recebido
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
      select ac.id, sum(d.spend_cents)::bigint spend, sum(d.impressions)::bigint imp, sum(d.clicks)::bigint clk
        from codes ac
        join public.ad_platform_ads a on a.organization_id = p_org and a.external_id = ac.ad_external_id
        join public.ad_platform_ad_daily d on d.platform_ad_id = a.id and d.day between f and t
        join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
        join public.ad_accounts acc on acc.id = pc.ad_account_id and acc.enabled and acc.currency = 'BRL'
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
        'conversations', coalesce(cv.n, 0), 'orders', coalesce(od.n, 0), 'revenue_cents', coalesce(od.rev, 0), 'received_cents', coalesce(od.rec, 0))
      order by k.campaign_name, k.adset_name, k.created_at, k.ad_name), '[]'::jsonb)
      from codes k left join sp on sp.id = k.id left join cv on cv.id = k.id left join od on od.id = k.id
  );
end $$;

-- Mensagem que chega pelo WhatsApp oficial: além da campanha, guarda o criativo (código ou clique do anúncio)
create or replace function public.conversation_attribute_inbound(p_org uuid, p_wa_id text, p_body text,
  p_ad_source_id text default null, p_ad_source_type text default null, p_ctwa_clid text default null, p_ad_headline text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c public.conversations;
  camp uuid;
  acid uuid;
  how text;
  fnd jsonb;
begin
  select * into c from public.conversations where organization_id = p_org and channel = 'whatsapp' and contact_wa_id = p_wa_id for update;
  if c.id is null then return null; end if;
  if p_ad_source_id is not null and c.ad_source_id is null then
    update public.conversations set ad_source_id = left(p_ad_source_id, 80), ad_source_type = left(p_ad_source_type, 20),
           ad_ctwa_clid = left(p_ctwa_clid, 300), ad_headline = left(p_ad_headline, 300)
     where id = c.id;
  end if;
  if c.ad_code_id is null and p_ad_source_id is not null then
    select id into acid from public.ad_codes where organization_id = p_org and ad_external_id = p_ad_source_id limit 1;
    if acid is not null then update public.conversations set ad_code_id = acid where id = c.id; end if;
  end if;
  if c.campaign_id is not null then return c.campaign_id; end if;
  if p_ad_source_id is not null then
    camp := private.ad_campaign_for(p_org, p_ad_source_id);
    how := 'ad_referral';
  end if;
  if camp is null and p_body is not null then
    fnd := private.ad_code_find(p_org, p_body);
    if fnd is not null then
      camp := (fnd->>'campaign_id')::uuid;
      if fnd->>'ad_code_id' is not null and acid is null then
        update public.conversations set ad_code_id = (fnd->>'ad_code_id')::uuid where id = c.id and ad_code_id is null;
      end if;
    end if;
    how := 'code';
  end if;
  if camp is null then return null; end if;
  update public.conversations set campaign_id = camp, attribution = how, attributed_at = now() where id = c.id;
  update public.orders set campaign_id = camp, attribution = 'conversation'
   where organization_id = p_org and conversation_id = c.id and campaign_id is null;
  return camp;
end $$;

revoke execute on function private.ad_code_find(uuid, text), private.ad_codes_autolink(uuid) from public, anon, authenticated;
grant execute on function private.ad_code_find(uuid, text), private.ad_codes_autolink(uuid) to service_role;
revoke execute on function public.ad_codes_create(uuid, text, jsonb), public.ad_code_delete(uuid, uuid), public.order_set_ad_code(uuid, uuid, text),
  public.order_ad_origin(uuid, uuid), public.ad_codes_report(uuid, date, date) from public, anon;
grant execute on function public.ad_codes_create(uuid, text, jsonb), public.ad_code_delete(uuid, uuid), public.order_set_ad_code(uuid, uuid, text),
  public.order_ad_origin(uuid, uuid), public.ad_codes_report(uuid, date, date) to authenticated, service_role;
revoke execute on function public.conversation_attribute_inbound(uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_attribute_inbound(uuid, text, text, text, text, text, text) to service_role;
