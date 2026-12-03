# Integrações — Nutra

Regra: nenhuma integração aparece como conectada sem teste real feito pelo servidor (`integration_connections.last_tested_at`, imposto por CHECK). Sem credenciais: **Aguardando credenciais**.

| Provedor | Fase | Estado | Credenciais necessárias |
|---|---|---|---|
| Supabase (Auth, Postgres, Storage, Realtime) | 1 | Aguardando credenciais | URL, anon key, connection string |
| Redis (BullMQ) | 1 | Aguardando credenciais | `REDIS_URL` TCP/TLS |
| WhatsApp Cloud API | 3 | Aguardando credenciais | App Secret, verify token, token de sistema, phone number id, WABA id |
| Paylog | 5 | Aguardando credenciais | token Sanctum (painel › Ferramentas › API), segredo do webhook v2 |
| Meta Ads | 6 | Aguardando credenciais | app id/secret com revisão de `ads_read`/`ads_management` |
| Google Ads | 6 | Aguardando credenciais | OAuth client, developer token |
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
- **Envio:** `POST https://graph.facebook.com/{versão}/{phone-number-id}/messages`, `Authorization: Bearer`, corpo com `messaging_product`, `recipient_type`, `to`, `type`; resposta `messages[].id`. **Ainda não implementado** (sem credenciais). Antes de implementar, reler a versão vigente da Graph API, o formato de texto/mídia e a regra de janela de atendimento/modelos (página não obtida nesta leitura).
- **No Nutra:** variáveis `WHATSAPP_VERIFY_TOKEN` e `WHATSAPP_APP_SECRET` (servidor); o `phone_number_id` liga o número à organização em `integration_connections.config`. Endpoint: `https://renowa-theta.vercel.app/nutra/api/webhooks/whatsapp`.
- **Anúncios Click-to-WhatsApp** (webhooks/reference/messages › referral): a mensagem que vem de um anúncio traz `messages[].referral` com `source_id` (ID do anúncio), `source_type` (`ad`, ou `post`), `source_url`, `headline`, `body`, `media_type` (`image|video`), `image_url`/`video_url`/`thumbnail_url`, `ctwa_clid` (ausente em posicionamentos de Status) e `welcome_message.text`. A documentação não garante que o referral venha só na primeira mensagem; o Nutra usa o primeiro que chegar (primeiro toque). `source_id` é casado com `campaigns.ad_ids`; sem campanha, aparece em Tracking › "Anúncios sem campanha".

## Meta Ads, Google Ads, NF, IA
Detalhar ao iniciar cada fase, lendo a documentação oficial vigente (sem inventar endpoints).
