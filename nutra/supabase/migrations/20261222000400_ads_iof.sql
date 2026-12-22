-- =====================================================================
-- Gasto com anúncios em moeda estrangeira: cotação do dia + IOF. O IOF usado fica guardado junto da cotação (350 = 3,5%);
-- 0 = dia importado antes desta regra, que se acerta na próxima leitura da conta.
-- =====================================================================
alter table public.ad_fx_daily add column iof_bp integer not null default 0 check (iof_bp between 0 and 10000);

create or replace function public.ad_fx_store(p_org uuid, p_account uuid, p_rows jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not private.ads_allowed(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  if not exists (select 1 from public.ad_accounts where id = p_account and organization_id = p_org) then
    raise exception 'conta não encontrada' using errcode = 'P0002';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then raise exception 'lista inválida' using errcode = '23514'; end if;
  insert into public.ad_fx_daily (ad_account_id, organization_id, day, currency, rate, quote_date, bulletin, iof_bp)
  select p_account, p_org, (x->>'day')::date, x->>'currency', (x->>'rate')::numeric, (x->>'quote_date')::date, x->>'bulletin', coalesce((x->>'iof_bp')::int, 0)
    from jsonb_array_elements(p_rows) x
  on conflict (ad_account_id, day) do update
     set currency = excluded.currency, rate = excluded.rate, quote_date = excluded.quote_date, bulletin = excluded.bulletin, iof_bp = excluded.iof_bp
   where (public.ad_fx_daily.currency, public.ad_fx_daily.rate, public.ad_fx_daily.quote_date, public.ad_fx_daily.bulletin, public.ad_fx_daily.iof_bp)
         is distinct from (excluded.currency, excluded.rate, excluded.quote_date, excluded.bulletin, excluded.iof_bp);
  get diagnostics n = row_count;
  return n;
end $$;
