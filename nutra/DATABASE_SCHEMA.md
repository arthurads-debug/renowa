# Esquema do banco — Nutra

Migrations em `supabase/migrations` (ordem lexicográfica). Timestamps `timestamptz` em UTC; dinheiro sempre `bigint` em centavos (a partir da Fase 2).

## Fase 1 (implementado)

| Tabela | Finalidade | RLS (papel `authenticated`) |
|---|---|---|
| `roles` | 10 cargos com `rank` (anti-escalonamento) | leitura livre |
| `permissions` | catálogo de permissões por módulo | leitura livre |
| `role_permissions` | matriz cargo × permissão (gerada de `packages/shared/src/rbac.ts`) | leitura livre |
| `organizations` | empresa (tenant); `timezone` padrão `America/Belem` | select: membro ativo · update: `settings.manage` |
| `operations` | operações/unidades dentro da org | select: membro · insert/update: `settings.manage` |
| `profiles` | 1:1 com `auth.users` (criado por gatilho) | o próprio ou quem tem `permissions.read` numa org comum |
| `profile_photos` | foto da pessoa (JPEG até 200 KB); `profiles.photo_version` identifica a atual. Gravação só por `set_my_photo`; nome por `set_my_name` | a própria pessoa ou quem está ativo com ela numa organização real |
| `memberships` | usuário × org × cargo × status (`active`/`suspended`) | o próprio ou `permissions.read`; escrita `permissions.manage` + gatilho `guard_membership` |
| `membership_operations` | restringe o membro a operações (vazio = todas) | `permissions.read`/`manage` |
| `integration_connections` | status por provedor; **sem segredos**; `connected` exige `last_tested_at` (CHECK) | select `integrations.read`; escrita só service_role |
| `audit_logs` | auditoria imutável com cadeia SHA-256 por org | select `audit.read`; sem insert/update/delete |
| `outbox_events` | transactional outbox (`idempotency_key` única) | negado (service_role) |
| `processed_events` | idempotência de consumidores (PK consumer+event) | negado |
| `dead_letter_events` | DLQ após esgotar tentativas | negado |
| `worker_heartbeats` | sinal de vida dos workers | negado |

### Funções
- `private.is_member(org)`, `private.has_permission(org, perm)`, `private.my_rank(org)` — `security definer`, base das políticas.
- `public.my_permissions(org)` — permissões efetivas do usuário logado.
- `public.create_organization(name, slug)` — cria org + vínculo proprietário + operação principal + integrações em "Aguardando credenciais".
- `public.add_member_by_email(org, email, role)` — exige `permissions.manage`; usuário precisa ter conta.
- `public.audit_verify_chain(org)` — recalcula a cadeia de hash; retorna o primeiro registro adulterado.
- `public.monitoring_summary(org)` — backlog do outbox, DLQ e workers (sem dados pessoais).

### Gatilhos
- `audit_and_emit` em organizations/operations/memberships/integration_connections: grava `audit_logs` (antes/depois, ator) **e** `outbox_events` na mesma transação. Ignora updates sem mudança real.
- `audit_chain` (before insert em audit_logs): trava por org (advisory lock), encadeia `prev_hash` e calcula `hash`.
- `audit_immutable`: bloqueia UPDATE/DELETE/TRUNCATE em audit_logs (inclusive para service_role).
- `guard_membership`: ninguém atribui/altera cargo acima do próprio rank; ninguém altera o próprio vínculo; sempre resta ≥1 proprietário ativo (vale também para o sistema).

