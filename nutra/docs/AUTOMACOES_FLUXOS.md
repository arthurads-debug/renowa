# Automações visuais (fluxos) — auditoria, arquitetura e plano

Módulo de fluxos no-code do Nutra: editor de nodes e conexões (React Flow) e motor de execução no servidor.
A referência de **comportamento** é o UnderChat (triagem por menu, agente de IA com limite de interações e
transbordo, webhook de entrada, inatividade e respostas inválidas, horários). Nada de código, marca ou visual foi copiado.

## 1. Auditoria do que já existe (2026-12-09)

| Peça | Onde | O que faz | Decisão |
|---|---|---|---|
| Regras automáticas | `domain/automations.ts`, `automation-engine/index.ts`, `/automacoes/regras` | 4 gatilhos fixos (conversa nova, pedido confirmado/logística/financeiro) → 1 ação (WhatsApp, WhatsApp da vendedora, tarefa, aviso). Consumidor `automations` no outbox. | **Mantidas** como estão (simples e em uso). Os fluxos cobrem os casos avançados. |
| Funis do WhatsApp | `domain/funnels.ts`, `automation-engine/funnel.ts`, `components/funnels/*`, migration `20261207000100_funnels.sql` | Motor de conversa com 7 passos (texto, mídia, espera, pergunta com botões/lista, aguardar resposta, passar p/ atendente, fim), estado em `funnel_runs`, trava de 2 min, rotina de cada minuto. Editor próprio em canvas. | **Mantidos e reaproveitados** (agora em `/automacoes/funis`). Fluxos reutilizam a biblioteca de mídia (`funnel_media`), o casamento de opção e o registro da mensagem no atendimento. *Converter um funil em fluxo ficou para depois (não feito).* Um contato nunca fica em funil e fluxo ao mesmo tempo (exclusão mútua no banco). |
| Jornada | `domain/journey.ts` | Linha do tempo do contato a partir de `funnel_run_steps`. | Fluxos gravam `flow_steps`. *A jornada ainda lê só os funis (não feito).* |
| Atendimentos | `conversations.ts`, `phase3_conversations.sql` | Conversas, mensagens (`author_user_id`), distribuição `conv_pick_agent`, notas, status. | Reaproveitado: transferência, nota, encerrar, distribuição. Novo: **setores** (`service_departments`) com 4 modos de distribuição. |
| WhatsApp | `integrations/whatsapp.ts`, `domain/whatsapp.ts`, `lib/wa-config.ts`, webhook | Cloud API oficial (texto, mídia, interativo, template, "digitando"), assinatura do webhook, tokens no Vault, coexistência. | Reaproveitado atrás da interface `WhatsAppPort` (abstrai o provedor). |
| Outbox | `events/outbox.ts` (`enqueue`, `consumeOnce`, `drainOnce`), `/api/cron/outbox` (pg_cron a cada minuto) | Entrega "pelo menos uma vez", efeito "exatamente uma vez" por consumidor. | **Fila dos fluxos = Postgres** (ver ADR-F1). Novo consumidor `flows`. |
| RBAC | `shared/rbac.ts`, semente gerada | `automations.read` / `automations.manage`. | Novas permissões granulares (ver §5). Gerador passa a escrever a semente **mais nova** (a antiga já foi aplicada). |
| IA (Nina) | `lib/claudia-core.ts`, `domain/claudia.ts`, `nina-actions.ts`, `lib/ai.ts` | Claude pela API de Mensagens, ferramentas com zod, leituras na hora e escritas com confirmação. | Reaproveitado o cliente/erros de `lib/ai.ts`. Agentes de fluxo têm cadastro próprio e ferramentas **próprias e estreitas** (o cliente final não confirma cartões). |
| Notificações, tarefas, CRM, pedidos, clientes | `team.ts`, `commercial.ts`, `private.notify` | Serviços com `requirePermission`. | Ações internas dos fluxos chamam **esses serviços** numa transação com a identidade de quem publicou a versão (RLS + permissões valem). |

## 2. Arquitetura

```
evento (webhook WhatsApp, pedido, CRM, webhook externo, agendamento, início manual)
   └─ outbox_events ──(drain a cada minuto e logo após o webhook)──▶ consumidor `flows` (consumeOnce, só banco)
          ├─ sessão esperando aquele evento/resposta? → grava em flow_inbox (dedupe por chave)
          └─ senão: flow_triggers elegíveis → cria flow_sessions fixadas na versão publicada (dedupe/reentrada)
runFlows (fora de transação; mesma rotina de cada minuto + after() do webhook)
   └─ flow_claim (FOR UPDATE SKIP LOCKED, trava com lock_token) → interpretador → executores do Node Registry
          ├─ efeitos externos via flow_effects (idempotência; resultado desconhecido NÃO é repetido)
          ├─ cada passo → flow_steps (entrada/saída redigidas, duração, porta escolhida)
          └─ estado → flow_sessions (ativo, aguardando resposta/evento/intervalo, pausado, transferido, concluído, cancelado, falha)
```

