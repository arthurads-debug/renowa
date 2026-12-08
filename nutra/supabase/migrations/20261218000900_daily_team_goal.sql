-- =====================================================================
-- Meta que se repete todo dia (ex.: "10 pedidos por dia" da equipe), mostrada no modo TV.
-- A meta continua valendo entre o início e o fim; com recurrence = 'daily' o progresso é sempre o de hoje
-- (fuso da organização), em vez da soma do período inteiro.
-- =====================================================================

alter table public.goals
  add column recurrence text not null default 'none' check (recurrence in ('none', 'daily'));

drop function public.goal_progress(uuid);
create function public.goal_progress(p_org uuid)
returns table (goal_id uuid, name text, metric text, user_id uuid, user_name text, period_start date, period_end date, target bigint, actual bigint, recurrence text)
language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone private.org_tz(p_org))::date;
begin
  if not private.is_member(p_org) then raise exception 'sem permissão' using errcode = '42501'; end if;
  return query
    select g.id, g.name, g.metric, g.user_id, coalesce(p.full_name, p.email), g.period_start, g.period_end, g.target,
           case when g.recurrence = 'daily'
                then (case when today between g.period_start and g.period_end then private.metric_value(p_org, g.metric, g.user_id, today, today) else 0 end)
                else private.metric_value(p_org, g.metric, g.user_id, g.period_start, g.period_end) end,
           g.recurrence
      from public.goals g left join public.profiles p on p.id = g.user_id
     where g.organization_id = p_org
       and (g.user_id is null or g.user_id = auth.uid() or private.has_permission(p_org, 'team.read') or private.has_permission(p_org, 'goals.manage'))
     order by g.period_end desc, g.name;
end $$;
revoke execute on function public.goal_progress(uuid) from public, anon;
grant execute on function public.goal_progress(uuid) to authenticated, service_role;
