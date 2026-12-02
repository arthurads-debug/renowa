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

## Planejados
| Tipo | Fase | Consumidores previstos |
|---|---|---|
| `customer.created/updated` | 2 | tracking, IA (índice) |
| `order.created`, `order.commercial_status_changed`, `order.logistics_status_changed`, `order.financial_status_changed` | 2 | Paylog sync, financeiro, comissões, dashboards |
| `message.received`, `message.sent`, `conversation.assigned`, `conversation.closed` | 3 | automações, desempenho, tempo real |
| `automation.run.started/completed/failed` | 4 | monitoramento |
| `paylog.order.synced`, `paylog.order.sync_failed`, `paylog.order.uncertain`, `shipment.status_changed`, `shipment.delivered` | 5 | notificação ao vendedor (link `/atendimentos/{conversationId}?order={orderId}`), financeiro |
| `ad.spend.imported`, `touchpoint.recorded`, `attribution.computed` | 6 | relatórios |
| `ledger.entry.posted`, `payment.received`, `payment.reconciled`, `order.frustrated`, `invoice.issued` | 7 | comissões, metas, DRE |
| `commission.calculated`, `goal.progressed`, `award.granted`, `task.created`, `notification.created` | 8 | tempo real |
