-- =====================================================================
-- Mapa de vendas: pedidos recém-lançados também aparecem
-- Antes só entravam pedidos já enviados; agora o pedido confirmado aguardando envio também vira ponto
-- (categoria "a enviar ou a caminho") e o endereço dele também é localizado na rua.
-- Mesmas funções, só sem o filtro "logistics_status <> 'awaiting_shipment'".
-- =====================================================================
do $m$
declare f regprocedure; d text; anchor text := 'and o.logistics_status <> ''awaiting_shipment''';
begin
  foreach f in array array['public.sales_map(uuid, date, date)'::regprocedure, 'public.sales_map_orders(uuid, date, date)'::regprocedure,
                           'public.geo_address_pending(integer)'::regprocedure] loop
    d := pg_get_functiondef(f);
    if (length(d) - length(replace(d, anchor, ''))) / length(anchor) <> 1 then raise exception '%: filtro não encontrado', f; end if;
    execute replace(d, anchor, '');
  end loop;
end $m$;
