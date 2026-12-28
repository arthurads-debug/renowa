-- =====================================================================
-- Criativo automático: havendo campanha ativa ligada à vendedora, só os anúncios das ativas valem.
-- Assim a troca de campanha (a antiga pausada, a nova no ar) não para a marcação. Todas pausadas: vale a regra de antes.
-- Mais de um anúncio entre as que valem: nada automático, ela escolhe.
-- =====================================================================
create or replace function private.seller_creative(p_org uuid, p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  with ads as (
    select a.external_id, coalesce(pc.status in ('ACTIVE', 'ENABLED'), false) as live
      from public.ad_platform_campaigns pc
      join public.ad_accounts acc on acc.id = pc.ad_account_id
      join public.ad_platform_ads a on a.platform_campaign_id = pc.id
     where pc.organization_id = p_org and pc.seller_user_id = p_user and pc.campaign_id is not null
       and acc.enabled and (acc.campaign_scope = 'all' or pc.counted)
  )
  select case when count(distinct external_id) = 1 then 'ad:' || min(external_id) end
    from ads where live or not exists (select 1 from ads where live)
$$;
revoke execute on function private.seller_creative(uuid, uuid) from public, anon, authenticated;
