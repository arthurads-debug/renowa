# Integrações — Nutra

Regra: nenhuma integração aparece como conectada sem teste real feito pelo servidor (`integration_connections.last_tested_at`, imposto por CHECK). Sem credenciais: **Aguardando credenciais**.

| Provedor | Fase | Estado | Credenciais necessárias |
|---|---|---|---|
| Supabase (Auth, Postgres, Storage, Realtime) | 1 | Aguardando credenciais | URL, anon key, connection string |
| Redis (BullMQ) | 1 | Aguardando credenciais | `REDIS_URL` TCP/TLS |
| WhatsApp Cloud API | 3 | Aguardando credenciais | App Secret, verify token, token de sistema, phone number id, WABA id |
| Paylog | 5 | Aguardando credenciais | token Sanctum (painel › Ferramentas › API), segredo do webhook v2 |
| Meta Ads | 6 | Código pronto · Aguardando o app (uma vez) | `META_APP_ID`, `META_APP_SECRET`; permissão `ads_read` |
| Google Ads | 6 | Código pronto · Aguardando o app (uma vez) | `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`; projeto do Cloud com acesso Explorer |
| Notas fiscais | 7 | Provedor não escolhido | — |
| IA | 10 | Aguardando credenciais | chave do provedor |

## Paylog — referência da documentação oficial (lida em 2026-12-02)
Fonte: https://ev.paylog.cash/docs/1.0 (páginas pedidos, rastrear-pedido, criar-pedido-com-pacote, pedidos-carrinho, produtos, introdução, autenticação, webhooks v1/v2). **Ainda não lidas verbatim:** clientes, pacotes, calculadora de frete e a especificação OpenAPI (`/docs/1.0/openapi`) — reler antes de implementar a Fase 5.

- **Base:** `https://ev.paylog.cash/api/v1`. Sem ambiente sandbox documentado → testes reais exigirão cuidado (pedido real) e autorização do usuário.
- **Auth:** `Authorization: Bearer <token>` (Laravel Sanctum), `Accept: application/json`. Token criado no painel, sem expiração, permissões herdadas da conta (`listar_pedido_api`, `criar_pedido_api`, `editar_pedido_api`, `listar_cliente_api`, `criar_cliente_api`, `editar_cliente_api`, `listar_produtos_api`, `criar_produtos_api`, `listar_pacote_api`). 401 `{"message":"Unauthenticated."}` = token inválido.
- **Endpoints:** `GET/POST /clientes`, `GET/PUT /clientes/{id}`; `GET/POST /produtos`, `GET/PATCH /produtos/{id}`; `GET /pacotes`, `GET /pacotes/{id}`; `GET /pedidos`, `GET /pedidos/{id}` (id numérico ou `codigo_transacao`), `GET /pedidos/{id}/rastreamento`, `POST /pedidos` (com `pacote_id`), `POST /pedidos/carrinho` (itens), `POST /pedidos/{id}/aprovar|cancelar|pausar|retomar`; `POST /frete/calcular` (60/min).
- **Valores em centavos** (`valor_venda`, `valor_unitario`, `frete`, `*_cents`) — compatível com o nosso modelo.
- **Idempotência:** produtos são idempotentes por `codigo_plataforma`; **pedidos e clientes não** (sem `Idempotency-Key`, `referencia_externa` não é única). `GET /pedidos` não filtra por `referencia_externa`: filtrar por `cpf`/`email` + `order=desc` e casar `referencia_externa` no cliente. Pedido inexistente em `GET /pedidos/{id}` retorna 401 `{"code":401,"message":"Não autorizado"}` (diferente do 401 de token).
- **Status do pedido (`status_code_id`):** 1 Pendente, 2 Aguardando Faturamento, 3 Faturado, 4 Preparação, 5 Devolvido, 6 Estornado, 7 Enviado, 8 Parado (+`motivo_parado_id` 1–17), 9 Cancelado, 10 Pago - Aguardando NF/DC, 11 Correção, 12 Agregado (Upsell), 13 Falha no Faturamento, 14 Entregue, 15 Reenviado, 16 Aguardando Transportadora, 17 Etiqueta Pronta, 18 Aguardando Retirada, 19 Saiu para Entrega, 20 Ao Remetente. Status inicial pode ser 1, 10 ou 8 (motivo 13) — ler a resposta.
- **Comandos:** 422 de recusa de estado também devolve o objeto `pedido` → decidir pelo HTTP status/`code`.
- **Webhooks v2 (usar estes):** POST JSON, timeout 30 s; cabeçalhos `X-Webhook-Event`, `X-Webhook-Signature: sha256=<hex HMAC-SHA256(segredo, corpo bruto)>`, `X-Webhook-Test: true` (teste do painel). Eventos `order.created|label_ready|preparing|blocked|refunded|canceled|packing_proof`, `shipment.posted|in_transit|out_for_delivery|awaiting_pickup|returning|delivered|delivery_proof|returned`. Corpo: `event`, `event_label`, `event_timestamp`, `idempotency_key` (uuid, estável em retries), `cancelable`, `order{pedido_id, codigo_transacao, referencia_externa, status{code,label}, customer, items[], frete_cents…}`, `shipment{tracking_code, tracking_url, carrier, tracking_status, occurred_at, delivery_proof…}`, `meta{webhook_version:2}`. Retries: imediato, +10 s, +60 s, +300 s; 3 ciclos falhos pausam o endpoint. Reenvio em lote gera `idempotency_key` nova → dedupe também por `event + pedido_id (+ tracking_code)`.
- **Pagamento:** nenhum endpoint ou webhook de pagamento documentado. No Pay After o recebimento será registrado no financeiro do Nutra (Fase 7) e conciliado com extratos/gateways; status 10 "Pago - Aguardando NF/DC" da Paylog refere-se ao faturamento logístico.

