-- Demonstração: anúncios (criativos) importados, funis no WhatsApp e a jornada completa de clientes.
-- Só para organizações de demonstração (organizations.is_demo). Nada aqui toca organização real.
-- O que é gerado:
--   * conta de anúncios Meta fictícia com 3 campanhas e 6 criativos, investimento diário dos últimos 45 dias
--     (sem login: a sincronização agendada ignora organizações de demonstração);
--   * criativos distribuídos nas conversas que já vinham de anúncio + identificador do clique (ctwa_clid);
--   * 3 funis ligados (anúncio do colágeno, anúncio do kit treino, primeiro contato) com execuções dos últimos 30 dias;
--   * 17 contatos de hoje percorrendo a jornada: anúncio → funil → atendente → venda → compra enviada à Meta;
--   * compras enviadas à Meta para os pedidos que vieram de clique em anúncio.
-- As horas são relativas ao momento da criação: para ver "ao vivo" de novo, apague e crie a demonstração outra vez.

create or replace function private.seed_demo_journey(org uuid, uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  tz text := 'America/Belem';
  today date := (now() at time zone tz)::date;
  midnight timestamptz := today::timestamp at time zone tz;
  -- criativos: id do anúncio, nome, conjunto, campanha da plataforma (1..3), investimento médio/dia (centavos), título do anúncio
  ad_ext text[] := array['120226305854800007', '120226305854800101', '120226305854800102', '120226305854800014', '120226305854800201', '120226305854800021'];
  ad_name text[] := array['Vídeo depoimento Carla · antes e depois', 'Carrossel · 5 benefícios do colágeno', 'Reels · nutricionista explica',
                          'Vídeo treino + whey', 'Foto do kit com preço', 'Oferta de recompra · colágeno'];
  ad_set text[] := array['Mulheres 30-55 · Belém e região', 'Mulheres 30-55 · Belém e região', 'Interesse em skincare · Norte',
                         'Homens 18-35 · academia', 'Homens 18-35 · academia', 'Compradores dos últimos 60 dias'];
  ad_pc int[] := array[1, 1, 1, 2, 2, 3];
  ad_daily int[] := array[6500, 4200, 2800, 5200, 3300, 4000];
  ad_head text[] := array['Pele mais firme em 30 dias', 'Colágeno que dissolve fácil', 'Colágeno funciona? A nutri responde',
                          'Kit Treino com frete grátis', 'Whey + Creatina por R$ 239,90', 'Sentiu falta do seu colágeno?'];
  pc_ext text[] := array['120226305850001', '120226305850002', '120226305850003'];
  pc_name text[] := array['Colágeno · Conversas no WhatsApp', 'Kit Treino · Conversas no WhatsApp', 'Remarketing · Compradores 60 dias'];
  pc_code text[] := array['COLRE', 'TREIN', 'REMKT'];
  -- contatos de hoje: nome, criativo (0 = sem anúncio), há quanto tempo (fração da janela), estado, botão escolhido, item vendido (sku)
  lv_name text[] := array['Fernanda Moraes', 'Rodrigo Pinheiro', 'Juliana Tavares', 'Camila Rezende', 'Marcelo Antunes', 'Beatriz Quaresma',
                          'Sandra Lobato', 'Gustavo Brito', 'Aline Furtado', 'Patrícia Neves', 'Otávio Rocha', 'Leandro Sarmento',
                          'Daniela Corrêa', 'Renato Viana', 'Vanessa Moura', 'Igor Batista', 'Luana Prestes'];
  lv_ad int[] := array[1, 4, 2, 1, 5, 3, 0, 4, 6, 1, 0, 2, 4, -1, 1, 5, 3];   -- -1 = anúncio sem nome importado
  lv_frac float8[] := array[0.97, 0.80, 0.88, 0.55, 0.70, 0.14, 0.35, 0.62, 0.24, 0.45, 0.28, 0.19, 0.10, 0.07, 0.04, 0.02, 0.006];
  lv_state text[] := array['sold', 'sold', 'talking', 'sold', 'talking', 'sold', 'sold', 'talking', 'sold', 'talking', 'talking',
                           'waiting', 'waiting', 'waiting', 'in_funnel', 'in_funnel', 'in_funnel'];
  lv_answer text[] := array['Pele e cabelo', 'Ganhar massa', 'Só ver os preços', 'Dor nas juntas', 'Energia no treino', 'Pele e cabelo',
                            'Quero comprar', 'Emagrecer', 'Quero comprar', 'Pele e cabelo', 'Acompanhar pedido', 'Só ver os preços',
                            'Ganhar massa', 'Outra dúvida', null, null, null];
  lv_sku text[] := array['KIT-BELEZA', 'KIT-TREINO', null, 'COL-300', null, 'COL-300', 'OMEGA-120', null, 'COL-300', null, null,
                         null, null, null, null, null, null];
  lv_qty int[] := array[1, 1, 1, 2, 1, 1, 2, 1, 3, 1, 1, 1, 1, 1, 1, 1, 1];
  lv_first text[] := array['Oi! Vi o vídeo da Carla, quero saber do colágeno', 'Fala! Quanto tá o kit treino?', 'Oi, quanto custa?',
                           'Boa tarde, o colágeno ajuda nas juntas?', 'Opa, quero saber do whey', 'Oi! Vi o vídeo da nutricionista',
                           'Oi, vim pelo Instagram de vocês #INSTA', 'Quanto fica o kit treino?', 'Oi, quero comprar de novo o colágeno',
                           'Olá, ainda tem o colágeno?', 'Boa tarde, meu pedido já saiu?', 'Oi, qual o preço?', 'Fala, tem whey?',
                           'Oi, a vitamina D tá na promoção?', 'Oi! Vi o anúncio', 'Opa, tudo bem?', 'Oi, tenho interesse'];
  lv_reply text[] := array['Oi, Fernanda! O Kit Beleza (Colágeno + Ômega 3) sai por R$ 139,90 e você paga só quando receber. Posso separar o seu?',
                           'Fala, Rodrigo! O Kit Treino sai por R$ 239,90 com frete grátis. Quer que eu já monte o pedido?',
                           'Oi, Juliana! O Colágeno 300g sai por R$ 89,90 e o Kit Beleza por R$ 139,90. Qual combina mais com você?',
                           'Oi, Camila! Ajuda sim. Levando 2 potes você faz 60 dias de uso. Posso fechar os dois?',
                           'Opa, Marcelo! Para energia no treino, o Kit Treino é o mais pedido. Quer saber como usar?',
                           'Oi, Beatriz! O Colágeno 300g sai por R$ 89,90. Me passa seu endereço que eu já lanço o pedido.',
                           'Oi, Sandra! Que bom que veio pelo Instagram. O Ômega 3 sai por R$ 69,90. Quantos você quer?',
                           'Oi, Gustavo! Para emagrecer com treino, o Whey Isolado ajuda bastante. Te mando os detalhes?',
                           'Oi, Aline! Que bom que gostou. Mesmo endereço da última compra?',
                           'Oi, Patrícia! Tem sim. Quer o pote de 300g ou o Kit Beleza?',
                           'Oi, Otávio! Já saiu sim, está em trânsito. Te mando o código de rastreio.'];
  f_col jsonb := '{"start":"m1","nodes":[
    {"id":"m1","type":"text","text":"Oi, {primeiro_nome}! Que bom ter você aqui 💚 Eu sou a assistente da Nutra.","typing":3,"next":"q1","x":0,"y":0},
    {"id":"q1","type":"question","text":"O que você procura hoje?","typing":2,"listButton":"Ver opções","options":[
      {"id":"o1","label":"Pele e cabelo","next":"m2"},{"id":"o2","label":"Dor nas juntas","next":"m2"},{"id":"o3","label":"Só ver os preços","next":"m3"}],
     "otherNext":"h1","timeout":{"amount":2,"unit":"h"},"timeoutNext":"h1","x":0,"y":0},
    {"id":"m2","type":"text","text":"Perfeito! O Colágeno Hidrolisado é o mais pedido para isso. Você paga só quando receber 😊","typing":3,"next":"h1","x":0,"y":0},
    {"id":"m3","type":"text","text":"O Colágeno 300g sai por R$ 89,90 e o Kit Beleza (Colágeno + Ômega 3) por R$ 139,90, com pagamento na entrega.","typing":3,"next":"h1","x":0,"y":0},
    {"id":"h1","type":"handoff","note":"Lead do anúncio do colágeno","x":0,"y":0}]}';
  f_tre jsonb := '{"start":"m1","nodes":[
    {"id":"m1","type":"text","text":"Fala, {primeiro_nome}! Aqui é da Nutra 💪","typing":2,"next":"q1","x":0,"y":0},
    {"id":"q1","type":"question","text":"Qual é o seu objetivo?","typing":2,"listButton":"Ver opções","options":[
      {"id":"o1","label":"Ganhar massa","next":"m2"},{"id":"o2","label":"Energia no treino","next":"m2"},{"id":"o3","label":"Emagrecer","next":"m2"}],
     "otherNext":"h1","timeout":{"amount":1,"unit":"h"},"timeoutNext":"h1","x":0,"y":0},
    {"id":"m2","type":"text","text":"Boa! O Kit Treino (Whey + Creatina) é o mais pedido para isso. Já vou te passar para uma consultora.","typing":3,"next":"h1","x":0,"y":0},
    {"id":"h1","type":"handoff","note":"Lead do anúncio do kit treino","x":0,"y":0}]}';
  f_new jsonb := '{"start":"m1","nodes":[
    {"id":"m1","type":"text","text":"Olá, {primeiro_nome}! Recebemos sua mensagem 😊","typing":2,"next":"q1","x":0,"y":0},
    {"id":"q1","type":"question","text":"Como podemos ajudar?","typing":2,"listButton":"Ver opções","options":[
      {"id":"o1","label":"Quero comprar","next":"h1"},{"id":"o2","label":"Acompanhar pedido","next":"h2"},{"id":"o3","label":"Outra dúvida","next":"h1"}],
     "otherNext":"h1","timeout":null,"timeoutNext":null,"x":0,"y":0},
    {"id":"h1","type":"handoff","note":"Venda","x":0,"y":0},
    {"id":"h2","type":"handoff","note":"Pós-venda","x":0,"y":0}]}';
  acc uuid; pc uuid[] := '{}'; ad uuid[] := '{}'; camp uuid; fid uuid[] := '{}'; fl jsonb; fname text[] := array['Anúncio · Colágeno', 'Anúncio · Kit Treino', 'Primeiro contato'];
  i int; d int; k int; fi int; sp bigint; frac float8; win float8; sc float8; t0 timestamptz; t timestamptz; th timestamptz;
  cv uuid; rid uuid; cu uuid; oid uuid; onum bigint; who text; ans text; nxt text; opt text; st text;
  ctwa text; aid text; head text; cid uuid; how text; price bigint; cost bigint; pid uuid; kid uuid; descr text; addr jsonb;
  r record; msgs int;
