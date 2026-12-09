-- =====================================================================
-- "A receber" sem os pedidos que voltam ao remetente
-- Pedido que a transportadora está devolvendo (ou já devolveu) e ainda não foi pago não vai ser pago: contá-lo em
-- "A receber" inflava o número (em 09/12/2026, 32 pedidos e R$ 17.016 na organização real, quase todos com mais de 30 dias).
-- Agora "A receber" (Visão geral e Financeiro) deixa esses pedidos de fora e eles aparecem à parte, em
-- returning_cents / returning_count. Nada muda nos pedidos: se um deles for pago, entra no recebido como sempre.
-- As funções são corrigidas pelo próprio texto (âncora conferida: aparece uma vez em cada uma).
-- =====================================================================

do $$
declare
  fn text; def text; n int;
  anchor constant text := $a$'to_receive_cents', (select coalesce(sum(total_cents - received_cents), 0) from conf where financial_status in ('to_receive', 'partially_received')),$a$;
  repl constant text := $r$'to_receive_cents', (select coalesce(sum(total_cents - received_cents), 0) from conf where financial_status in ('to_receive', 'partially_received') and logistics_status not in ('returning', 'returned')),
      'returning_cents', (select coalesce(sum(total_cents - received_cents), 0) from conf where financial_status in ('to_receive', 'partially_received') and logistics_status in ('returning', 'returned')),
      'returning_count', (select count(*) from conf where financial_status in ('to_receive', 'partially_received') and logistics_status in ('returning', 'returned')),$r$;
begin
  foreach fn in array array['public.dashboard_summary(uuid,date,date)', 'public.dashboard_summary(uuid)',
                            'public.finance_summary(uuid,date,date)', 'public.finance_summary(uuid)'] loop
    def := pg_get_functiondef(fn::regprocedure);
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    if n <> 1 then raise exception '% : âncora de "A receber" encontrada % vez(es)', fn, n; end if;
    execute replace(def, anchor, repl);
  end loop;
end $$;