## Fases 2, 8 e 9 (implementado — migrations `20261203000100/200/300`)
Toda tabela tem `organization_id`, RLS por permissão e gatilho `private.audit_emit` (auditoria + outbox; colunas sensíveis mascaradas).
- **Comercial:** `customers` (nome, telefone E.164, e-mail, etiquetas), `customer_private` (CPF, nascimento — só `customers.pii`), `customer_addresses` (só `customers.pii`), `products`, `kits`, `kit_items`, `org_counters` (numeração de pedidos por organização).
- **Pedidos:** `orders` (centavos em `bigint`; eixos `commercial_status`, `logistics_status`, `financial_status`; endereço copiado no pedido), `order_items` (descrição e preço congelados), `order_status_history`, `order_transitions` (tabela de transições permitidas + permissão exigida; espelhada em `packages/shared/src/orders.ts`). Sem política de escrita: só pelas funções `create_order`, `order_transition`, `order_receive` (security definer, validam permissão e estado). Exclusão bloqueada.
- **CRM:** `pipelines`, `pipeline_stages` (`kind` open/won/lost), `deals` (status sincronizado pela etapa). Funil padrão criado com cada organização.
- **Equipe:** `tasks`, `notifications` (só o próprio usuário; só `read_at` é alterável), `goals`, `awards`, `commission_plans`, `commission_plan_versions` (imutável).
- **Funções de leitura:** `goal_progress`, `commission_report`, `team_performance`, `member_directory`, `dashboard_summary`, `realtime_snapshot`, `flow_snapshot` (contagem de cada etapa do funil: contatos, atendimentos, tarefas, negócios, pedidos, envio, entregas, recebimentos; só `realtime.read`), `sales_report` — calculadas ao vivo no fuso da organização. **Não há tabela `realtime_snapshots`**: o painel consulta essas funções a cada atualização.
- **Endurecimento:** `execute` em todas as funções do schema `private` revogado de `public/anon/authenticated`; liberadas só `is_member`, `has_permission`, `my_rank`, `shares_org` (usadas por políticas).

## Convites (migration `20261203000400`)
- `invitations` (e-mail em minúsculas, cargo, quem convidou, aceito/cancelado). Um convite pendente por e-mail e organização. Leitura com `permissions.read`; escrita só pelas funções `invite_member` (valida `permissions.manage` e o rank do cargo), `revoke_invitation` e `accept_my_invitations` (chamada a cada acesso do usuário logado; cria o vínculo com o cargo do convite).
- `guard_membership` ganhou uma exceção: o próprio convidado pode criar o seu vínculo somente no instante em que aceita um convite válido.

## Fase 5 · Logística interna (migration `20261203000500`)
- `orders` ganhou `carrier`, `tracking_code`, `posted_at` (preenchido na transição para "postado") e `last_tracking_at`.
- `tracking_events` (descrição, local, `source` manual/paylog, data). Leitura com `logistics.read` ou `orders.read`.
- `logistics_incidents` (tipo, situação open/in_progress/resolved/canceled, responsável, prazo, solução; uma ativa por pedido) e `order_returns` (motivo, situação requested/in_transit/received/closed/canceled, destino restocked/discarded/resent/refunded; uma ativa por pedido). Leitura com `logistics.read`; escrita só pelas funções `set_tracking`, `add_tracking_event`, `open_incident`, `update_incident`, `open_return`, `advance_return` (exigem `logistics.manage` e pedido confirmado). Painel: `logistics_summary`.

## Organização de demonstração (migration `20261203000600`)
- `organizations.is_demo` (imutável). `create_demo_organization()` cria e povoa (via `private.seed_demo`) uma organização fictícia por usuário; `delete_demo_organization(org)` apaga tudo dela (só proprietário, só `is_demo`), liberando as guardas de exclusão apenas durante essa remoção (`private.purging`).

