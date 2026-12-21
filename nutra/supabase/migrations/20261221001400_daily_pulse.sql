-- =====================================================================
-- Placar do meio-dia e das 18h: uma notificação divertida com o faturamento do dia.
-- Gestão (proprietário, administrador, gerente) recebe o placar da empresa; vendedora recebe o próprio.
-- A rotina de cada minuto chama public.daily_pulse_check(); cada horário sai uma vez por dia (daily_pulses),
-- só nos primeiros 30 minutos do horário (se a rotina ficar parada, não chega aviso velho).
-- O tom depende do resultado: meta do dia batida, bom ritmo, ritmo fraco ou placar zerado.
-- Organização de demonstração não recebe.
-- =====================================================================
create table public.daily_pulses (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  day date not null,
  slot smallint not null check (slot in (12, 18)),
  sent_at timestamptz not null default now(),
  recipients integer not null default 0,
  primary key (organization_id, day, slot)
);
alter table public.daily_pulses enable row level security;
create policy daily_pulses_select on public.daily_pulses for select to authenticated using (private.has_permission(organization_id, 'dashboard.read'));
revoke insert, update, delete on public.daily_pulses from anon, authenticated;
grant select on public.daily_pulses to authenticated;

-- frase do dia: varia com o dia, sem sorteio (o mesmo dia e horário dá sempre a mesma)
create or replace function private.pulse_pick(p text[], p_day date, p_slot int) returns text
language sql immutable set search_path = '' as $$
  select p[1 + ((extract(doy from p_day)::int + p_slot) % array_length(p, 1))]
$$;

create or replace function private.pulse_fill(t text, p_cents bigint, p_n bigint, p_name text) returns text
language sql stable set search_path = '' as $$
  select replace(replace(replace(t, '{fat}', private.brl(p_cents)),
         '{ped}', p_n || case when p_n = 1 then ' pedido' else ' pedidos' end),
         '{nome}', coalesce(nullif(p_name, ''), 'campeã'))
$$;

