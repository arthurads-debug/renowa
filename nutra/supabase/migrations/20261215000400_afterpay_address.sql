-- =====================================================================
-- AfterPay: o aviso do webhook traz o endereço; pedido já importado (a listagem não traz endereço) e ainda sem
-- endereço passa a recebê-lo no próximo aviso. Endereço existente nunca é sobrescrito.
-- Mesma função, um bloco a mais logo após "pedido atualizado".
-- =====================================================================
do $m$
declare d text; anchor text := 'res := ''pedido atualizado'';';
begin
  d := pg_get_functiondef('public.afterpay_apply(uuid, text, text, jsonb, jsonb, timestamptz, boolean)'::regprocedure);
  if (length(d) - length(replace(d, anchor, ''))) / length(anchor) <> 1 then raise exception 'afterpay_apply: ponto de inserção não encontrado'; end if;
  execute replace(d, anchor, anchor || $r$
    if o.shipping_address is null and nullif(trim(ad ->> 'line'), '') is not null then
      line := trim(ad ->> 'line');
      zip := regexp_replace(coalesce(ad ->> 'zip', ''), '[^0-9]', '', 'g'); if length(zip) <> 8 then zip := null; end if;
      street := line; num := null;
      if line ~ '^(.+?)[,\s]+(n[º°o.]?\s*)?([0-9]+[A-Za-z]?|S/?N)$' then
        street := (regexp_match(line, '^(.+?)[,\s]+(n[º°o.]?\s*)?([0-9]+[A-Za-z]?|S/?N)$'))[1];
        num := (regexp_match(line, '^(.+?)[,\s]+(n[º°o.]?\s*)?([0-9]+[A-Za-z]?|S/?N)$'))[3];
      end if;
      update public.orders set shipping_address = jsonb_strip_nulls(jsonb_build_object('zip', zip, 'street', left(street, 200), 'number', left(num, 20),
        'complement', left(nullif(trim(ad ->> 'complement'), ''), 120), 'district', left(nullif(trim(ad ->> 'neighborhood'), ''), 120),
        'city', left(nullif(trim(ad ->> 'city'), ''), 120), 'state', nullif(upper(left(trim(coalesce(ad ->> 'state', '')), 2)), '')))
       where id = oid;
      o.shipping_address := '{}'::jsonb;
    end if;$r$);
end $m$;