## WhatsApp Cloud API — referência da documentação oficial (lida em 2026-12-03)
Fontes: developers.facebook.com › business-messaging/whatsapp/webhooks/create-webhook-endpoint, webhooks/reference/messages (components, status) e cloud-api/reference/messages; Graph API webhooks/getting-started.
- **Verificação (GET):** `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge` → responder 200 com o `hub.challenge` se o token confere; senão 4xx.
- **Assinatura (POST):** cabeçalho `X-Hub-Signature-256: sha256=<hex>`, HMAC-SHA256 com o **App Secret** sobre o corpo (usamos o corpo bruto, antes de interpretar o JSON).
- **Corpo:** `object=whatsapp_business_account`, `entry[].changes[]` com `field=messages`; `value.metadata.phone_number_id`, `value.contacts[].profile.name` e `wa_id`, `value.messages[]` (`from`, `id` = wamid, `timestamp` em segundos Unix, `type`, `text.body`…), `value.statuses[]` (`id`, `status` sent/delivered/read/failed/played, `errors[]`). Usuários podem vir só com BSUID (`from_user_id`), sem telefone — ainda não suportado (ignorados).
- **Resposta:** 200 para aceitar; falhas são reenviadas por até 7 dias → deduplicar (fazemos pelo wamid).
- **Envio (relido em 2026-12-03, Graph API v27.0):** `POST https://graph.facebook.com/v27.0/{phone-number-id}/messages`, `Authorization: Bearer`, `messaging_product=whatsapp`, `recipient_type=individual`, `to`, `type=text` (`text.body`, até 4096) ou `type=template` (`template.name`, `language.code`, `components[{type:body, parameters[{type:text}]}]`); resposta `messages[].id`. Fora da janela de 24 h desde a última mensagem do cliente só modelo aprovado é aceito (erro 131047). Outros erros tratados: 190 (token), 131026 (não entregável), 132001 (modelo inexistente), limites de taxa.
- **Número e conta:** `GET /{waba-id}/phone_numbers` (id, `display_phone_number`, `verified_name`), `POST /{waba-id}/subscribed_apps` (inscreve o app para receber webhooks), `GET /{waba-id}/message_templates`. A WABA é descoberta pelo `debug_token` (`granular_scopes` com `target_ids`); se não vier, a tela pede o ID da conta (fallback). Token: usuário do sistema do Business Manager, sem validade.
- **No Nutra:** `WHATSAPP_ACCESS_TOKEN` (obrigatória); `WHATSAPP_APP_SECRET`/`WHATSAPP_VERIFY_TOKEN` opcionais (padrão: `META_APP_SECRET` e token derivado mostrado na tela); o `phone_number_id` liga o número à organização em `integration_connections.config`. Endpoint: `https://renowa-theta.vercel.app/nutra/api/webhooks/whatsapp`.
- **Anúncios Click-to-WhatsApp** (webhooks/reference/messages › referral): a mensagem que vem de um anúncio traz `messages[].referral` com `source_id` (ID do anúncio), `source_type` (`ad`, ou `post`), `source_url`, `headline`, `body`, `media_type` (`image|video`), `image_url`/`video_url`/`thumbnail_url`, `ctwa_clid` (ausente em posicionamentos de Status) e `welcome_message.text`. A documentação não garante que o referral venha só na primeira mensagem; o Nutra usa o primeiro que chegar (primeiro toque). `source_id` é casado com `campaigns.ad_ids`; sem campanha, aparece em Tracking › "Anúncios sem campanha".