create or replace function public.daily_pulse_check(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = '' as $$
declare
  org record; m record; tz text; loc timestamp; d date; s int; sent int; total int := 0;
  n bigint; c bigint; yc bigint; g record; pct numeric; lvl text; title text; body text; goal_txt text; first_name text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'sem permissão' using errcode = '42501'; end if;
  for org in select o.id from public.organizations o where not o.is_demo loop
    tz := private.org_tz(org.id);
    loc := p_now at time zone tz;
    s := extract(hour from loc)::int;
    continue when s not in (12, 18) or extract(minute from loc) >= 30;
    d := loc::date;
    insert into public.daily_pulses (organization_id, day, slot) values (org.id, d, s) on conflict do nothing;
    continue when not found;
    sent := 0;

    -- placar da empresa: hoje até agora × ontem até a mesma hora
    select count(*), coalesce(sum(o.total_cents), 0) into n, c from public.orders o
     where o.organization_id = org.id and o.commercial_status = 'confirmed' and (o.confirmed_at at time zone tz)::date = d and o.confirmed_at <= p_now;
    select coalesce(sum(o.total_cents), 0) into yc from public.orders o
     where o.organization_id = org.id and o.commercial_status = 'confirmed'
       and (o.confirmed_at at time zone tz) between (d - 1)::timestamp and loc - interval '1 day';
    -- meta do dia da equipe (a primeira ativa), se houver
    select x.name, x.metric, x.target,
           private.metric_value(org.id, x.metric, null, d, d) as actual into g
      from public.goals x
     where x.organization_id = org.id and x.user_id is null and x.recurrence = 'daily' and d between x.period_start and x.period_end and x.target > 0
     order by x.period_start desc limit 1;
    goal_txt := null;
    if g.target is not null then
      pct := g.actual::numeric / g.target;
      lvl := case when g.actual >= g.target then 'goal' when n = 0 then 'zero'
                  when pct >= case s when 12 then 0.4 else 0.75 end then 'good' else 'low' end;
      if lvl <> 'goal' then
        goal_txt := case when g.metric like '%_cents' then private.brl(g.actual) || ' de ' || private.brl(g.target)
                         else g.actual || ' de ' || g.target || ' pedidos' end;
      end if;
    else
      lvl := case when n = 0 then 'zero' when c >= yc then 'good' else 'low' end;
    end if;
    title := case s when 12 then '☀️ Meio-dia' else '🌇 18h' end || case when n > 0 then ' · ' || private.brl(c) else ' no Nutra' end;
    body := private.pulse_fill(private.pulse_pick(case s * 10 + case lvl when 'goal' then 1 when 'good' then 2 when 'low' then 3 else 4 end
      when 121 then array['Eba! Ainda é meio-dia e a meta do dia já foi batida: {fat} em {ped}. Que time! 🏆',
                          'Meio-dia e meta batida?! {fat} em {ped}. O resto do dia é lucro 🎉']
      when 122 then array['Eba, ainda é meio-dia e já temos {fat} de faturamento! 🚀',
                          'Nem deu meio-dia e já são {ped} ({fat}). Tá voando! ✈️',
                          'Almoço com gosto de vitória: {fat} vendidos até agora 🍽️',
                          'Meio-dia, {ped} e {fat} no placar. Esse dia promete! 🔥']
      when 123 then array['Meio-dia! {fat} em {ped} até agora. A tarde é nossa 💪',
                          'Metade do dia, {fat} no caixa. Depois do almoço a gente acelera ⚡',
                          'Já temos {ped} ({fat}). Bora recarregar no almoço e voltar com tudo 🔋']
      when 124 then array['Meio-dia e o placar ainda tá zerado. A primeira venda do dia já tá a caminho 😉',
                          'Nenhuma venda até o meio-dia, mas o jogo só tá no intervalo. Bora virar! ⚽']
      when 181 then array['18h e meta batida! {fat} em {ped}. Pode comemorar 🥳',
                          'Que dia! São 18h e já temos {fat} em {ped}. Meta no bolso 🏆']
      when 182 then array['Fim de tarde com cheirinho de vitória: {fat} em {ped} 🌅',
                          'São 18h e já são {fat} hoje. Que dia, hein? 🔥',
                          '18h em ponto e {ped} no placar ({fat}). Time pegando fogo! 🚀']
      when 183 then array['18h: {fat} em {ped}. Ainda dá tempo de fechar mais umas 😉',
                          'O sol tá indo embora, mas as vendas não: {fat} até agora. Bora pra reta final! 🏁']
      else array['18h e ainda sem vendas hoje. A noite também vende, bora virar esse jogo! 💪',
                 'Placar zerado às 18h. Uma mensagem bem mandada agora pode mudar o dia 😉'] end, d, s), c, n, null)
      || case when goal_txt is not null then ' · Meta do dia: ' || goal_txt || '.' else '' end;

    for m in select ms.user_id from public.memberships ms
              where ms.organization_id = org.id and ms.status = 'active' and ms.role_key in ('owner', 'admin', 'manager') loop
      perform private.notify(org.id, m.user_id, 'pulse.daily', title, body, '/');
      sent := sent + 1;
    end loop;

    -- vendedoras: o próprio placar
    for m in select ms.user_id, coalesce(nullif(split_part(trim(p.full_name), ' ', 1), ''), '') as fname
               from public.memberships ms join public.profiles p on p.id = ms.user_id
              where ms.organization_id = org.id and ms.status = 'active' and ms.role_key = 'seller' loop
      select count(*), coalesce(sum(o.total_cents), 0) into n, c from public.orders o
       where o.organization_id = org.id and o.seller_user_id = m.user_id and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz)::date = d and o.confirmed_at <= p_now;
      select coalesce(sum(o.total_cents), 0) into yc from public.orders o
       where o.organization_id = org.id and o.seller_user_id = m.user_id and o.commercial_status = 'confirmed'
         and (o.confirmed_at at time zone tz) between (d - 1)::timestamp and loc - interval '1 day';
      lvl := case when n = 0 then 'zero' when c >= yc then 'good' else 'low' end;
      title := case s when 12 then '☀️ Meio-dia' else '🌇 18h' end || case when n > 0 then ' · ' || private.brl(c) else '' end;
      body := private.pulse_fill(private.pulse_pick(case s * 10 + case lvl when 'good' then 2 when 'low' then 3 else 4 end
        when 122 then array['Eba, {nome}! Ainda é meio-dia e você já vendeu {fat} em {ped} 🚀',
                            'Meio-dia e {nome} já tá com {fat} no placar. Arrasou! ✨']
        when 123 then array['Meio-dia, {nome}! Você já tem {fat} em {ped}. A tarde vai ser sua 💪',
                            'Bom almoço, {nome}! {fat} até agora, e depois tem mais 😉']
        when 124 then array['Bom almoço, {nome}! A primeira venda do dia vem logo depois 😉',
                            '{nome}, o dia só tá na metade. Bora buscar a primeira venda! 🎯']
        when 182 then array['Que dia, {nome}! São 18h e você já vendeu {fat} em {ped} 🥳',
                            '18h e {nome} brilhando: {fat} hoje 🌟']
        when 183 then array['18h, {nome}: {fat} em {ped} até agora. Bora fechar mais uma antes de descansar? 😉',
                            'Reta final, {nome}! {fat} hoje e ainda dá tempo de mais 🏁']
        else array['{nome}, ainda dá tempo! Uma venda agora e o dia muda 💪',
                   '18h, {nome}. O dia ainda não acabou: bora buscar essa venda! 🎯'] end, d, s), c, n, m.fname);
      perform private.notify(org.id, m.user_id, 'pulse.daily', title, body, '/vendedor');
      sent := sent + 1;
    end loop;

    update public.daily_pulses set recipients = sent where organization_id = org.id and day = d and slot = s;
    total := total + sent;
  end loop;
  return total;
end $$;
revoke execute on function public.daily_pulse_check(timestamptz) from public, anon, authenticated;
grant execute on function public.daily_pulse_check(timestamptz) to service_role;