- **Contratos compartilhados** (`packages/validation/src/flows/`): definição de cada tipo de node (tipo, nome, categoria, ícone,
  schema zod da configuração, configuração padrão, portas de entrada/saída, campos do formulário, validador, schema da saída),
  grafo, variáveis, condições e validação de publicação. A tela e o motor importam o mesmo arquivo.
- **Executores** (`packages/automation-engine/src/flows/executors/`): um por tipo (`Record<FlowNodeType, Executor>` — o
  TypeScript impede tipo sem executor). Recebem portas (adaptadores): WhatsApp, HTTP, IA, ações internas, relógio, sorteio.
- **Simulador**: o mesmo interpretador com adaptadores de teste (memória, relógio virtual, falhas forçadas). Não grava nada.

### ADR-F1 — Fila em Postgres, não Redis
O projeto já entrega eventos pelo outbox + pg_cron (a cada minuto) + `after()` no webhook; o worker BullMQ não tem host em
produção. Esperas de 24 h precisam sobreviver a deploy: ficam em `flow_sessions.wake_at` e são retomadas pela rotina.
`FOR UPDATE SKIP LOCKED` + `locked_until` + `lock_token` dão trava por sessão sem Redis. Custo: latência de até 1 min para
esperas longas (respostas do cliente são processadas na hora pelo `after()` do webhook).

### ADR-F2 — Ações internas com a identidade de quem publicou
Executor interno abre `withUser(publicador)`: RLS, `requirePermission` e auditoria dos serviços existentes valem. Se a pessoa
perder a permissão ou sair da equipe, o node falha com mensagem clara (não há "superusuário" do robô). Criar pedido exige,
além de `orders.create`, a opção "permitir criar pedido" na configuração do fluxo.

### ADR-F3 — Exclusão mútua funil × fluxo e parada quando humano assume
Uma conversa tem no máximo um robô: `funnel_on_inbound` ignora conversas com sessão de fluxo ativa e o fluxo não inicia
em conversa com funil ativo. Mensagem de saída escrita por pessoa (`author_user_id`) ou enviada pelo celular (coexistência)
marca as sessões da conversa como **transferidas** (gatilho no banco), e o motor confere antes de cada envio.

### ADR-F4 — Resultado desconhecido não é repetido
Antes de um efeito externo o motor grava `flow_effects(pending)` com chave `sessão:node:visita`. Se o processo cair entre o
envio e a confirmação, a próxima tentativa encontra `pending`: para WhatsApp confere a mensagem no atendimento (tem id do
WhatsApp? então foi); sem como verificar (HTTP não idempotente), marca `unknown` e segue pela saída de erro, sem reenviar.

## 3. Banco (migrations novas, não destrutivas)
`20261219000100_rbac_seed_flows.sql` (semente regenerada) e `20261219000200_flows.sql`:
`flows`, `flow_versions` (imutável), `flow_triggers`, `flow_sessions`, `flow_steps`, `flow_inbox`, `flow_effects`,
`flow_credentials` (segredo no Vault), `flow_webhooks`, `ai_agents`, `ai_knowledge_docs`, `service_departments`,
`service_department_members`, `flow_suppressions`, `flow_settings` (organização). Todas com `organization_id`, RLS por
permissão e auditoria (`audit_emit`). Reaproveita `customers`, `orders`, `conversations`, `profiles`, `whatsapp_numbers`,
`outbox_events`, `processed_events`.

## 4. Etapas (cada uma testada antes da próxima)
1. Auditoria (este documento) · 2. Contratos, banco e arquitetura · 3. Editor visual · 4. Node Registry · 5. Motor ·
6. Gatilhos e eventos · 7. WhatsApp · 8. Integrações internas · 9. Agentes de IA · 10. Simulador · 11. Versionamento ·
12. Dashboard e observabilidade · 13. Segurança e testes · 14. Documentação.

## 5. Permissões
`automations.read` (ver), `automations.create`, `automations.edit`, `automations.test`, `automations.publish`,
`automations.pause` (pausar, retomar e cancelar execuções), `automations.logs` (histórico detalhado),
`automations.integrations` (credenciais, webhooks e agentes de IA). `automations.manage` continua para regras e funis.

