-- SOMENTE LOCAL: no Supabase os grants padrão já existem.
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
