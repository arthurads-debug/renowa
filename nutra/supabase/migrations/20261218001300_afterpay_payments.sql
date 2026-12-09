-- =====================================================================
-- AfterPay: pedido pago vira recebimento no Financeiro
-- A AfterPay informa o pagamento (situação "concluido" ou payment_status "paid") e o pedido já fica "recebido",
-- mas o Financeiro soma os recebimentos (public.order_payments), que só a equipe lançava. Agora, quando um pedido da
-- AfterPay passa a "recebido", o recebimento entra sozinho, já conferido (a própria AfterPay confirmou), com a data
-- em que a AfterPay deu o pedido como pago. Os pedidos já pagos ganham o recebimento uma vez (sem duplicar).
-- =====================================================================

create or replace function private.afterpay_payment_on_received() returns trigger
language plpgsql security definer set search_path = '' as $$
declare rest bigint; cur public.orders;
begin
  if new.external_source = 'afterpay' and new.financial_status = 'received' and old.financial_status is distinct from 'received' then
    select * into cur from public.orders where id = new.id;   -- estado no fim da transação
    if cur.id is null or cur.financial_status <> 'received' then return null; end if;
    rest := cur.total_cents - coalesce((select sum(amount_cents) from public.order_payments where order_id = cur.id), 0);
    if rest > 0 then
      insert into public.order_payments (organization_id, order_id, amount_cents, method, paid_at, note, created_by, created_at,
                                         reconciled_at, reconciliation_note)
      values (cur.organization_id, cur.id, rest, 'other', least(coalesce(cur.received_at, now()), now()), 'Pago na AfterPay', null, now(),
              least(coalesce(cur.received_at, now()), now()), 'Confirmado pela AfterPay');
    end if;
  end if;
  return null;
end $$;
revoke execute on function private.afterpay_payment_on_received() from public, anon, authenticated;

-- adiado para o fim da transação: quando a equipe lança o recebimento (order_receive muda o pedido e depois insere o
-- recebimento), o saldo já está zerado aqui e nada é duplicado
create constraint trigger orders_afterpay_payment after update of financial_status on public.orders
  deferrable initially deferred
  for each row execute function private.afterpay_payment_on_received();

-- Pedidos da AfterPay já pagos: um recebimento cada, com o que falta registrar
insert into public.order_payments (organization_id, order_id, amount_cents, method, paid_at, note, created_by, created_at, reconciled_at, reconciliation_note)
select o.organization_id, o.id, o.total_cents - coalesce(p.s, 0), 'other', least(coalesce(o.received_at, o.updated_at), now()), 'Pago na AfterPay', null, now(),
       least(coalesce(o.received_at, o.updated_at), now()), 'Confirmado pela AfterPay'
  from public.orders o
  left join (select order_id, sum(amount_cents) s from public.order_payments group by order_id) p on p.order_id = o.id
 where o.external_source = 'afterpay' and o.financial_status = 'received' and o.total_cents - coalesce(p.s, 0) > 0;
