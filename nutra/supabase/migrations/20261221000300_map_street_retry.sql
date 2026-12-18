-- =====================================================================
-- Mapa de vendas: refaz a busca dos endereços que ficaram sem ponto.
-- Até aqui o leitor do OpenStreetMap descartava toda resposta de rua (no formato jsonv2 o campo é "category", não "class"),
-- então só sobravam os endereços com o número exato. Esvazia só as falhas guardadas: a rotina busca de novo, 3 por minuto.
-- O cache não guarda dado de cliente e nenhum pedido é alterado.
-- =====================================================================
delete from private.geo_address where lat is null;
