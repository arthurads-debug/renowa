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

## Pay After — máquinas de estado (implementado na Fase 2)
Três eixos independentes por pedido, cada transição validada no servidor e registrada em histórico:
- **Comercial:** rascunho → confirmado → (cancelado). Só `orders.create` cria; só `orders.manage` cancela.
- **Logístico:** aguardando envio → postado → em trânsito → saiu para entrega → entregue | aguardando retirada | devolvendo → devolvido | ocorrência.
- **Financeiro:** a receber → parcialmente recebido → recebido (conciliado) | frustrado | estornado.
- Transições permitidas e permissão exigida ficam na tabela `order_transitions` (o código espelha; um teste compara). Logística e financeiro só andam com o pedido confirmado. Recebimento (`finance.manage`) aceita valor parcial; ao atingir o total passa a recebido; não aceita valor acima do saldo.
- Totais (subtotal, desconto, frete, total) são calculados **no banco** a partir do preço do cadastro no momento da criação; a tela mostra só uma estimativa. Desconto não pode passar do subtotal.
- Pedido nasce como rascunho com número sequencial por organização; o vendedor é quem cria (ou outro escolhido por quem tem `orders.manage`).
Pedido criado dentro da conversa (Fase 3) guarda `conversation_id`.

## CRM e tarefas (Fases 2 e 8)
- O status do negócio segue o tipo da etapa (aberta/ganho/perdido). Só o responsável, quem criou ou `crm.manage` move um negócio. Etapa com negócios não pode ser removida.
- Tarefa: quem tem `tasks.manage` cria e atribui; o responsável é notificado e pode só mudar o status.

## Painéis (Fase 9)
- Vendas contam pela data de **confirmação** no fuso da organização; recebido, pela data do recebimento. Modo TV (`realtime.tv` sem `realtime.read`) não recebe ranking com nomes nem dados de clientes.

## Paylog (Fase 5) — baseado na documentação oficial v1
- Estados de sincronização: `draft`, `pending`, `processing`, `synced`, `failed`, `uncertain`, `review`.
- A API **não** documenta idempotência na criação de pedidos (`POST /pedidos` e `/pedidos/carrinho`). Após timeout/erro 5xx o pedido vai para `uncertain`; antes de reenviar, o worker consulta `GET /pedidos?cpf=…&order=desc` e procura `referencia_externa` igual ao nosso id. Encontrou → `synced`. Não encontrou após janela de confirmação → reenvia. Ambíguo → `review` (humano).
- Webhooks v2: verificação HMAC-SHA256 do corpo bruto (`X-Webhook-Signature`), dedupe por `idempotency_key` e também por `event + pedido_id (+ tracking_code)` (reenvio em lote gera chaves novas).
- `shipment.delivered` → notificação ao vendedor dono da conversa com link `/atendimentos/{conversationId}?order={orderId}`.

## Atendimento (Fase 3)
- Atribuição com controle de concorrência (versão otimista + `SELECT … FOR UPDATE SKIP LOCKED`); métodos: round robin, menor carga, fixo por carteira, por habilidade/fila. Um atendimento tem no máximo um responsável.

## Comissões (Fase 8)
- Implementado: base = **valor recebido** dos pedidos com recebimento registrado no período (a conciliação bancária entra na Fase 7). Plano individual tem prioridade sobre o padrão da equipe. Versões de taxa são imutáveis; o cálculo usa a versão vigente na data do recebimento, com arredondamento bancário (meio para o par) igual ao do código. Quem não tem `commissions.manage` nem `team.read` vê só a própria linha.

## Pedidos frustrados (Fase 7)
- Contato cordial e limitado (sem cobrança agressiva): número máximo de tentativas e intervalos configuráveis; registro de cada contato.

## IA (Fase 10)
- Só ferramentas autorizadas pelo cargo do usuário; sem SQL arbitrário; sem recomendações médicas (respostas sobre saúde direcionam a profissional); toda chamada de ferramenta é auditada.

## Valor da venda × taxa do parcelamento (definido em 21/12/2026)
- 4 frascos valem R$ 488 e 6 frascos valem R$ 688. O preço vem do kit cadastrado com a mesma composição (Produtos › Kits), não do código.
- `orders.total_cents` é o que a empresa recebe e a única base de metas, a receber, relatórios, DRE e comissão. `orders.card_fee_cents` é o que o cliente paga a mais pelo parcelamento: só aparece no pedido.
- O que passar do preço do kit vira taxa, no lançamento (só no cartão) e na importação da 123log/AfterPay. Abaixo do preço é desconto e fica como veio.
- Alterar valor (página do pedido): a gestão, com motivo; quem vendeu, só no rascunho. Pedido pago, estornado, cancelado ou com nota fiscal não muda. Cada mudança fica em `order_value_changes`.
- Para a 123log vai o que o cliente paga (venda + taxa). Pedido já enviado não é atualizado lá.

## Logística da 123log (definido em 21/12/2026)
- Além do frete, a 123log cobra "Logística" (separação e despacho) por pedido. É um custo próprio, `orders.handling_cost_cents`, somado aos custos em todos os relatórios e sempre mostrado separado do frete.
- Só vale o valor lido no relatório da 123log (coluna Logística); vazio quer dizer que ainda não foi cobrada. Nada é estimado.
- Termo/Boleto e Split, do mesmo relatório, estavam zerados e ainda não são lidos.

## Criativo automático da vendedora (definido em 22/12/2026)
- Se as campanhas ligadas à vendedora (e que contam nos relatórios) têm um único criativo, o pedido que ela lança já vem nele. Ela pode trocar ou marcar "não veio de anúncio", e a escolha dela vale.
- Pedido de fora (123log, AfterPay) entra no criativo dela quando passa a ter vendedora e não tem outra origem (`attribution = 'seller'`).
- Troca de campanha (28/12/2026): se alguma campanha ligada a ela está ativa, só contam os anúncios das ativas; a pausada fica nos relatórios, mas não recebe venda nova sozinha.
- Com mais de um criativo entre os que contam, nada é automático.

## Perdas na entrega e frustração esperada (definido em 22/12/2026)
- **Devolvido** (e voltando): a venda não será paga; perde frete e logística; o produto volta. **Roubado ou extraviado** (`stolen`): perde também o produto; sai de "a receber" (financeiro vira frustrado) e volta se for achado. Entregue e não pago (frustrado): perde produto, frete e logística.
- Marcar: na página do pedido, "Pedido não vai ser entregue" (quem tem `logistics.manage`), ou sozinho quando a 123log informa.
- Estoque: devolvido repõe uma vez só. Concluir a devolução como "Descartado" tira de novo e o produto vira prejuízo. Produto guardado na 123log não é somado aqui: o saldo é o de lá, que lança o próprio "Retorno de Estoque".
- **Frustração esperada:** começa em 10% a cada abertura, não é gravada. Vale sobre todas as vendas do período; o que já se perdeu conta primeiro e só a diferença sai dos pedidos em aberto. Supõe que o pedido frustrado é devolvido: produto e comissão não são gastos, o frete sim. Conta em `packages/shared/src/forecast.ts`.