## Meta Ads (Fase 6) — documentação oficial lida em 2026-12-03
Fontes: graph-api/changelog, facebook-login/guides/advanced/manual-flow, facebook-login/guides/access-tokens/get-long-lived, graph-api/securing-requests, marketing-api/insights, marketing-api/reference/ad-account/insights, graph-api/overview/rate-limiting, graph-api/guides/error-handling.
- **Versão:** Graph/Marketing API mais nova v27.0 (04/11/2026). Marketing API ainda suporta v26.0 e v25.0 (v24.0 venceu em 06/10/2026). O Nutra usa **v26.0** (troca por `META_API_VERSION`).
- **Login:** `https://www.facebook.com/{v}/dialog/oauth?client_id&redirect_uri&state&response_type=code&scope=ads_read&auth_type=rerequest`. Cancelamento volta com `error=access_denied`.
- **Código → token** (só no servidor): `GET graph.facebook.com/{v}/oauth/access_token?client_id&redirect_uri&client_secret&code` → `access_token, token_type, expires_in`. **Longa duração (~60 dias):** `grant_type=fb_exchange_token&client_id&client_secret&fb_exchange_token`. Token expirado não renova: a pessoa conecta de novo (a tela avisa 10 dias antes).
- **appsecret_proof** = HMAC-SHA256(app secret, access token), hex, em toda chamada.
- **Insights:** `GET /act_{id}/insights?level=campaign&time_increment=1&time_range={"since","until"}` (inclusivo) `&fields=campaign_id,campaign_name,spend,impressions,clicks,account_currency,date_start`, paginação por `paging.cursors.after`. `spend` é texto decimal (ex.: "5339.5") — convertido para centavos sem ponto flutuante. Permissão `ads_read`.
- **Contas:** `GET /me/adaccounts?fields=account_id,name,currency,account_status` (a página de referência retornou 404 no dia; campos conferidos no uso real do painel da Renowa).
- **Erros:** 190 = token inválido/expirado (subcódigos 463/467) → "conecte de novo"; 200/10 = permissão; 4, 17, 32, 613, 80000, 80004 = limite de chamadas → tenta na próxima rotina.
- **No Nutra:** `META_APP_ID`, `META_APP_SECRET`. No app da Meta, em *Facebook Login › Configurações › URIs de redirecionamento OAuth válidos*: `https://renowa-theta.vercel.app/nutra/api/oauth/meta`.

## Google Ads (Fase 6) — documentação oficial lida em 2026-12-03
Fontes: google-ads/api/docs/sunset-dates, release-notes, rest/overview, rest/common/search, rest/auth, rest/examples, get-started/dev-token, api-policy/access-levels, account-management/get-account-hierarchy, fields/v26/customer, fields/v26/metrics, identity/protocols/oauth2/web-server.
- **Versão:** v26 (14/10/2026), desligamento previsto nov/2027; v27 prevista para jan/2027. O Nutra usa **v26** (troca por `GOOGLE_ADS_API_VERSION`).
- **OAuth (web server):** `accounts.google.com/o/oauth2/v2/auth` com `access_type=offline`, `prompt=select_account consent`, escopo `https://www.googleapis.com/auth/adwords`. Token: `POST oauth2.googleapis.com/token` (`authorization_code` e depois `refresh_token`). Revogação: `POST oauth2.googleapis.com/revoke`.
- **developer-token:** desde 09/09/2026 é **opcional e ignorado**; o nível de acesso é do **projeto do Google Cloud** dono do OAuth client. Projeto recém-ativado = acesso de teste (erro `CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`); pedir **Explorer** (2.880 operações/dia em contas reais) na página da Google Ads API no Cloud Console. `GOOGLE_ADS_DEVELOPER_TOKEN` é enviado só se existir.
- **Contas:** `GET /v26/customers:listAccessibleCustomers` (sem `login-customer-id`) → `resourceNames: ["customers/{id}"]`. Para cada uma: `SELECT customer_client.id, descriptive_name, manager, currency_code, status, level FROM customer_client WHERE customer_client.level <= 1` com `login-customer-id` = ela mesma; contas filhas de um gerente guardam o gerente (`manager_id`) para as consultas seguintes.
- **Investimento:** `POST /v26/customers/{id}/googleAds:search {query, pageToken}` (páginas de 10.000 linhas, `nextPageToken`), cabeçalhos `Authorization: Bearer` e `login-customer-id` (gerente, sem hífens). GAQL: `SELECT segments.date, campaign.id, campaign.name, metrics.cost_micros, metrics.impressions, metrics.clicks FROM campaign WHERE segments.date BETWEEN 'a' AND 'b' AND metrics.impressions > 0`. `metrics.cost_micros` é INT64 (custo CPC+CPM); a página não diz a unidade por extenso — o Nutra usa a convenção do nome (1 unidade = 1.000.000 micros, na moeda `customer.currency_code`), a mesma em uso no painel da Renowa.
- **No Nutra:** `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET` (opcional `GOOGLE_ADS_DEVELOPER_TOKEN`). No Google Cloud, em *Credenciais › ID do cliente OAuth › URIs de redirecionamento autorizados*: `https://renowa-theta.vercel.app/nutra/api/oauth/google`.