begin
  if not exists (select 1 from public.organizations where id = org and is_demo) then
    raise exception 'apenas organizações de demonstração' using errcode = '42501';
  end if;
  if exists (select 1 from public.ad_accounts where organization_id = org) then return; end if;   -- já gerado
  perform setseed(0.4646);

  -- 0) A semente de conversas pode deixar mensagens alguns minutos no futuro: recua a conversa inteira
  for r in select m.conversation_id as id, max(m.occurred_at) - now() + interval '1 minute' as shift
             from public.conversation_messages m where m.organization_id = org group by 1 having max(m.occurred_at) > now() loop
    update public.conversation_messages set occurred_at = occurred_at - r.shift, created_at = created_at - r.shift where conversation_id = r.id;
    update public.conversations set created_at = created_at - r.shift, last_message_at = last_message_at - r.shift,
           last_inbound_at = last_inbound_at - r.shift, closed_at = closed_at - r.shift where id = r.id;
  end loop;

  -- 1) Conta de anúncios, campanhas e criativos (como se tivessem sido importados da Meta)
  insert into public.ad_accounts (organization_id, login_id, provider, external_id, name, currency, account_status, enabled, available, last_synced_at)
  values (org, null, 'meta', 'act_demo' || left(replace(org::text, '-', ''), 12), 'Nutra Suplementos · anúncios (demonstração)', 'BRL', 'Ativa', true, true,
          now() - interval '18 minutes')
  returning id into acc;
  for i in 1..3 loop
    select id into camp from public.campaigns where organization_id = org and code = pc_code[i];
    insert into public.ad_platform_campaigns (organization_id, ad_account_id, external_id, name, campaign_id, link_mode)
    values (org, acc, pc_ext[i], pc_name[i], camp, 'auto') returning id into cid;
    pc := pc || cid;
  end loop;
  for i in 1..6 loop
    insert into public.ad_platform_ads (organization_id, platform_campaign_id, external_id, name, adset_external_id, adset_name)
    values (org, pc[ad_pc[i]], ad_ext[i], ad_name[i], '23860' || ad_pc[i] || lpad(i::text, 6, '0'), ad_set[i]) returning id into cid;
    ad := ad || cid;
    for d in 0..44 loop
      sp := (ad_daily[i] * (0.7 + random() * 0.6))::bigint;
      if d = 0 then sp := (sp * least(1, greatest(0.05, extract(epoch from now() - midnight) / 86400)))::bigint; end if;
      insert into public.ad_platform_ad_daily (platform_ad_id, organization_id, day, spend_cents, impressions, clicks)
      values (cid, org, today - d, sp, (sp / 100.0 * (90 + random() * 60))::bigint, (sp / 100.0 * (1.4 + random() * 1.2))::bigint);
    end loop;
  end loop;
  insert into public.ad_platform_daily (platform_campaign_id, organization_id, day, spend_cents, impressions, clicks)
  select a.platform_campaign_id, org, d.day, sum(d.spend_cents), sum(d.impressions), sum(d.clicks)
    from public.ad_platform_ad_daily d join public.ad_platform_ads a on a.id = d.platform_ad_id
   where d.organization_id = org group by 1, 3;
  perform private.ads_rebuild_spend(org);   -- investimento importado passa a valer no lugar do lançado à mão

  -- 2) Conversas antigas que vieram de anúncio: distribui entre os criativos e grava o identificador do clique
  for r in select id, ad_source_id from public.conversations where organization_id = org and ad_source_id in (ad_ext[1], ad_ext[4]) loop
    frac := random();
    aid := case when r.ad_source_id = ad_ext[1] then (case when frac < 0.55 then ad_ext[1] when frac < 0.82 then ad_ext[2] else ad_ext[3] end)
                else (case when frac < 0.65 then ad_ext[4] else ad_ext[5] end) end;
    update public.conversations set ad_source_id = aid, ad_headline = ad_head[array_position(ad_ext, aid)] where id = r.id;
  end loop;
  update public.conversations set ad_headline = ad_head[6] where organization_id = org and ad_source_id = ad_ext[6];
  update public.conversations set ad_ctwa_clid = 'demo.' || left(md5(id::text), 24)
   where organization_id = org and ad_source_id is not null and ad_ctwa_clid is null and random() < 0.85;
  -- compras devolvidas à Meta: pedidos confirmados de conversas com clique identificado
  insert into public.ad_conversion_events (organization_id, order_id, status, value_cents, attempts, sent_at, created_at, updated_at)
  select org, o.id, 'sent', o.total_cents, 1, o.confirmed_at + interval '40 seconds', o.confirmed_at, o.confirmed_at + interval '40 seconds'
    from public.orders o join public.conversations c on c.id = o.conversation_id
   where o.organization_id = org and o.commercial_status = 'confirmed' and c.ad_ctwa_clid is not null
  on conflict do nothing;

  -- 3) Funis ligados
  for fi in 1..3 loop
    fl := case fi when 1 then f_col when 2 then f_tre else f_new end;
    insert into public.funnels (organization_id, name, trigger, keywords, campaign_ids, ad_ids, flow, enabled, created_by, created_at)
    values (org, fname[fi], case when fi = 3 then 'new_conversation' else 'ad' end, '{}', '{}',
            case fi when 1 then ad_ext[1:3] when 2 then ad_ext[4:5] else '{}' end, fl, true, uid, now() - interval '35 days')
    returning id into cid;
    fid := fid || cid;
  end loop;

  -- 4) Execuções dos últimos 30 dias nas conversas antigas em que a equipe respondeu
  for r in select c.id, c.created_at, c.ad_source_id from public.conversations c
            where c.organization_id = org and c.created_at >= now() - interval '30 days'
              and exists (select 1 from public.conversation_messages m where m.conversation_id = c.id and m.direction = 'out' and m.author_user_id is not null) loop
    fi := case when r.ad_source_id = any (ad_ext[1:3]) then 1 when r.ad_source_id = any (ad_ext[4:5]) then 2 else 3 end;
    t := r.created_at + interval '4 seconds';
    frac := random();
    ans := case fi when 1 then (case when frac < 0.48 then 'Pele e cabelo' when frac < 0.70 then 'Dor nas juntas' when frac < 0.92 then 'Só ver os preços' end)
                   when 2 then (case when frac < 0.50 then 'Ganhar massa' when frac < 0.72 then 'Energia no treino' when frac < 0.90 then 'Emagrecer' end)
                   else (case when frac < 0.62 then 'Quero comprar' when frac < 0.84 then 'Acompanhar pedido' else 'Outra dúvida' end) end;
    insert into public.funnel_runs (organization_id, funnel_id, conversation_id, node, status, source, detail, started_by, started_at, updated_at, finished_at)
    values (org, fid[fi], r.id, case when fi = 3 and ans = 'Acompanhar pedido' then 'h2' else 'h1' end, 'handed_off',
            case when fi = 3 then 'new_conversation' else 'ad' end, 'Passou para a atendente', null, t, t + interval '3 minutes', t + interval '3 minutes')
    returning id into rid;
    insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail, created_at) values
      (org, rid, 'm1', 'start', 'done', case when fi = 3 then 'Primeira mensagem' else 'Veio do anúncio' end, t),
      (org, rid, 'm1', 'text', 'done', null, t + interval '3 seconds'),
      (org, rid, 'q1', 'question', 'done', null, t + interval '6 seconds');
    if ans is null then
      insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail, created_at)
      values (org, rid, 'q1', 'answer', 'skipped', case when fi = 3 then 'Não respondeu com uma das opções: passou para a atendente.' else 'Sem resposta no prazo' end,
              t + interval '2 minutes 50 seconds');
    else
      insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail, created_at)
      values (org, rid, 'q1', 'answer', 'done', ans, t + interval '1 minute');
      if fi <> 3 then
        insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail, created_at)
        values (org, rid, case when ans = 'Só ver os preços' then 'm3' else 'm2' end, 'text', 'done', null, t + interval '1 minute 4 seconds');
      end if;
    end if;
    insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail, created_at)
    values (org, rid, case when fi = 3 and ans = 'Acompanhar pedido' then 'h2' else 'h1' end, 'handoff', 'done',
            case fi when 1 then 'Lead do anúncio do colágeno' when 2 then 'Lead do anúncio do kit treino' else (case when ans = 'Acompanhar pedido' then 'Pós-venda' else 'Venda' end) end,
            t + interval '3 minutes');
  end loop;

  -- 5) Hoje: contatos percorrendo a jornada, do clique no anúncio até a compra enviada à Meta
  -- janela de hoje (minutos): até 10 h para trás, sem voltar para ontem; logo depois da meia-noite as etapas ficam mais curtas
  win := greatest(40, least(600, extract(epoch from now() - midnight) / 60 - 3));
  sc := least(1, win / 300);
  for i in 1..array_length(lv_name, 1) loop
    t0 := now() - make_interval(secs => lv_frac[i] * win * 60 * 0.96);
    st := lv_state[i];
    aid := null; head := null; ctwa := null; camp := null; how := null;
    if lv_ad[i] > 0 then
      aid := ad_ext[lv_ad[i]]; head := ad_head[lv_ad[i]]; ctwa := 'demo.' || left(md5(lv_name[i] || t0::text), 24);
      select campaign_id into camp from public.ad_platform_campaigns where id = pc[ad_pc[lv_ad[i]]];
      how := 'ad_referral';
    elsif lv_ad[i] = -1 then
      aid := '120226399900011'; head := 'Vitamina D — promoção de inverno'; ctwa := 'demo.' || left(md5(lv_name[i]), 24);
    elsif lv_first[i] like '%#INSTA%' then
      select id into camp from public.campaigns where organization_id = org and code = 'INSTA'; how := 'code';
    end if;
    fi := case when lv_ad[i] in (1, 2, 3) then 1 when lv_ad[i] in (4, 5) then 2 else 3 end;
    cu := null;
    if st = 'sold' then
      insert into public.customers (organization_id, name, phone, tags, owner_user_id, created_by, created_at)
      values (org, lv_name[i], '55919700000' || lpad(i::text, 2, '0'), case when lv_ad[i] = 6 then array['recorrente'] else '{}'::text[] end, uid, uid, t0)
      returning id into cu;
      insert into public.customer_addresses (organization_id, customer_id, zip, street, number, district, city, state)
      values (org, cu, '660' || lpad((10 + i * 37)::text, 5, '0'), (array['Av. Nazaré', 'Rua Boaventura da Silva', 'Travessa 14 de Março', 'Av. Pedro Miranda'])[1 + i % 4],
              (100 + i * 53)::text, (array['Nazaré', 'Umarizal', 'Marco', 'Pedreira'])[1 + i % 4], 'Belém', 'PA');
    end if;
    insert into public.conversations (organization_id, contact_wa_id, contact_name, customer_id, status, assignee_user_id, created_at, last_message_at,
                                      campaign_id, attribution, attributed_at, ad_source_id, ad_source_type, ad_headline, ad_ctwa_clid)
    values (org, '55919700000' || lpad(i::text, 2, '0'), lv_name[i], cu, 'open', null, t0, t0,
            camp, how, case when camp is not null then t0 end, aid, case when aid is not null then 'ad' end, head, ctwa)
    returning id into cv;
    insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, occurred_at, created_at)
    values (org, cv, 'in', 'text', lv_first[i], 'wamid.DEMO' || replace(gen_random_uuid()::text, '-', ''), 'received', t0, t0);
    who := split_part(lv_name[i], ' ', 1);
    -- funil: mensagem de boas-vindas e pergunta com botões
    t := t0 + interval '4 seconds';
    insert into public.funnel_runs (organization_id, funnel_id, conversation_id, node, status, source, detail, started_at, updated_at)
    values (org, fid[fi], cv, 'q1', 'waiting_reply', case when fi = 3 then 'new_conversation' else 'ad' end, 'Esperando a resposta', t, t + interval '8 seconds')
    returning id into rid;
    insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail, created_at) values
      (org, rid, 'm1', 'start', 'done', case when fi = 3 then 'Primeira mensagem' else 'Veio do anúncio' end, t),
      (org, rid, 'm1', 'text', 'done', null, t + interval '3 seconds'),
      (org, rid, 'q1', 'question', 'done', null, t + interval '7 seconds');
    insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, occurred_at, created_at) values
      (org, cv, 'out', 'text', case fi when 1 then 'Oi, ' || who || '! Que bom ter você aqui 💚 Eu sou a assistente da Nutra.'
                                       when 2 then 'Fala, ' || who || '! Aqui é da Nutra 💪' else 'Olá, ' || who || '! Recebemos sua mensagem 😊' end,
       'wamid.DEMO' || replace(gen_random_uuid()::text, '-', ''), 'read', t + interval '3 seconds', t + interval '3 seconds'),
      (org, cv, 'out', 'interactive', case fi when 1 then 'O que você procura hoje?' when 2 then 'Qual é o seu objetivo?' else 'Como podemos ajudar?' end,
       'wamid.DEMO' || replace(gen_random_uuid()::text, '-', ''), case when st = 'in_funnel' then 'delivered' else 'read' end, t + interval '7 seconds', t + interval '7 seconds');
    th := t + interval '7 seconds';
    if st = 'in_funnel' then
      update public.conversations set last_message_at = th, last_inbound_at = t0, last_preview = left(lv_first[i], 200), unread_count = 0 where id = cv;
      continue;
    end if;
    -- respondeu tocando no botão
    ans := lv_answer[i];
    t := th + make_interval(secs => (40 + floor(random() * 150)) * sc);
    opt := case when fi = 1 then (case ans when 'Pele e cabelo' then 'o1' when 'Dor nas juntas' then 'o2' else 'o3' end)
                when fi = 2 then (case ans when 'Ganhar massa' then 'o1' when 'Energia no treino' then 'o2' else 'o3' end)
                else (case ans when 'Quero comprar' then 'o1' when 'Acompanhar pedido' then 'o2' else 'o3' end) end;
    insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, reply_id, occurred_at, created_at)
    values (org, cv, 'in', 'interactive', ans, 'wamid.DEMO' || replace(gen_random_uuid()::text, '-', ''), 'received', 'q1.' || opt, t, t);
    insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail, created_at) values (org, rid, 'q1', 'answer', 'done', ans, t + interval '2 seconds');
    if fi <> 3 then
      nxt := case when ans = 'Só ver os preços' then 'm3' else 'm2' end;
      insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail, created_at) values (org, rid, nxt, 'text', 'done', null, t + interval '6 seconds');
      insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, occurred_at, created_at)
      values (org, cv, 'out', 'text', (select n->>'text' from jsonb_array_elements(case fi when 1 then f_col else f_tre end->'nodes') n where n->>'id' = nxt),
              'wamid.DEMO' || replace(gen_random_uuid()::text, '-', ''), 'read', t + interval '6 seconds', t + interval '6 seconds');
    end if;
    -- passou para a atendente
    th := t + interval '9 seconds';
    nxt := case when fi = 3 and ans = 'Acompanhar pedido' then 'h2' else 'h1' end;
    descr := case fi when 1 then 'Lead do anúncio do colágeno' when 2 then 'Lead do anúncio do kit treino' else (case when nxt = 'h2' then 'Pós-venda' else 'Venda' end) end;
    insert into public.funnel_run_steps (organization_id, run_id, node, kind, status, detail, created_at) values (org, rid, nxt, 'handoff', 'done', descr, th);
    update public.funnel_runs set node = nxt, status = 'handed_off', detail = 'Passou para a atendente', finished_at = th, updated_at = th where id = rid;
    insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, occurred_at, created_at)
    values (org, cv, 'internal', 'system', 'Funil "' || fname[fi] || '" concluído: passou para a atendente. ' || descr, th, th);
    update public.conversations set assignee_user_id = uid, last_message_at = th, last_inbound_at = t, last_preview = ans, unread_count = 2 where id = cv;
    if st = 'waiting' then
      perform private.notify(org, uid, 'conversation.assigned', 'Lead pronto para atendimento', lv_name[i] || ' · ' || descr, '/atendimentos/' || cv);
      continue;
    end if;
    -- a atendente responde
    t := th + make_interval(secs => (90 + floor(random() * 600)) * sc);
    insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, author_user_id, occurred_at, created_at)
    values (org, cv, 'out', 'text', lv_reply[i], 'wamid.DEMO' || replace(gen_random_uuid()::text, '-', ''), 'read', uid, t, t);
    msgs := 0;
    if st = 'talking' then
      t := t + make_interval(secs => (60 + floor(random() * 300)) * sc);
      insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, occurred_at, created_at)
      values (org, cv, 'in', 'text', (array['Vou ver aqui e te falo', 'Pode me mandar mais detalhes?', 'Tem desconto no Pix?', 'Obrigado!'])[1 + i % 4],
              'wamid.DEMO' || replace(gen_random_uuid()::text, '-', ''), 'received', t, t);
      update public.conversations set last_message_at = t, last_inbound_at = t, unread_count = 1,
             last_preview = (array['Vou ver aqui e te falo', 'Pode me mandar mais detalhes?', 'Tem desconto no Pix?', 'Obrigado!'])[1 + i % 4] where id = cv;
      continue;
    end if;
    -- venda: cliente confirma, pedido criado e confirmado na conversa, compra enviada à Meta
    t := t + make_interval(secs => (120 + floor(random() * 420)) * sc);
    insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, occurred_at, created_at)
    values (org, cv, 'in', 'text', 'Pode fechar! Rua das Flores, ' || (100 + i * 53) || ', Belém', 'wamid.DEMO' || replace(gen_random_uuid()::text, '-', ''), 'received', t, t);
    th := least(t + make_interval(secs => (90 + floor(random() * 240)) * sc), now() - interval '2 minutes');
    select p.id, p.name, p.price_cents, p.cost_cents into pid, descr, price, cost from public.products p where p.organization_id = org and p.sku = lv_sku[i];
    kid := null;
    if pid is null then
      select k2.id, k2.name, k2.price_cents into kid, descr, price from public.kits k2 where k2.organization_id = org and k2.sku = lv_sku[i];
      select coalesce(sum(p.cost_cents * ki.quantity), 0) into cost from public.kit_items ki join public.products p on p.id = ki.product_id where ki.kit_id = kid;
    end if;
    select jsonb_build_object('zip', a.zip, 'street', a.street, 'number', a.number, 'complement', a.complement, 'district', a.district, 'city', a.city, 'state', a.state)
      into addr from public.customer_addresses a where a.customer_id = cu;
    onum := private.next_number(org, 'order');
    insert into public.orders (organization_id, number, customer_id, seller_user_id, conversation_id, commercial_status, logistics_status, financial_status,
      subtotal_cents, discount_cents, shipping_cents, total_cents, received_cents, shipping_address, confirmed_at, created_by, created_at, updated_at,
      campaign_id, attribution)
    values (org, onum, cu, uid, cv, 'confirmed', 'awaiting_shipment', 'to_receive', price * lv_qty[i], 0, 0, price * lv_qty[i], 0, addr,
            th, uid, th - interval '1 minute', th, camp, case when camp is not null then 'conversation' end)
    returning id into oid;
    insert into public.order_items (organization_id, order_id, product_id, kit_id, description, quantity, unit_price_cents, total_cents, unit_cost_cents)
    values (org, oid, pid, kid, descr, lv_qty[i], price, price * lv_qty[i], cost);
    insert into public.order_status_history (organization_id, order_id, axis, from_status, to_status, actor_user_id, occurred_at) values
      (org, oid, 'commercial', null, 'draft', uid, th - interval '1 minute'),
      (org, oid, 'commercial', 'draft', 'confirmed', uid, th);
    insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, author_user_id, occurred_at, created_at)
    values (org, cv, 'internal', 'system', 'Pedido #' || onum || ' criado neste atendimento', uid, th - interval '1 minute', th - interval '1 minute');
    insert into public.conversation_messages (organization_id, conversation_id, direction, kind, body, external_id, status, author_user_id, occurred_at, created_at)
    values (org, cv, 'out', 'text', 'Pedido #' || onum || ' confirmado! Chega em 2 a 4 dias úteis e você paga na entrega. Obrigada, ' || who || '! 💚',
            'wamid.DEMO' || replace(gen_random_uuid()::text, '-', ''), 'delivered', uid, th + interval '20 seconds', th + interval '20 seconds');
    if ctwa is not null then
      insert into public.ad_conversion_events (organization_id, order_id, status, value_cents, attempts, sent_at, created_at, updated_at)
      values (org, oid, 'sent', price * lv_qty[i], 1, th + interval '35 seconds', th, th + interval '35 seconds');
    end if;
    update public.conversations set last_message_at = th + interval '20 seconds', last_inbound_at = t, unread_count = 0,
           last_preview = left('Pedido #' || onum || ' confirmado! Chega em 2 a 4 dias úteis e você paga na entrega.', 200) where id = cv;
  end loop;

  delete from public.outbox_events where organization_id = org and published_at is null;   -- nada disso dispara envio real
end $$;
revoke execute on function private.seed_demo_journey(uuid, uuid) from public, anon, authenticated;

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
  return org_id;
end $$;

-- Demonstrações já criadas recebem os dados agora
do $$
declare r record;
begin
  for r in select o.id, (select m.user_id from public.memberships m where m.organization_id = o.id and m.role_key = 'owner' order by m.created_at limit 1) as uid
             from public.organizations o where o.is_demo loop
    if r.uid is not null then perform private.seed_demo_journey(r.id, r.uid); end if;
  end loop;
end $$;
