-- =====================================================================
-- AfterPay: códigos reais não têm hífen (ex.: ORDKS75YC); o exemplo da documentação mostrava ORD-....
-- Aceita os dois formatos e recomeça a importação do histórico onde nada tinha entrado.
-- =====================================================================
alter table public.orders drop constraint orders_external_code_check;
alter table public.orders add constraint orders_external_code_check
  check (external_code is null or external_code ~ '^[A-Z0-9][A-Z0-9-]{2,40}$');
alter table public.afterpay_people drop constraint afterpay_people_code_check;
alter table public.afterpay_people add constraint afterpay_people_code_check check (code ~ '^[A-Z0-9][A-Z0-9-]{2,40}$');

-- afterpay_apply: mesma função, só a regra do código (pedido e pessoa) muda
do $m$
declare d text;
begin
  d := pg_get_functiondef('public.afterpay_apply(uuid, text, text, jsonb, jsonb, timestamptz, boolean)'::regprocedure);
  if position('^[A-Z]{2,4}-[A-Z0-9-]{2,40}$' in d) = 0 then raise exception 'afterpay_apply: regra antiga não encontrada'; end if;
  execute replace(d, '^[A-Z]{2,4}-[A-Z0-9-]{2,40}$', '^[A-Z0-9][A-Z0-9-]{2,40}$');
end $m$;

update private.afterpay_links l set history_done_at = null, sync_cursor = null, sync_page = 1, last_sync_at = null
 where not exists (select 1 from public.orders o where o.organization_id = l.organization_id and o.external_source = 'afterpay');
