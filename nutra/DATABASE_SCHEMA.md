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

## Fases seguintes (planejado — ver PROJECT_PLAN.md)
Fase 2: `customers`, `customer_addresses`, `products`, `kits`, `kit_items`, `orders`, `order_items`, `order_status_history` (3 máquinas de estado), `pipelines`, `pipeline_stages`, `deals`.
Fase 3: `channels`, `contacts`, `conversations`, `messages`, `conversation_assignments` (com `version` para concorrência otimista), `assignment_rules`, `webhook_inbox`.
Fase 4: `automations`, `automation_versions` (grafo XYFlow imutável por versão), `automation_runs`, `automation_steps`.
Fase 5: `paylog_sync` (estados rascunho/aguardando/processando/sincronizado/falha/incerto/revisão), `paylog_webhook_events` (único por `idempotency_key`), `shipments`, `tracking_events`.
Fase 6: `ad_accounts`, `ad_assets`, `oauth_tokens` (cifrados), `touchpoints`, `attributions`.
Fase 7: `ledger_entries` (partidas, imutável), `receivables`, `payables`, `reconciliations`, `frustrated_orders`, `invoices`.
Fase 8: `commission_plans` + `commission_plan_versions`, `commission_entries`, `goals`, `awards`, `notifications`, `tasks`.
Fase 9: `realtime_snapshots`. Fase 10: `ai_tools`, `ai_tool_calls`.
