-- =====================================================================
-- Em atendimento: na ZiveChatz o cliente passa pelo funil automático e, no fim, a atendente assume.
-- A ZiveChatz não informa quem escreveu (robô ou pessoa), então a marca sai das mensagens:
--   funnel_ended_at = saiu a última mensagem fixa do funil (texto guardado na conexão);
--   attended_at     = primeira mensagem enviada depois dela que não é a própria mensagem do funil.
-- =====================================================================
alter table public.conversations add column funnel_ended_at timestamptz, add column attended_at timestamptz;
create index conversations_funnel_ended on public.conversations (organization_id, last_message_at desc) where funnel_ended_at is not null;
alter table private.zive_links add column funnel_end text check (length(funnel_end) between 8 and 300);

create or replace function private.msg_key(v text) returns text language sql immutable set search_path = '' as $$
  select lower(trim(regexp_replace(coalesce(v, ''), '\s+', ' ', 'g')))
$$;

-- Recalcula uma conversa (p_conv) ou todas da organização
create or replace function private.zive_mark(p_org uuid, p_conv uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  select private.msg_key(funnel_end) into k from private.zive_links where organization_id = p_org;
  update public.conversations v set funnel_ended_at = x.ended, attended_at = x.attended
    from (select c.id, e.ended, (select min(m.occurred_at) from public.conversation_messages m
                  where m.conversation_id = c.id and m.direction = 'out' and m.occurred_at > e.ended and not starts_with(private.msg_key(m.body), k)) as attended
            from public.conversations c
            left join lateral (select max(m.occurred_at) as ended from public.conversation_messages m
                  where k <> '' and m.conversation_id = c.id and m.direction = 'out' and starts_with(private.msg_key(m.body), k)) e on true
           where c.organization_id = p_org and c.source = 'zivechatz' and (p_conv is null or c.id = p_conv)) x
   where v.id = x.id and (v.funnel_ended_at, v.attended_at) is distinct from (x.ended, x.attended);
end $$;
revoke execute on function private.zive_mark(uuid, uuid) from public, anon, authenticated;

-- Já virou pedido confirmado depois de passar pelo funil? (só sim ou não, para quem vê a conversa mas não vê pedidos)
create or replace function private.conv_sold(p_org uuid, p_conv uuid, p_customer uuid, p_after timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.orders o where o.organization_id = p_org and o.commercial_status = 'confirmed' and o.confirmed_at >= p_after
                    and (o.conversation_id = p_conv or o.customer_id = p_customer))
$$;
revoke execute on function private.conv_sold(uuid, uuid, uuid, timestamptz) from public, anon;
grant execute on function private.conv_sold(uuid, uuid, uuid, timestamptz) to authenticated, service_role;

create or replace function public.zive_funnel_end(p_org uuid, p_text text) returns integer
language plpgsql security definer set search_path = '' as $$
begin
  perform private.zive_manage(p_org);
  if length(private.msg_key(p_text)) not between 8 and 300 then raise exception 'copie a última mensagem do funil (de 8 a 300 letras)' using errcode = '23514'; end if;
  update private.zive_links set funnel_end = trim(p_text), updated_at = now() where organization_id = p_org;
  if not found then raise exception 'conecte a ZiveChatz antes' using errcode = '23514'; end if;
  perform private.zive_mark(p_org);
  return (select count(*) from public.conversations where organization_id = p_org and source = 'zivechatz' and funnel_ended_at is not null);
end $$;
revoke execute on function public.zive_funnel_end(uuid, text) from public, anon;
grant execute on function public.zive_funnel_end(uuid, text) to authenticated, service_role;

-- Cada leitura marca a conversa lida; a situação mostra a mensagem do funil e quando alguém chegou ao fim pela última vez
do $$
declare f regprocedure; d text; a text; b text;
begin
  for f, a, b in values
    ('public.zive_ingest'::regproc::oid::regprocedure, $q$  update private.zive_tickets set synced_at = greatest($q$, $q$  perform private.zive_mark(p_org, c.id);
  update private.zive_tickets set synced_at = greatest($q$),
    ('public.zive_status'::regproc::oid::regprocedure, $q$'history_done', l.backfill_done_at is not null,$q$, $q$'history_done', l.backfill_done_at is not null, 'funnel_end', l.funnel_end,
      'funnel_last', (select max(c.funnel_ended_at) from public.conversations c where c.organization_id = p_org and c.source = 'zivechatz'),$q$)
  loop
    d := pg_get_functiondef(f);
    if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'trecho esperado não encontrado em %', f; end if;
    execute replace(d, a, b);
  end loop;
end $$;
