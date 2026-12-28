-- As conversas da ZiveChatz são as mesmas que a Meta já conta nos anúncios: não somam de novo em
-- "Conversas iniciadas" e "Custo por conversa", nem no Tracking (lá não vem a origem). O gráfico por horário continua com elas.
do $$
declare f regprocedure; d text; a text; b text;
begin
  for f, a, b in values
    ('public.marketing_report'::regproc::oid::regprocedure, $q$from public.conversations c
       where c.organization_id = p_org and$q$, $q$from public.conversations c
       where c.organization_id = p_org and c.source is distinct from 'zivechatz' and$q$),
    ('public.tracking_summary'::regproc::oid::regprocedure, $q$select * from public.conversations where organization_id = p_org and$q$,
      $q$select * from public.conversations where organization_id = p_org and source is distinct from 'zivechatz' and$q$)
  loop
    d := pg_get_functiondef(f);
    if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'trecho esperado não encontrado em %', f; end if;
    execute replace(d, a, b);
  end loop;
end $$;
