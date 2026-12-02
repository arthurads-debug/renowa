# Regras de negócio — Nutra

## Gerais (vigentes desde a Fase 1)
- **Multiorganização:** todo dado de negócio tem `organization_id`; RLS impede leitura/escrita cruzada.
- **Permissões:** checadas no backend (serviço de domínio) **e** no banco (RLS). Esconder no menu não é segurança.
- **Cargos (10):** Proprietário, Administrador, Gerente, Supervisor de atendimento, Vendedor, Logística, Financeiro, Marketing, Analista, Painel TV. Matriz em `packages/shared/src/rbac.ts` (exibida em Administração › Permissões).
- Ninguém atribui ou altera cargo acima do próprio; ninguém altera o próprio vínculo; toda organização mantém ≥1 proprietário ativo.
- Suspensão de membro corta o acesso na hora (as funções de permissão só consideram vínculos ativos).
- **Dinheiro:** inteiro em centavos; percentuais em basis points com arredondamento bancário; rateios pelo maior resto (nenhum centavo some). Cálculo financeiro só no servidor.
- **Tempo:** gravado em UTC; dia de negócio e exibição em `America/Belem` (ou fuso da org).
- **Integrações:** só ficam "conectadas" após teste real registrado (`last_tested_at`, garantido por CHECK). Sem credenciais: "Aguardando credenciais".
- **Auditoria:** toda mudança em entidades auditadas grava antes/depois e ator; registros são imutáveis e encadeados por hash.

## Pay After — máquinas de estado (a implementar na Fase 2)
Três eixos independentes por pedido, cada transição validada no servidor e registrada em histórico:
- **Comercial:** rascunho → confirmado → (cancelado). Só `orders.create` cria; só `orders.manage` cancela.
- **Logístico:** aguardando envio → postado → em trânsito → saiu para entrega → entregue | aguardando retirada | devolvendo → devolvido | ocorrência.
- **Financeiro:** a receber → parcialmente recebido → recebido (conciliado) | frustrado | estornado.
Pedido criado dentro da conversa (Fase 3) guarda `conversation_id`.

## Paylog (Fase 5) — baseado na documentação oficial v1
- Estados de sincronização: `draft`, `pending`, `processing`, `synced`, `failed`, `uncertain`, `review`.
- A API **não** documenta idempotência na criação de pedidos (`POST /pedidos` e `/pedidos/carrinho`). Após timeout/erro 5xx o pedido vai para `uncertain`; antes de reenviar, o worker consulta `GET /pedidos?cpf=…&order=desc` e procura `referencia_externa` igual ao nosso id. Encontrou → `synced`. Não encontrou após janela de confirmação → reenvia. Ambíguo → `review` (humano).
- Webhooks v2: verificação HMAC-SHA256 do corpo bruto (`X-Webhook-Signature`), dedupe por `idempotency_key` e também por `event + pedido_id (+ tracking_code)` (reenvio em lote gera chaves novas).
- `shipment.delivered` → notificação ao vendedor dono da conversa com link `/atendimentos/{conversationId}?order={orderId}`.

## Atendimento (Fase 3)
- Atribuição com controle de concorrência (versão otimista + `SELECT … FOR UPDATE SKIP LOCKED`); métodos: round robin, menor carga, fixo por carteira, por habilidade/fila. Um atendimento tem no máximo um responsável.

## Comissões (Fase 8)
- Base recomendada: **recebimentos conciliados** (não pedidos criados). Plano de comissão versionado; o cálculo usa a versão vigente na data do fato gerador; mudanças não reescrevem o passado.

## Pedidos frustrados (Fase 7)
- Contato cordial e limitado (sem cobrança agressiva): número máximo de tentativas e intervalos configuráveis; registro de cada contato.

## IA (Fase 10)
- Só ferramentas autorizadas pelo cargo do usuário; sem SQL arbitrário; sem recomendações médicas (respostas sobre saúde direcionam a profissional); toda chamada de ferramenta é auditada.
