-- =====================================================================
-- Processamento dos eventos (automações) sem worker separado:
-- o Supabase chama a rota /nutra/api/cron/outbox a cada minuto (pg_cron + pg_net).
-- A rota só processa eventos pendentes (idempotente); chamar a mais não duplica nada.
-- Em bancos sem pg_cron/pg_net (testes locais) nada é criado.
-- =====================================================================
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net')
     and current_database() = 'postgres' and exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    create extension if not exists pg_net;
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'nutra-outbox';
    perform cron.schedule('nutra-outbox', '* * * * *',
      $job$select net.http_get(url := 'https://renowa-theta.vercel.app/nutra/api/cron/outbox', timeout_milliseconds := 55000)$job$);
  end if;
end $$;