## Como o Nutra usa Meta Ads e Google Ads (fluxo "clicar, entrar e escolher")
- **Uma vez, pela Renowa (dona do app):** `META_APP_ID`/`META_APP_SECRET` e/ou `GOOGLE_ADS_CLIENT_ID`/`GOOGLE_ADS_CLIENT_SECRET` na Vercel e o endereço de retorno cadastrado no app. Sem isso, o cartão mostra "Em preparação" (sem botão). Quem usa o Nutra nunca digita código.
- **Para quem usa:** Tráfego › Conexões › "Conectar com o Facebook/Google" → login na plataforma → volta numa lista de contas com caixas de marcar → "Salvar e importar". Pronto.
- Token guardado no **Supabase Vault** (`vault.create_secret`; cifrado pelo Supabase). Só `ad_login_token` o devolve, ao servidor, para `marketing.manage` ou o serviço. Desconectar apaga o segredo do Vault.
- `state` do OAuth: aleatório (32 bytes), guardado em `private.ad_oauth_states`, uso único, 15 min, amarrado à organização, ao usuário e à plataforma.
- "Conectado" só depois de listar as contas de verdade. Falha real → `error` com a mensagem.
- Importação: 90 dias na primeira vez, depois os últimos 30, substituindo o período. Só contas em BRL. Cada campanha da plataforma entra numa campanha do Nutra com o mesmo nome (ou nova); ajuste manual (inclusive "fora do relatório") é respeitado nas próximas importações.
- Rotina diária às 06:00 (Belém) por Vercel Cron. `CRON_SECRET` é opcional: com ele a rota exige o cabeçalho; sem ele, a rota só importa contas paradas há mais de 6 h (chamadas repetidas não fazem nada) e devolve só contagens.
- O relatório usa o importado no lugar do lançamento manual do mesmo dia e campanha.

## Ativar o app da Meta / Google pela tela (lido em 2026-12-03)
- **Meta:** painel de apps em `developers.facebook.com/apps` (criação em `/apps/creation/`); para quem não está logado ou não é desenvolvedor registrado a página aparece como "Página não encontrada" — registro em `developers.facebook.com/async/registration` (documentation/development/register e create-an-app). Redirecionamento: Login do Facebook › Configurações › "URIs de redirecionamento do OAuth válidos" (facebook-login/web). Teste do par ID + chave: `GET /oauth/access_token?client_id&client_secret&grant_type=client_credentials` (facebook-login/guides/access-tokens › App Access Tokens) e `GET /{app-id}?fields=name` com esse token (graph-api/reference/application). A documentação não mostra o erro exato de chave errada: qualquer falha = recusado.
- **Google:** `POST https://oauth2.googleapis.com/token` com um código inválido: `invalid_client` = cliente/chave errados; `invalid_grant` = cliente válido (RFC 6749 §5.2). Outras respostas não confirmam e a tela pede para tentar de novo. Comportamento real ainda não conferido ao vivo.

## Paylog — uso no Nutra
URL por organização: `https://renowa-theta.vercel.app/nutra/api/webhooks/paylog/{id-da-organização}` (mostrada na tela). Valida `X-Webhook-Signature`, aceita `X-Webhook-Test`, deduplica por `idempotency_key`; eventos `shipment.*` atualizam rastreio e situação logística, `order.blocked` vira ocorrência. A Paylog não informa pagamento.

## IA — Anthropic (Claude)
SDK oficial `@anthropic-ai/sdk`, `client.beta.messages.create` com `model` (padrão `claude-opus-5-5`, troca por `NUTRA_AI_MODEL`), `system`, `max_tokens`, `output_config.effort='low'`; `stop_reason='refusal'` tratado; erros tipados do SDK (autenticação, limite, sobrecarga) com mensagem em português. Consultado na referência oficial do SDK em 2026-12-03.

## Notas fiscais
Hoje: registro manual da nota emitida fora (número, série, chave, PDF). Emissão automática exige contratar um emissor com API (ex.: Focus NFe, NFE.io, eNotas) e o certificado A1; ler a documentação do escolhido antes de implementar.
