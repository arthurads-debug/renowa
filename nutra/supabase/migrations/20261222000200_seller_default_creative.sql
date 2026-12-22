-- =====================================================================
-- Criativo automático da vendedora: se só há um criativo nas campanhas ligadas a ela (e que contam nos relatórios), a venda já nasce nele.
-- Mais de um criativo, ou nenhuma campanha ligada: nada automático, ela escolhe.
-- =====================================================================
create or replace function private.seller_creative(p_org uuid, p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when count(distinct a.external_id) = 1 then 'ad:' || min(a.external_id) end
    from public.ad_platform_campaigns pc
    join public.ad_accounts acc on acc.id = pc.ad_account_id
    join public.ad_platform_ads a on a.platform_campaign_id = pc.id
   where pc.organization_id = p_org and pc.seller_user_id = p_user and pc.campaign_id is not null
     and acc.enabled and (acc.campaign_scope = 'all' or pc.counted)
$$;
revoke execute on function private.seller_creative(uuid, uuid) from public, anon, authenticated;

-- O da própria pessoa, para a tela de lançar pedido
create or replace function public.my_default_creative(p_org uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_org, 'orders.create') then raise exception 'sem permissão' using errcode = '42501'; end if;
  return private.seller_creative(p_org, auth.uid());
end $$;
revoke execute on function public.my_default_creative(uuid) from public, anon;
grant execute on function public.my_default_creative(uuid) to authenticated, service_role;

-- Código do anúncio da Meta (cria na primeira vez): usado na escolha manual e na automática
create or replace function private.ad_code_for(p_org uuid, ext text) returns public.ad_codes
language plpgsql security definer set search_path = '' as $$
declare ac public.ad_codes; r record; nm text;
begin
  perform pg_advisory_xact_lock(hashtextextended('creative:' || p_org || ext, 0)); -- dois pedidos do mesmo anúncio ao mesmo tempo: um código só
  select * into ac from public.ad_codes where organization_id = p_org and ad_external_id = ext order by created_at limit 1;
  if ac.id is null then
    select a.name, a.adset_name, pc.campaign_id into r
      from public.ad_platform_ads a
      join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
      join public.ad_accounts acc on acc.id = pc.ad_account_id
     where a.organization_id = p_org and a.external_id = ext and acc.enabled and (acc.campaign_scope = 'all' or pc.counted)
     order by (pc.campaign_id is null), a.updated_at desc limit 1;
    if not found then raise exception 'criativo não encontrado' using errcode = 'P0002'; end if;
    if r.campaign_id is null then raise exception 'este anúncio ainda não está ligado a uma campanha (Tráfego › Conexões)' using errcode = '23514'; end if;
    nm := left(coalesce(nullif(trim(r.name), ''), 'Anúncio ' || ext), 120);
    -- outro anúncio com o mesmo nome no mesmo conjunto: o final do ID diferencia
    if exists (select 1 from public.ad_codes where campaign_id = r.campaign_id
                and adset_name = left(coalesce(nullif(trim(r.adset_name), ''), 'Conjunto 1'), 120) and ad_name = nm) then
      nm := left(nm, 80) || ' · ' || right(ext, 30);
    end if;
    insert into public.ad_codes (organization_id, campaign_id, code, adset_name, ad_name, ad_external_id)
    values (p_org, r.campaign_id, private.new_campaign_code(p_org), left(coalesce(nullif(trim(r.adset_name), ''), 'Conjunto 1'), 120), nm, ext)
    returning * into ac;
  end if;
  return ac;
end $$;
revoke execute on function private.ad_code_for(uuid, text) from public, anon, authenticated;

create or replace function public.order_set_creative(p_org uuid, p_order uuid, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare ac public.ad_codes;
begin
  if not (private.has_permission(p_org, 'orders.manage')
          or (private.has_permission(p_org, 'orders.create') and exists (select 1 from public.orders where id = p_order and organization_id = p_org
                and (created_by = auth.uid() or seller_user_id = auth.uid())))) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  perform 1 from public.orders where id = p_order and organization_id = p_org for update;
  if not found then raise exception 'pedido não encontrado' using errcode = 'P0002'; end if;
  if coalesce(p_key, '') = '' then
    update public.orders set ad_code_id = null, campaign_id = null, attribution = null
     where id = p_order and organization_id = p_org and ad_code_id is not null;
    return;
  end if;
  if p_key like 'code:%' then
    select * into ac from public.ad_codes where organization_id = p_org and id::text = substr(p_key, 6);
  elsif p_key like 'ad:%' then
    ac := private.ad_code_for(p_org, substr(p_key, 4));
  end if;
  if ac.id is null then raise exception 'criativo não encontrado' using errcode = 'P0002'; end if;
  update public.orders set ad_code_id = ac.id, campaign_id = ac.campaign_id, attribution = 'manual' where id = p_order and organization_id = p_org;
end $$;

-- Pedido que veio de fora (123log, AfterPay): quando ganha vendedora e não tem origem nenhuma, vai para o criativo dela
alter table public.orders drop constraint orders_attribution_check;
alter table public.orders add constraint orders_attribution_check check (attribution is null or attribution in ('conversation', 'manual', 'seller'));

create or replace function private.orders_seller_creative() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k text; ac public.ad_codes;
begin
  k := private.seller_creative(new.organization_id, new.seller_user_id);
  if k is null then return new; end if;
  ac := private.ad_code_for(new.organization_id, substr(k, 4));
  new.ad_code_id := ac.id; new.campaign_id := ac.campaign_id; new.attribution := 'seller';
  return new;
end $$;
revoke execute on function private.orders_seller_creative() from public, anon, authenticated;
create trigger orders_seller_creative_new before insert on public.orders for each row
  when (new.external_source is not null and new.seller_user_id is not null and new.campaign_id is null and new.ad_code_id is null and new.conversation_id is null)
  execute function private.orders_seller_creative();
create trigger orders_seller_creative_set before update of seller_user_id on public.orders for each row
  when (new.external_source is not null and new.seller_user_id is not null and new.seller_user_id is distinct from old.seller_user_id
        and new.campaign_id is null and new.ad_code_id is null and new.conversation_id is null and new.commercial_status <> 'canceled')
  execute function private.orders_seller_creative();
