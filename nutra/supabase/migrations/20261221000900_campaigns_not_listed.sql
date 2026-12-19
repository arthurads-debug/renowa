-- =====================================================================
-- Campanha excluída ou arquivada na Meta some da lista da conta. Antes ela ficava com o último status lido
-- (às vezes "Ativa") para sempre; agora é marcada como NOT_LISTED. Se voltar para a lista, o status volta junto.
-- =====================================================================
create or replace function public.ad_campaigns_status_store(p_org uuid, p_account uuid, p_rows jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not private.ads_allowed(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  if not exists (select 1 from public.ad_accounts where id = p_account and organization_id = p_org) then raise exception 'conta não encontrada' using errcode = 'P0002'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then raise exception 'lista inválida' using errcode = '23514'; end if;
  insert into public.ad_platform_campaigns (organization_id, ad_account_id, external_id, name, status, status_at)
  select distinct on (x->>'id') p_org, p_account, x->>'id', left(coalesce(nullif(trim(x->>'name'), ''), x->>'id'), 300),
         case when x->>'status' ~ '^[A-Z_]{1,40}$' then x->>'status' end, now()
    from jsonb_array_elements(p_rows) x
   where coalesce(x->>'id', '') ~ '^[A-Za-z0-9_-]{1,40}$'
   order by x->>'id'
  on conflict (ad_account_id, external_id) do update
     set name = excluded.name, status = excluded.status, status_at = excluded.status_at;
  get diagnostics n = row_count;
  -- a leitura para em 2.000 campanhas (10 páginas de 200): com a lista cortada, não dá para saber quem sumiu
  if jsonb_array_length(p_rows) < 2000 then
    update public.ad_platform_campaigns c set status = 'NOT_LISTED', status_at = now()
     where c.ad_account_id = p_account and c.status is distinct from 'NOT_LISTED'
       and not exists (select 1 from jsonb_array_elements(p_rows) x where x->>'id' = c.external_id);
  end if;
  return n;
end $$;