## Fase 7 · Financeiro interno (migration `20261203000700`)
- `order_items.unit_cost_cents`: custo do produto (ou soma do kit) congelado na inclusão do item (gatilho `order_items_cost`); base do CMV.
- `order_payments` (valor, forma pix/boleto/card/cash/transfer/other, `paid_at`, conciliação `reconciled_at/by/note`). `order_receive(org, pedido, valor, nota, forma, data)` grava o pagamento junto com o histórico; `reconcile_payment` exige `finance.reconcile`.
- `payables` (descrição, categoria goods/shipping/marketing/payroll/commission/taxes/rent/software/fees/other, fornecedor, valor, vencimento, competência, situação open/paid/canceled). Escrita só por `create_payable`, `pay_payable`, `cancel_payable` (`finance.manage`). Leitura das duas tabelas com `finance.read`.
- Painel `finance_summary(org)` e `dre(org, de, até)` (competência; período máximo de 2 anos). Demonstração: `private.seed_demo_finance`.

## Fase 3 · Atendimentos (migration `20261203000800`)
- `conversations`: uma por contato (`organization_id, channel, contact_wa_id` único), cliente vinculado, responsável, status `open|pending|closed`, não lidas, última mensagem e última mensagem do cliente (janela de 24 h). RLS: `private.conv_visible` (toda a equipe com `conversations.read_all`; senão só a fila e as próprias).
- `conversation_messages`: `in|out|internal` (notas e registros do sistema), tipo, texto, `external_id` (wamid, único por organização → idempotência), status das enviadas (só avança).
- `conversation_settings` (modo manual/rodízio/menor carga, manter atendente anterior) e `conversation_agents` (ativo, limite de abertos). `private.conv_pick_agent` trava a linha de configuração.
- `orders.conversation_id` ganhou chave estrangeira (`on delete set null`); `order_attach_conversation` exige o mesmo cliente.
- Escrita só por funções: `conversation_ingest` e `conversation_message_status` (apenas `service_role`), `conversation_assign|claim|set_status|add_note|mark_read|link_customer|configure|set_agent`, `conversation_summary`.

## Fase 6 · Marketing, parte interna (migration `20261203000900`)
- `campaigns`: nome, plataforma (`meta|google|tiktok|instagram|referral|other`), **código** de 5 caracteres único por organização (vai na mensagem como `#CÓDIGO`), `ad_ids` (IDs dos anúncios Click-to-WhatsApp, índice GIN), UTMs, status `active|paused|archived`. Visível a marketing, tracking, atendentes e quem gerencia pedidos (para informar a origem).
- `ad_spend`: investimento por campanha e dia (`campaign_id, day, source` único; `source` `manual|meta_api|google_api`), impressões e cliques opcionais. Só `marketing.read`.
- `conversations` ganhou `campaign_id`, `attribution` (`ad_referral|code|manual`), `attributed_at`, `ad_source_id`, `ad_source_type`, `ad_headline`, `ad_ctwa_clid`. `orders` ganhou `campaign_id` e `attribution` (`conversation|manual`).
- Funções: `create_campaign`, `update_campaign` (ambas atribuem conversas já recebidas de anúncios recém-ligados — `private.attribute_ad_backlog`), `record_ad_spend` (substitui o mesmo dia; sem futuro; até 2 anos atrás), `conversation_attribute_inbound` (somente `service_role`; primeiro toque: anúncio → código no texto; propaga para pedidos sem origem), `conversation_set_campaign`, `order_set_campaign`, `marketing_report` (por campanha/plataforma/dia, com CPA e ROAS sobre o recebido calculados no banco) e `tracking_summary`. `order_attach_conversation` passou a herdar a origem da conversa.

