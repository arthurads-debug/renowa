# Catálogo de eventos internos — Nutra

Padrão: **transactional outbox**. O evento é gravado em `outbox_events` na mesma transação da mudança; o worker publica no BullMQ (`nutra-domain-events`, um job por consumidor, `jobId = <consumidor>__<eventId>`); cada consumidor registra `processed_events(consumer, event_id)` na mesma transação dos seus efeitos. Entrega: pelo menos uma vez; efeito: exatamente uma vez por consumidor. Após 8 tentativas (backoff exponencial) → `dead_letter_events`.

Envelope (`DomainEvent`): `id` (uuid), `organizationId`, `type`, `version`, `aggregateType`, `aggregateId`, `payload`, `occurredAt` (ISO UTC). Payload dos eventos gerados por gatilho: `{ before, after, actor_user_id }`. `idempotency_key` = `audit:<audit_id>`.

## Fase 1 (emitidos hoje)
| Tipo | Origem | Consumidores |
|---|---|---|
| `organization.created` / `.updated` | gatilho em `organizations` | nenhum ainda |
| `operation.created` / `.updated` | `operations` | nenhum ainda |
| `membership.created` / `.updated` / `.deleted` | `memberships` | nenhum ainda (Fase 8: notificações) |
| `integration.created` / `.updated` | `integration_connections` | nenhum ainda (Fase 9: monitoramento/alertas) |

## Fases 2, 8 e 9 (emitidos a partir das migrations de 2026-12-03)
| Tipo | Origem | Consumidores |
|---|---|---|
| `customer.*`, `customer.private.*` (CPF mascarado), `customer.address.*` | gatilhos | nenhum ainda |
| `product.*`, `kit.*`, `kit.item.*` | gatilhos | nenhum ainda |
| `order.created` / `.updated` | gatilho em `orders` | nenhum ainda (Fase 5: Paylog) |
| `order.commercial_status_changed`, `order.logistics_status_changed`, `order.financial_status_changed` | funções `order_transition` / `order_receive` | nenhum ainda |
| `pipeline.*`, `pipeline.stage.*`, `deal.*` | gatilhos | nenhum ainda |
| `task.*`, `goal.*`, `commission.plan.*`, `commission.version.*` | gatilhos | nenhum ainda |
| `award.granted` | gatilho em `awards` | nenhum ainda |
| `invitation.created` / `.updated` | gatilho em `invitations` | nenhum ainda |
| `notification.created` | `private.notify` | nenhum ainda (canal de push futuro) |

As **notificações** em si são gravadas por gatilhos na mesma transação da mudança (tarefa atribuída, pedido entregue/com ocorrência/recebido, negócio atribuído, vínculo criado/cargo alterado, premiação) — não dependem do worker, que ainda não tem host em produção.

## Fase 5 · Logística interna
| Tipo | Origem | Observação |
|---|---|---|
| `logistics.incident.created` / `.updated` | gatilho `audit_emit` em `logistics_incidents` | o responsável também recebe notificação na mesma transação |
| `logistics.return.created` / `.updated` | gatilho `audit_emit` em `order_returns` | abrir/receber devolução também gera `order.logistics_status_changed` |

## Fase 7 · Financeiro interno
| Tipo | Origem | Observação |
|---|---|---|
| `payment.created` / `.updated` | gatilho `audit_emit` em `order_payments` | conciliar/desfazer é um `.updated`; `order.financial_status_changed` agora leva `method` |
| `payable.created` / `.updated` | gatilho `audit_emit` em `payables` | pagar e cancelar são `.updated` |

## Fase 3 · Atendimentos
| Tipo | Origem | Observação |
|---|---|---|
| `conversation.message_received` | `public.conversation_ingest` (webhook) | chave de idempotência `conv-in:{org}:{wamid}`; informa se a conversa é nova ou foi reaberta |
| `conversation.assigned` | `conversation_assign` / `conversation_claim` | de/para e quem fez; o novo responsável recebe notificação na mesma transação |
| `conversation.status_changed` | `conversation_set_status` | aberto, aguardando cliente, encerrado |
| `conversation.settings.*`, `conversation.agent.*` | gatilho `audit_emit` | mudanças na distribuição |

## Fase 6 · Marketing (parte interna)
| Tipo | Origem | Observação |
|---|---|---|
| `campaign.created/updated/deleted` | gatilho `audit_emit` | inclui mudanças de código, anúncios ligados e status |
| `ad_spend.created/updated` | gatilho `audit_emit` | lançamento manual do investimento diário |

A atribuição de conversas e pedidos é gravada nas próprias linhas (`campaign_id`, `attribution`) e aparece na auditoria das tabelas `conversations`/`orders`; não há evento próprio.

## Automações visuais (fluxos) — migration `20261219000200_flows.sql` (aplicada em produção em 10/12/2026)
| Tipo | Origem | Observação |
|---|---|---|
| `flow.published` | `public.flow_publish` | `{flow_id, version, version_id, actor_user_id}`; chave `flow-pub:{version_id}` |
| `flow.webhook_received` | rota `/api/webhooks/fluxos/<token>` → `flowWebhookReceived` | corpo recebido + `wa_id`; chave pela entrega (`x-nutra-delivery` ou hash) — a mesma entrega não inicia dois fluxos |
| `flow.*`, `flow.version.*`, `flow.credential.*`, `flow.webhook.*`, `flow.settings.*` … | gatilho `audit_emit` | auditoria (rascunho e segredos fora do payload) |

**Consumidor `flows`** (`automation-engine/flows/runtime.ts`, roda antes de `funnels` no `drainEvents`, ignora a organização de demonstração):
`conversation.message_received` (resposta para sessão esperando ou gatilho de mensagem/nova conversa), `conversation.status_changed`,
`customer.created/updated` (etiqueta), `deal.created/updated`, `order.created`, `order.*_status_changed`, `flow.webhook_received`.
Grava em `flow_inbox` (sessão esperando) ou cria `flow_sessions` fixadas na versão publicada; quem executa é `runFlows` (mesma rotina
de cada minuto e `after()` do webhook). Avisos para a equipe usam `private.notify` com o tipo `flow.notice`.

## Planejados
| Tipo | Fase | Consumidores previstos |
|---|---|---|
| `message.sent` | 3 (envio, aguarda credenciais) | desempenho, tempo real |
| `automation.run.started/completed/failed` | 4 | monitoramento |
| `paylog.order.synced`, `paylog.order.sync_failed`, `paylog.order.uncertain`, `shipment.status_changed`, `shipment.delivered` | 5 | notificação ao vendedor (link `/atendimentos/{conversationId}?order={orderId}`), financeiro |
| `ad.spend.imported` | 6 (OAuth Meta/Google) | relatórios |
| `invoice.issued` | 7 (emissor de NF) | pedido, cliente |
| `commission.calculated`, `goal.progressed` | 8+ | tempo real (hoje o progresso é calculado ao vivo, sem evento) |
