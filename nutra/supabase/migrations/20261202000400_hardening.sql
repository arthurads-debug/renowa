-- Endurecimento apontado pelos advisors do Supabase:
-- 1) RPCs security definer não podem ser chamadas sem login (o Supabase concede EXECUTE a PUBLIC/anon por padrão).
-- 2) search_path fixo em todas as funções.
revoke execute on function public.create_organization(text, text) from public, anon;
revoke execute on function public.add_member_by_email(uuid, text, text) from public, anon;
revoke execute on function public.audit_verify_chain(uuid) from public, anon;
revoke execute on function public.my_permissions(uuid) from public, anon;
revoke execute on function public.monitoring_summary(uuid) from public, anon;
grant execute on function public.create_organization(text, text) to authenticated, service_role;
grant execute on function public.add_member_by_email(uuid, text, text) to authenticated, service_role;
grant execute on function public.audit_verify_chain(uuid) to authenticated, service_role;
grant execute on function public.my_permissions(uuid) to authenticated, service_role;
grant execute on function public.monitoring_summary(uuid) to authenticated, service_role;

alter function private.audit_canonical(public.audit_logs) set search_path = '';
alter function private.audit_immutable() set search_path = '';
alter function private.touch_updated_at() set search_path = '';