## WhatsApp, Automações, Notas fiscais, IA e Paylog (migration `20261204000100`)
- `integration_connections`: número único entre organizações (`integration_wa_phone`). Funções `whatsapp_connect`/`whatsapp_disconnect` (`integrations.manage`, nunca na demonstração), `integration_failed`, `conversation_send_begin` (grava a mensagem na fila; devolve número, telefone e se a janela de 24 h está aberta) e `conversation_send_finish`.
- `automations` (gatilho, estado, ação `whatsapp|task|notify`, texto, modelo + idioma + parâmetros, prazo da tarefa) e `automation_runs` (único por automação e evento). Funções `automation_save`, `automation_set_enabled`, `automation_delete` (`automations.manage`) e, só serviço, `automation_targets` (ignora automações criadas depois do evento), `automation_context`, `automation_conversation`, `automation_run`.
- `invoices` (número, série, chave de 44 dígitos, data, valor, PDF `https`, `issued|canceled` com motivo; uma ativa por pedido). Funções `invoice_register`, `invoice_cancel` (`invoices.manage`). Leitura: `invoices.manage` ou `finance.read`.
- IA: `ai_mark_tested`, `ai_set_enabled` (`ai.manage`).
- Paylog: `private.paylog_events` (único por `idempotency_key`), `private.logistics_auto` (mesmas transições de `order_transitions`) e `paylog_apply` (só serviço).
- `20261204000200`: extensões `pg_net` e `pg_cron` e o job `nutra-outbox` (a cada minuto chama `/nutra/api/cron/outbox`). Só roda no Supabase.

## App de anúncios por organização (migration `20261204000300`)
- `private.platform_ad_apps` (um app por plataforma `meta|google` para TODAS as empresas, estilo UTMify: ID do app, nome, `secret_id` no Vault, token de desenvolvedor opcional) e `private.platform_admins` (equipe da Renowa; inclusão só pelo banco). Funções `platform_ad_app_save`/`platform_ad_app_remove` (só administrador da plataforma), `platform_ad_app_status` (sem a chave; qualquer usuário logado), `platform_ad_app_credentials(org, provider)` (com a chave; `marketing.manage`/`integrations.manage` na empresa ou serviço — só o servidor chama) e `am_platform_admin()`. Migration `20261205000100` removeu o antigo `private.ad_apps` por organização (estava vazio).

## Fases seguintes (planejado — ver PROJECT_PLAN.md)
Fase 3: `channels`, `contacts`, `conversations`, `messages`, `conversation_assignments` (com `version` para concorrência otimista), `assignment_rules`, `webhook_inbox`.
Fase 4: `automations`, `automation_versions` (grafo XYFlow imutável por versão), `automation_runs`, `automation_steps`.
Fase 5 (com Paylog): `paylog_sync` (estados rascunho/aguardando/processando/sincronizado/falha/incerto/revisão), `paylog_webhook_events` (único por `idempotency_key`); os eventos chegam em `tracking_events` com `source = 'paylog'`.
- Fase 6 · conexão com Meta/Google Ads (`20261203001000`): `private.ad_logins` (token OAuth **cifrado** pela aplicação, AES-256-GCM; nenhum usuário lê), `ad_accounts` (contas que o login enxerga; `enabled` = importar; `available`; moeda; gerente MCC), `ad_platform_campaigns` (campanha da plataforma → `campaign_id` do Nutra), `ad_platform_daily` (dia × campanha da plataforma, centavos). Leitura por `marketing.read`. Funções: `ad_login_save`, `ad_login_secret` (devolve só a cifra; `marketing.manage` ou serviço), `ad_logins_list`, `ad_accounts_discovered` (marca a integração como conectada), `ad_login_failed`, `ad_login_remove` (mantém histórico), `ad_account_set_enabled`, `ad_sync_store` (substitui o período), `ad_sync_failed`, `ad_platform_campaign_link`, `ad_platform_campaign_adopt`, `ad_sync_targets` (só serviço) e `private.ads_rebuild_spend`, que grava em `ad_spend` (`meta_api`/`google_api`) só contas ativas em BRL e ligadas. `marketing_report` passou a ignorar o lançamento manual do dia e campanha que já tem valor importado.
- Dashboard de tráfego (`20261206000100`): `traffic_hours(org, de, até)` devolve conversas (pela entrada) e pedidos confirmados (pela confirmação, com valor) por hora do dia e por dia da semana, no fuso do negócio; exige `marketing.read`; sem tabela nova.
- Criativos, lucro e conversões (`20261206000200`): `ad_platform_ads` (anúncio da plataforma → campanha da plataforma, com conjunto) e `ad_platform_ad_daily` (dia × anúncio, centavos), leitura por `marketing.read`; `private.ad_campaign_for` (ID cadastrado na campanha ou anúncio importado), `private.attribute_imported_ads` (chamada na importação e ao ligar campanha); `conversation_attribute_inbound`, `ad_sync_store` e `ad_platform_campaign_link` redefinidas; `traffic_ads` (custo dos produtos por campanha e criativos com investimento, conversas, vendas, custo e lucro); `ad_conversion_events` (uma compra por pedido devolvida à Meta: pending/waiting/sent/failed/skipped) com `capi_purchase_prepare`/`capi_purchase_result`/`capi_dataset_save`/`capi_retry_targets` (só serviço) e `capi_summary` (`marketing.read`).
- `20261203001100`: token no **Supabase Vault** (`private.ad_logins.secret_id`; a coluna de cifra antiga fica nula), `private.ad_oauth_states` (state de uso único), `ad_platform_campaigns.link_mode` (`auto` liga pelo nome ou cria a campanha; `manual` é respeitado). Funções novas: `ad_oauth_begin`, `ad_oauth_finish`, `ad_login_store`, `ad_login_token`, `ad_accounts_choose`, `private.ads_autolink`, `private.new_campaign_code`; `ad_sync_targets(p_min_age)`. Saíram `ad_login_save`, `ad_login_secret` e `ad_platform_campaign_adopt`.
Fase 7: `ledger_entries` (partidas, imutável), `receivables`, `payables`, `reconciliations`, `frustrated_orders`, `invoices`.
Fase 7 poderá materializar `commission_entries` a partir do razão financeiro. Fase 10: `ai_tools`, `ai_tool_calls`.