## 6. Telas (menu Automações)
| Aba | Caminho | Permissão para ver | O que faz |
|---|---|---|---|
| Visão geral | `/automacoes` | `automations.read` | KPIs por período, fluxo e situação (execuções, concluídas, com a equipe, falhas, tempo médio, mensagens, chamadas e custo de IA), tabela por fluxo, blocos com mais erros e onde os contatos param. |
| Meus fluxos | `/automacoes/fluxos` | `automations.read` | Busca, filtro por situação e etiqueta, números de 30 dias, editar, execuções, exportar, duplicar, pausar/reativar, arquivar/restaurar, importar arquivo. |
| Editor | `/automacoes/fluxos/<id>` | `automations.read` (editar: `automations.edit`) | Canvas pontilhado, biblioteca com busca e categorias (arrastar ou clicar), blocos com ícone, campos inline, uma saída por opção, apagar e indicador de erro; conexões curvas; zoom, minimapa e "caber na tela"; seleção múltipla (Shift), copiar/colar/duplicar (⌘C/⌘V/⌘D, só na memória da página), desfazer/refazer, organizar (dagre); salvamento automático do rascunho a cada 1,2 s com controle de revisão (outra aba → aviso de conflito); validação ao vivo com as mesmas regras do servidor; Validar, Testar (simulador) e Publicar (com nota); painel de versões com restaurar. |
| Modelos | `/automacoes/modelos` | `automations.read` (usar: `automations.create`) | Modelos prontos e "em branco"; usar cria um rascunho, nada é publicado sozinho. |
| Execuções | `/automacoes/execucoes` e `/<id>` | `automations.read` (passos e efeitos: `automations.logs`) | Lista com filtros; detalhe com caminho percorrido, entrada/saída de cada passo, variáveis, ações externas; pausar, retomar, cancelar e tentar de novo (`automations.pause`). Repetir é bloqueado se alguma ação externa ficou com resultado desconhecido. |
| Logs e erros | `/automacoes/logs` | `automations.logs` | Erros e novas tentativas por bloco, com link para a execução. |
| Agentes de IA | `/automacoes/agentes` | `automations.read` (editar: `automations.integrations`) | Agentes (modelo, instruções, ferramentas, base de conhecimento, palavras de transbordo, limite, tempo, o que fazer em falha) e documentos. Sem `ANTHROPIC_API_KEY`: faixa "IA aguardando credenciais". |
| Credenciais | `/automacoes/credenciais` | `automations.read` (editar: `automations.integrations`) | Credenciais no Vault (Bearer, cabeçalho, Basic, HMAC; domínios permitidos) e webhooks de entrada com a URL e o contrato de assinatura. |
| Configurações | `/automacoes/configuracoes` | `automations.read` | Palavras de descadastro, limite diário por contato e horário de silêncio (`automations.publish`); setores e distribuição (`conversations.assign`); lista de quem não recebe mensagens automáticas (`automations.edit`). |
| Funis / Regras | `/automacoes/funis`, `/automacoes/regras` | como antes | Módulos anteriores, sem mudança de comportamento. |

Na conversa (`/atendimentos/<id>`) há "Colocar no fluxo" para fluxos ativos com o gatilho **Início manual**.

## 7. Webhook de entrada (gatilho "Webhook recebido")
`POST /nutra/api/webhooks/fluxos/<token>` com JSON (até 256 KB) e os cabeçalhos:
`x-nutra-timestamp` (segundos Unix, tolerância de 5 min), `x-nutra-signature: sha256=<hex HMAC-SHA256(segredo, "<timestamp>.<corpo>")>`,
`x-nutra-delivery` (opcional; sem ele o id é o hash do corpo). Respostas: 202 aceito, 401 assinatura/hora inválida, 404 token
desconhecido, 410 desligado, 413 grande demais, 503 "Aguardando credenciais" (credencial apagada). Telefone do contato:
`wa_id`, `whatsapp`, `telefone` ou `phone` (10 a 15 dígitos); sem telefone o fluxo roda só com ações internas/externas.
Webhooks e chamadas HTTP de saída assinam do mesmo jeito (`x-nutra-signature`) quando a credencial é HMAC.

## 8. Segurança
- Segredos só no Vault (ligação em `private.flow_credential_secrets`); a tela mostra só os 4 últimos caracteres. O segredo é lido no servidor na hora da chamada e não entra nos passos: o passo de HTTP guarda só o status e o corpo da resposta (dados de terceiros — quem vê é quem tem `automations.logs`).
- HTTP de saída: só `https`, portas 443/8443, sem usuário na URL, nomes internos bloqueados, IP privado bloqueado **na conexão** (DNS resolvido e conferido), redirecionamento manual (até 3, cada um conferido), 1 MB de resposta, tempo máximo, lista de domínios por credencial.
- Ações internas rodam com a identidade de quem publicou a versão (RLS + permissões). Sem permissão → falha com mensagem clara.
- Exportação nunca leva `credentialId`/`webhookId`; importar cria rascunho.

## 9. O que não foi feito / limites conhecidos
- **Nada foi executado contra a API real do WhatsApp nem da Anthropic** a partir dos fluxos: só `fetch` simulado e o simulador.
- O editor **não foi visto rodando num navegador** nesta etapa (a prévia local sem banco foi recusada pelo controle de permissões); a lógica do canvas tem testes unitários e o build compila, mas a interação (arrastar, conectar, painel) precisa de uma conferência na tela.
- Converter funil em fluxo e mostrar os fluxos na jornada do contato: não feitos.
- Fila em Postgres com rotina de 1 minuto: esperas longas podem atrasar até 1 min (respostas do cliente são processadas na hora).
- Migrations `20261219000100` e `20261219000200` **não aplicadas em produção** (esperam o OK do usuário).
