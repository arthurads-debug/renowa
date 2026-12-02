# Plano do projeto — Nutra (gestão operacional Pay After)

Prioridade: arquitetura → banco → segurança → regras de negócio → integrações reais → comunicação entre módulos → automações → testes → estabilidade → interface.
Cada fase termina com lint, typecheck, Vitest, Playwright e build verdes e com `IMPLEMENTATION_STATUS.md` atualizado.

| Fase | Escopo | Depende de credenciais |
|---|---|---|
| **1 · Fundação** | Monorepo, arquitetura, migrations, auth, organizações e operações, 10 cargos RBAC (backend + RLS), menu por permissão, auditoria imutável, outbox + consumidores idempotentes, worker, monitoramento técnico, testes | Supabase (rodar de verdade), Redis (worker) |
| **2 · Cadastros e pedidos** | Clientes (PII protegida por `customers.pii`), produtos e kits, pedidos com 3 máquinas de estado (comercial, logístico, financeiro) e histórico, CRM com funis Kanban | Supabase |
| **3 · Multiatendimento WhatsApp** | Cloud API oficial: webhook com verificação `X-Hub-Signature-256`, inbox idempotente, envio de mensagens/templates, mídia no Storage, atribuição com concorrência (round robin, menor carga, fixo, por habilidade), transferência, pedido criado dentro da conversa | Meta (app, número, token), Supabase Storage |
| **4 · Automações** | Construtor visual (XYFlow), versões imutáveis, motor próprio sobre BullMQ (delays, condições, ações, agendamento), retries/DLQ, simulador | Redis |
| **5 · Paylog** | Clientes/produtos/pedidos pela API v1 documentada, estados de sincronização, verificação de existência antes de reenviar após timeout, webhooks v2 com HMAC e idempotência, rastreamento, notificação de entrega ao vendedor com link `/atendimentos/{conversationId}?order={orderId}` | Token Paylog + segredo webhook v2 |
| **6 · Marketing** | OAuth Meta Ads e Google Ads, gerenciador de ativos, visão de tráfego, tracking (UTM, click IDs, CTWA) e atribuição | Apps Meta/Google, developer token |
| **7 · Financeiro** | Razão em centavos com lançamentos imutáveis e estornos, contas a receber/pagar, conciliação, pedidos frustrados (sem cobrança agressiva), notas fiscais via provedor, DRE | Provedor de NF |
| **8 · Equipe** | Comissões versionadas (base: recebimentos conciliados), metas, premiações, desempenho, notificações e tarefas | — |
| **9 · Tempo real e dashboards** | Visão geral, painel Tempo Real (snapshot + Realtime), modo TV sem dados pessoais, relatórios | Supabase Realtime |
| **10 · IA e endurecimento** | Assistente com ferramentas autorizadas por permissão (sem SQL arbitrário, sem recomendação médica), teste ponta a ponta de 27 passos, testes de carga/reinício | Provedor de IA |

## Teste ponta a ponta final (27 passos, Fase 10)
Mensagem WhatsApp recebida → contato/conversa criados → automação dispara → atribuição a vendedor → vendedor responde → cliente/endereço confirmados → pedido criado na conversa → cálculos no servidor → sincronização Paylog → webhooks repetidos sem duplicar → reinício de worker no meio → postagem → em trânsito → entrega → notificação ao vendedor com link da conversa → pagamento registrado → conciliação → comissão calculada na versão vigente → meta atualizada → premiação avaliada → dashboards e Tempo Real refletem → modo TV sem PII → auditoria completa e cadeia íntegra → nenhum evento na DLQ → contagens finais sem duplicidade.