## Funis de WhatsApp (migration `20261207000100`)
- `funnels` (nome, gatilho `new_conversation|ad|keyword|manual`, palavras-chave, campanhas e criativos, desenho `flow` em jsonb validado no domínio, ligado). `funnel_media` (tipo, formato, nome, tamanho até 4 MB, voz) com os bytes em `private.funnel_media_data` e o id já enviado ao WhatsApp em `private.funnel_media_wa`.
- `funnel_runs` (um contato no funil: passo atual, situação `running|waiting_reply|waiting_time|done|handed_off|stopped|failed`, próxima hora, resposta pendente, trava de 2 min; no máximo um ativo por conversa) e `funnel_run_steps` (histórico). `conversation_messages.reply_id` guarda o botão tocado.
- Funções: `funnel_save`, `funnel_set_enabled` (desligar encerra quem está no funil), `funnel_delete`, `funnel_media_add`, `funnel_media_delete` (`automations.manage`); `funnel_start_manual`, `funnel_stop_conversation` (`conversations.reply`); só serviço: `funnel_on_inbound` (responde a pergunta ou escolhe o funil: anúncio → palavra-chave → primeira mensagem), `funnel_claim`, `funnel_run_update`, `funnel_step_log`, `funnel_run_active`, `funnel_send_begin`, `funnel_handoff`, `funnel_media_for_send`, `funnel_media_cache`, `conversation_message_reply`.

## Jornada do cliente (migrations `20261208000100` e `20261208000200`)
Só funções de leitura (security definer, checam permissão), sem tabelas novas:
- `private.journey_origin(org, ad, headline, campaign, attribution)` — origem legível: anúncio importado (`ad_platform_ads`), conjunto, campanha da plataforma e campanha do Nutra.
- `public.journey_live(org)` — `realtime.read`; nomes de clientes só com `conversations.read`. Contadores do momento, criativos do dia e feed de 24 h.
- `public.customer_journey(org, conversation, order)` — `conversations.read` e/ou `orders.read`; cada parte aparece conforme a permissão. Pedidos: só os da conversa (ou o pedido aberto).
- `public.funnel_step_stats(org, funnel, days)` — `automations.read`; alcance por passo e escolhas por botão.
