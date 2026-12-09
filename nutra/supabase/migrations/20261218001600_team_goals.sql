-- =====================================================================
-- Metas da equipe do dia, da semana e do mês (Equipe › Metas → modo TV)
-- A meta que se repete passa a ter três ritmos: 'daily' (progresso de hoje), 'weekly' (de segunda até hoje) e
-- 'monthly' (do dia 1º até hoje), sempre no fuso da organização e dentro do início/fim da meta.
-- =====================================================================

alter table public.goals drop constraint if exists goals_recurrence_check;
alter table public.goals add constraint goals_recurrence_check check (recurrence in ('none', 'daily', 'weekly', 'monthly'));

create or replace function public.goal_progress(p_org uuid)
returns table (goal_id uuid, name text, metric text, user_id uuid, user_name text, period_start date, period_end date, target bigint, actual bigint, recurrence text)
language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone private.org_tz(p_org))::date;
begin
  if not private.is_member(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query
    select g.id, g.name, g.metric, g.user_id, coalesce(p.full_name, p.email), g.period_start, g.period_end, g.target,
           case when g.recurrence = 'none' then private.metric_value(p_org, g.metric, g.user_id, g.period_start, g.period_end)
                when today not between g.period_start and g.period_end then 0
                else private.metric_value(p_org, g.metric, g.user_id,
                       greatest(g.period_start, case g.recurrence when 'weekly' then date_trunc('week', today)::date
                                                                  when 'monthly' then date_trunc('month', today)::date
                                                                  else today end),
                       today) end,
           g.recurrence
      from public.goals g left join public.profiles p on p.id = g.user_id
     where g.organization_id = p_org
       and (g.user_id is null or g.user_id = auth.uid() or private.has_permission(p_org, 'team.read') or private.has_permission(p_org, 'goals.manage'))
     order by g.period_end desc, g.name;
end $$;
revoke execute on function public.goal_progress(uuid) from public, anon;
grant execute on function public.goal_progress(uuid) to authenticated, service_role;
