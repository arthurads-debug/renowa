# Nutra no computador e Funil de vendas — desenho aprovado em 28/12/2026

**Por quê.** O dono gostou do celular (layout, funções, interações) e quer o mesmo no computador, bonito e simples de entender. Também quer ver a conversão da operação e onde está o gargalo.
**Prévia aprovada:** `docs/previas/nutra-computador.html`.

## Caminhos considerados
1. Só alargar as regras do celular para o computador: barato, mas as telas continuam longas e repetidas. Descartado depois da primeira prévia ("não gostei tanto").
2. **Escolhido:** Início do computador refeito, tela nova do funil e as regras do celular (cartões sem borda, pílulas) valendo em todas as telas do computador.
3. Refazer tela por tela: muito maior, sem ganho claro agora.

## Funil (`/funil`, permissão `reports.read`)
- Etapas: viram o anúncio → clicaram → conversaram → compraram → enviados → entregues → pagos. As de anúncio só aparecem com `marketing.read` e com dados importados.
- Pedidos entram pela data de confirmação. Cada pedido fica em uma situação só: esperando envio, a caminho, para cobrar, pago, não pago ou voltou.
- **Só conta como perda quem já teve resposta:** entrega = entregues ÷ (entregues + voltaram); pagamento = pagos ÷ (pagos + não pagos). "Enviados" é andamento, nunca gargalo.
- Gargalo: a etapa que caiu em relação ao período anterior de mesmo tamanho e que mais custa em pedidos. Exige amostra mínima e queda além do acaso (teste de duas proporções). Sem referência inventada de mercado.
- Se nada caiu, a tela diz isso. Com poucos dados, também.
- Contas no servidor (`packages/shared/src/sales-funnel.ts`, puro e testado); pedidos por função SQL `sales_funnel_orders`, porque o cargo Marketing vê relatórios mas não a tabela de pedidos.

## Cores de destaque
Verde = vendas e dinheiro; azul = conversas e a caminho; amarelo = esperando envio; coral = gargalo ou problema. Base continua forest/leaf/lime.

## Fora do escopo
Metas por etapa, funil por vendedora, visitas de página (não há esse dado).
