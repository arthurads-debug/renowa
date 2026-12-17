-- AfterPay: data real da venda para pedidos que o Nutra conheceu pelo aviso (webhook).
-- O aviso não traz a data de criação do pedido; um pedido antigo que chega já "concluído"/"furtado"
-- era criado com a hora do aviso e aparecia como venda de hoje. A listagem da API traz `created_at`:
-- quando ela é mais antiga que a gravada, a data do pedido (e a confirmação gravada junto) volta para ela.

create or replace function public.afterpay_set_created(p_org uuid, p_code text, p_created timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_new timestamptz := least(p_created, now()); n int;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_created is null or p_code is null then return false; end if;
  update public.orders
     set confirmed_at = case when confirmed_at = created_at then v_new else confirmed_at end,
         created_at = v_new
   where organization_id = p_org and external_source = 'afterpay' and external_code = upper(trim(p_code))
     and created_at > v_new + interval '1 minute';
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.afterpay_set_created(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.afterpay_set_created(uuid, text, timestamptz) to service_role;

-- Pedidos já gravados assim (desde 10/12/2026): a próxima conferência relê a listagem a partir dessa data.
update private.afterpay_links set sync_cursor = '2026-12-10T00:00:00Z', sync_page = 1
 where history_done_at is not null and (sync_cursor is null or sync_cursor > '2026-12-10T00:00:00Z');
