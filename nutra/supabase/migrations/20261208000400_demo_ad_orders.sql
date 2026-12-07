-- Demonstração: pedidos antigos das campanhas da Meta passam a ter a conversa do anúncio de onde vieram,
-- para o lucro por criativo, o ROAS e a linha do tempo do cliente terem volume parecido com o real.
-- Só organizações de demonstração. Cada cliente ganha a conversa do anúncio no primeiro pedido da campanha;
-- os pedidos seguintes da mesma campanha entram nela (primeiro toque). Conversa já existente de outra origem não muda.

create or replace function private.seed_demo_ad_orders(org uuid, uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  o record; cv record; conv uuid; aid text; ctwa text; t0 timestamptz; t timestamptz; fid uuid; fname text; ans text; frac float8; rid uuid;
  first_msg text[] := array['Oi! Vi o anúncio, ainda tem?', 'Boa tarde, quanto custa?', 'Olá, quero saber mais', 'Oi, como faço pra comprar?', 'Vi no Instagram, tem disponível?'];
begin
  if not exists (select 1 from public.organizations where id = org and is_demo) then
    raise exception 'apenas organizações de demonstração' using errcode = '42501';
  end if;
  perform setseed(0.4747);
  for o in
    select x.id, x.number, x.customer_id, x.campaign_id, x.created_at, x.confirmed_at, x.total_cents, x.commercial_status, cu.name, cu.phone
      from public.orders x
      join public.ad_platform_campaigns pc on pc.organization_id = org and pc.campaign_id = x.campaign_id
      join public.customers cu on cu.id = x.customer_id
     where x.organization_id = org and x.conversation_id is null and x.commercial_status <> 'draft' and cu.phone is not null
     group by x.id, cu.id order by x.created_at
  loop
    select c.id, c.campaign_id, c.created_at, c.ad_ctwa_clid into cv from public.conversations c
     where c.organization_id = org and c.channel = 'whatsapp' and c.contact_wa_id = regexp_replace(o.phone, '\D', '', 'g');
    if cv.id is not null then
      if cv.campaign_id is distinct from o.campaign_id or cv.created_at > o.created_at then continue; end if;
      update public.orders set conversation_id = cv.id, attribution = 'conversation' where id = o.id;
      conv := cv.id; ctwa := cv.ad_ctwa_clid;
    else
      -- criativo sorteado pelo investimento, com desempenho diferente entre eles
      select a.external_id into aid
        from public.ad_platform_ads a join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
       where pc.organization_id = org and pc.campaign_id = o.campaign_id
       order by -ln(1 - random()) / ((select greatest(1, sum(d.spend_cents)) from public.ad_platform_ad_daily d where d.platform_ad_id = a.id)
                 * case right(a.external_id, 4) when '0007' then 1.7 when '0101' then 0.55 when '0102' then 1.0 when '0014' then 1.3 when '0201' then 0.8 else 1.0 end)
       limit 1;
      if aid is null then continue; end if;
      t0 := o.created_at - make_interval(mins => 15 + floor(random() * 90)::int);
      ctwa := case when random() < 0.88 then 'demo.' || left(md5(o.id::text || 'clid'), 24) end;
      insert into public.conversations (organization_id, contact_wa_id, contact_name, customer_id, status, assignee_user_id, created_at, last_message_at,
                                        last_inbound_at, last_preview, unread_count, closed_at, campaign_id, attribution, attributed_at,
                                        ad_source_id, ad_source_type, ad_headline, ad_ctwa_clid)
      values (org, regexp_replace(o.phone, '\D', '', 'g'), o.name, o.customer_id, 'closed', uid, t0, o.created_at + interval '2 minutes',
              o.created_at - interval '3 minutes', 'Pedido #' || o.number || ' confirmado. Obrigada!', 0, o.created_at + interval '30 minutes',
              o.campaign_id, 'ad_referral', t0, aid, 'ad', (select a.name from public.ad_platform_ads a where a.organization_id = org and a.external_id = aid limit 1), ctwa)
      returning id into conv;
      t := t0;
      insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, author_user_id, occurred_at, created_at) values
        (org, conv, 'in', 'text', first_msg[1 + floor(random() * 5)::int], 'wamid.DEMO' || replace(gen_random_uuid()::text, '-', ''), 'received', null, t, t),
        (org, conv, 'out', 'text', 'Oi, ' || split_part(o.name, ' ', 1) || '! Tem sim 😊 Te passo os valores e você paga só quando receber.',
         'wamid.DEMO' || replace(gen_random_uuid()::text, '-', ''), 'read', uid, t + make_interval(mins => 4 + floor(random() * 10)::int), t + make_interval(mins => 4 + floor(random() * 10)::int)),
        (org, conv, 'in', 'text', 'Fechado, pode mandar', 'wamid.DEMO' || replace(gen_random_uuid()::text, '-', ''), 'received', null, o.created_at - interval '3 minutes', o.created_at - interval '3 minutes');
      insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, author_user_id, occurred_at, created_at) values
        (org, conv, 'internal', 'system', 'Pedido #' || o.number || ' criado neste atendimento', uid, o.created_at, o.created_at),
        (org, conv, 'internal', 'system', 'Atendimento encerrado', uid, o.created_at + interval '30 minutes', o.created_at + interval '30 minutes');
      update public.orders set conversation_id = conv, attribution = 'conversation' where id = o.id;
      -- passou pelo funil do anúncio (só os últimos 30 dias entram nos números do funil)
      select f.id, f.name into fid, fname from public.funnels f
       where f.organization_id = org and f.enabled and f.trigger = 'ad' and aid = any (f.ad_ids) order by f.created_at limit 1;
      if fid is null then
        select f.id, f.name into fid, fname from public.funnels f where f.organization_id = org and f.enabled and f.trigger = 'new_conversation' order by f.created_at limit 1;
      end if;
      if fid is not null and fname in ('Anúncio · Colágeno', 'Anúncio · Kit Treino', 'Primeiro contato') then
        frac := random();
        ans := case fname when 'Anúncio · Colágeno' then (case when frac < 0.5 then 'Pele e cabelo' when frac < 0.75 then 'Dor nas juntas' else 'Só ver os preços' end)
                          when 'Anúncio · Kit Treino' then (case when frac < 0.55 then 'Ganhar massa' when frac < 0.8 then 'Energia no treino' else 'Emagrecer' end)
                          else 'Quero comprar' end;
        t := t0 + interval '4 seconds';
        insert into public.funnel_runs (organization_id, funnel_id, conversation_id, node, status, source, detail, started_at, updated_at, finished_at)
        values (org, fid, conv, 'h1', 'handed_off', case when fname = 'Primeiro contato' then 'new_conversation' else 'ad' end, 'Passou para a atendente',
                t, t + interval '2 minutes', t + interval '2 minutes')
        returning id into rid;
        insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail, created_at) values
          (org, rid, 'm1', 'start', 'done', case when fname = 'Primeiro contato' then 'Primeira mensagem' else 'Veio do anúncio' end, t),
          (org, rid, 'm1', 'text', 'done', null, t + interval '3 seconds'),
          (org, rid, 'q1', 'question', 'done', null, t + interval '6 seconds'),
          (org, rid, 'q1', 'answer', 'done', ans, t + interval '1 minute');
        if fname <> 'Primeiro contato' then
          insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail, created_at)
          values (org, rid, case when ans = 'Só ver os preços' then 'm3' else 'm2' end, 'text', 'done', null, t + interval '1 minute 4 seconds');
        end if;
        insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail, created_at)
        values (org, rid, 'h1', 'handoff', 'done', case fname when 'Anúncio · Colágeno' then 'Lead do anúncio do colágeno'
                                                          when 'Anúncio · Kit Treino' then 'Lead do anúncio do kit treino' else 'Venda' end, t + interval '2 minutes');
      end if;
      fid := null; fname := null;
    end if;
    if ctwa is not null and o.commercial_status = 'confirmed' then
      insert into public.ad_conversion_events (organization_id, order_id, status, value_cents, attempts, sent_at, created_at, updated_at)
      values (org, o.id, 'sent', o.total_cents, 1, o.confirmed_at + interval '40 seconds', o.confirmed_at, o.confirmed_at + interval '40 seconds')
      on conflict do nothing;
    end if;
  end loop;
  delete from public.outbox_events where organization_id = org and published_at is null;
end $$;
revoke execute on function private.seed_demo_ad_orders(uuid, uuid) from public, anon, authenticated;

create or replace function public.create_demo_organization() returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  org_id uuid;
begin
  if uid is null then raise exception 'não autenticado' using errcode = '28000'; end if;
  select o.id into org_id from public.organizations o join public.memberships m on m.organization_id = o.id
   where o.is_demo and m.user_id = uid limit 1;
  if org_id is not null then return org_id; end if;
  insert into public.organizations (name, slug, is_demo)
  values ('Demonstração · Nutra', 'demo-' || left(replace(uid::text, '-', ''), 16), true) returning id into org_id;
  insert into public.memberships (organization_id, user_id, role_key) values (org_id, uid, 'owner');
  insert into public.operations (organization_id, name, slug) values (org_id, 'Operação principal', 'principal');
  insert into public.integration_connections (organization_id, provider)
  select org_id, p from unnest(array['whatsapp_cloud','meta_ads','google_ads','paylog','ai','invoice_provider']) p;
  perform private.seed_default_pipeline(org_id);
  perform private.seed_demo(org_id, uid);
  perform private.seed_demo_finance(org_id, uid);
  perform private.seed_demo_conversations(org_id, uid);
  perform private.seed_demo_marketing(org_id, uid);
  perform private.seed_demo_journey(org_id, uid);
  perform private.seed_demo_ad_orders(org_id, uid);
  return org_id;
end $$;

do $$
declare r record;
begin
  for r in select o.id, (select m.user_id from public.memberships m where m.organization_id = o.id and m.role_key = 'owner' order by m.created_at limit 1) as uid
             from public.organizations o where o.is_demo loop
    if r.uid is not null then perform private.seed_demo_ad_orders(r.id, r.uid); end if;
  end loop;
end $$;
