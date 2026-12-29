# Status de implementação — Nutra

Atualizado em 2026-12-17. Legenda: ✅ feito e testado · 🟡 feito, falta validar com credenciais reais · ⏳ não iniciado.

## Fase 1 · Fundação — ✅ código, testes e web publicada / 🟡 worker sem host
| Item | Estado | Evidência |
|---|---|---|
| Decisão de arquitetura (projeto Vercel separado, basePath `/nutra`) | ✅ | ARCHITECTURE.md (ADR-001) |
| Monorepo (apps/web, apps/worker, packages/*) | ✅ | `npm run build` |
| Migrations (fundação, semente RBAC gerada, monitoramento, endurecimento) | ✅ local · ✅ aplicadas no Supabase (2026-12-02; matriz de cargos conferida por hash) | aplicadas em Postgres 17 efêmero a cada `npm test` |
| Auth (Supabase, Server Actions, cookies httpOnly, revalidação `getUser`) | ✅ | 2026-12-02: cadastro, confirmação por e-mail e login reais no projeto Nutra (app local) |
| Organizações, operações, troca de organização | ✅ domínio · 🟡 UI | testes de integração |
| 10 cargos, RBAC no backend + RLS, anti-escalonamento, último proprietário | ✅ | `tests/integration/foundation.test.ts` |
| Menu por permissão (módulos futuros desabilitados com a fase) | ✅ | `tests/unit/rbac.test.ts` |
| Auditoria imutável com cadeia de hash e verificação | ✅ | testes de imutabilidade e de adulteração |
| Outbox transacional, relay concorrente, consumidores idempotentes, DLQ | ✅ | `tests/integration/outbox.test.ts` (com Redis real local) |
| Worker com heartbeat | 🟡 | roda localmente; sem host de produção |
| Telas: Início, Permissões, Auditoria, Integrações, Configurações, Monitoramento | ✅ local | usadas pelo proprietário com Supabase real; org "Renowa Nutra" criada; 9 registros de auditoria encadeados com ator; 9 eventos no outbox aguardando o worker (sem Redis) |
| E2E Playwright | ✅ parcial | fluxo "Aguardando credenciais", cabeçalhos, basePath. **Fluxos logados aguardam Supabase.** |
| Identidade visual Renowa Nutra (paleta floresta/folha/lima, logo R da Renowa, cena 3D Three.js, animações) | ✅ publicada 2026-12-03 (autorizado) | login, menu, Início, Administração e telas de estado; respeita `prefers-reduced-motion`; sem WebGL fica o degradê. Área logada conferida só por build/typecheck (sem login no navegador do agente) |
| Deploy web | ✅ 2026-12-02 (autorizado) | projeto Vercel `nutra` (gru1) atrás do rewrite `renowa-theta.vercel.app/nutra`; redirecionamentos relativos e `allowedOrigins` das Server Actions para funcionar via proxy. Ver DEPLOYMENT.md |
| Processamento de eventos em produção | ✅ 2026-12-03 (autorizado) | sem Redis: `pg_cron` + `pg_net` no Supabase chamam `/nutra/api/cron/outbox` a cada minuto (job `nutra-outbox`), o webhook do WhatsApp processa logo após receber e a Vercel tem rotina diária de reserva. O worker BullMQ continua opcional |

## Integrações
| Provedor | Estado |
|---|---|
| Supabase (Auth + Postgres) | Projeto "Nutra" criado (org ads, sa-east-1, ref jxbcnwozlquawgiprsvs) com as 4 migrations aplicadas e advisors revisados; app local conectado pelo usuário de banco `nutra_app` (pooler de transação, São Paulo) |
| Redis (BullMQ) | Aguardando credenciais (o Upstash do site é REST/KV; BullMQ precisa de TCP `rediss://`) |
| WhatsApp Cloud API | Código pronto (receber, responder, automações) · conexão sem chaves pelo botão "Conectar WhatsApp" (cadastro incorporado da Meta, token por empresa no Vault) · migration `20261217000100` aplicada (08/12/2026) · app da Meta configurado (08/12/2026: configuração do cadastro, domínio do SDK, webhook com `messages`/`account_update`) · falta o primeiro "Conectar WhatsApp" com o número novo · nunca executado contra a API real |
| Paylog | Webhook v2 pronto (`/nutra/api/webhooks/paylog/{organização}`) · **Aguardando `PAYLOG_WEBHOOK_SECRET`** e o cadastro do webhook no painel da Paylog · nunca recebeu evento real |
| Meta Ads / Google Ads | Código pronto (ativar o app pela tela → clicar → entrar → marcar contas → importação diária) · **Meta: app RENOWA IMOB ativado em 06/12/2026 e testado de verdade** (login do administrador + 2 contas importadas) · Google: aguardando o app · contas de clientes sem função no app só depois da verificação do portfólio e do acesso avançado a `ads_read` |
| Emissor de NF | Focus NFe escolhida (08/12/2026): emissão pelo pedido pronta no código · falta contratar, cadastrar a empresa com o certificado A1 e colar o token |
| IA | Código pronto (Anthropic, `claude-opus-5-5`) · **Aguardando `ANTHROPIC_API_KEY`** e o "Testar conexão" em Administração › IA · nunca executado contra a API real |

## Fases 2, 8 e 9 · Comercial, Equipe e Painéis — ✅ código, testes e banco de produção (2026-12-03, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Migrations `20261203000100_phase2_commercial`, `…0200_phase8_team`, `…0300_phase9_dashboards` | ✅ local · ✅ aplicadas no Supabase em 2026-12-03 (autorizado): funil padrão criado para a org existente, 31 transições, nenhuma tabela sem RLS, só `is_member/has_permission/my_rank/shares_org` chamáveis em `private` | aplicadas no Postgres efêmero a cada `npm test` |
| Clientes (cadastro, busca, etiquetas; CPF/nascimento/endereços em tabelas separadas só com `customers.pii`; auditoria mascara CPF) | ✅ | `commercial-team.test.ts` |
| Produtos e kits (preço/custo em centavos, kit com composição) | ✅ | idem |
| Pedidos Pay After: 3 eixos de status (comercial, logística, financeiro), transições numa tabela do banco espelhada no código, histórico, recebimento parcial/total; totais calculados só no banco a partir do cadastro | ✅ | idem (teste compara transições código × banco) |
| CRM: funis, etapas (aberta/ganho/perdido), negócios, quadro com arrastar e soltar; só o responsável ou `crm.manage` move | ✅ | idem |
| Tarefas, notificações (geradas por gatilhos do banco na mesma transação — não dependem do worker) | ✅ | idem |
| Metas (progresso ao vivo), premiações, planos de comissão versionados e imutáveis (taxa vigente na data do recebimento, arredondamento bancário), desempenho da equipe | ✅ | idem |
| Visão geral, Tempo real (ao vivo: a tela consulta um pulso leve do banco a cada 3 s e recarrega na hora em que pedidos, conversas, clientes, tarefas ou negócios mudam, mais uma recarga completa por minuto; abre com o fluxo do funil em grafo: 12 etapas reais, do contato ao recebido, células animadas quando há movimento na última hora e pulso quando um número muda; não existe módulo de agendamentos, "Tarefas para hoje" é o mais próximo), modo TV (cabe numa tela só, sem rolagem: números do dia, vendas por hora, meta e ranking; sem o fluxo do funil; sem nomes de clientes; sem ranking para quem só tem `realtime.tv`), Relatórios por dia/vendedor/produto com exportação CSV | ✅ | idem; painéis são calculados ao vivo por funções do banco (não há tabela de snapshots) |
| Filtro de período nos painéis (Início, Visão geral, Financeiro, Tráfego, Tracking, Relatórios, Mapa, Desempenho, Comissões, DRE): Hoje, Ontem, Esta semana (desde segunda), Este mês e Personalizado (Últimos 3 meses, Últimos 6 meses, Este ano ou datas escolhidas); vai na URL (`?p=` ou `?de=&ate=`) e mantém os outros filtros; gráficos longos agrupam por semana (até 186 dias) ou mês; números "de hoje" e fotos do momento (a receber, atrasados) não mudam com o período | ✅ | `dashboard_summary`/`finance_summary` com (de, até), no máximo 401 dias (migration `20261218001100`); `period.test.ts` e `period-dashboards.test.ts`; seletor conferido na tela em Relatórios em 09/12/2026. Visão geral, Financeiro e Início só abrem com o filtro depois que a migration for aplicada em produção |
| Endurecimento: funções do schema `private` deixam de ser chamáveis por usuários (exceto as usadas pelas políticas) | ✅ | teste "funções internas não podem ser chamadas" |
| Telas de todos os itens acima, ligadas ao menu | ✅ build/typecheck · 🟡 não abertas logado no navegador | `pages-smoke.test.ts`: para cada um dos 10 cargos, cada item de menu visível executa as mesmas consultas da página sem erro. A área logada não foi aberta no navegador do agente (login é do usuário) |

## Fase 5 · Logística (parte interna) — ✅ código, testes e migration `20261203000500` aplicada em produção (03/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Rastreamento: transportadora e código no pedido, eventos lançados pela equipe, data de postagem automática, painel (em rota, parados há +5 dias, entregues 30 dias, prazo médio, taxa de entrega), filtros e busca por nº/código/cliente | ✅ | `logistics-demo.test.ts`; evento no futuro recusado; vendedor sem `logistics.manage` não altera |
| Ocorrências: tipo, responsável (notificado), prazo, uma em aberto por pedido, marca o pedido como "Ocorrência", só resolve com descrição | ✅ | idem |
| Devoluções: motivo, situação (solicitada → voltando → recebida → concluída/cancelada), destino obrigatório ao concluir; abrir marca o pedido "Devolvendo" e receber marca "Devolvido" | ✅ | idem |
| Tela do pedido com rastreio, linha do tempo de eventos e atalhos para ocorrência/devolução | ✅ build/typecheck · 🟡 não aberta logada pelo agente | `pages-smoke.test.ts` cobre as consultas para os 10 cargos |
| Leitura automática de rastreio pela Paylog (`source = 'paylog'`) e sincronização de pedidos | ⏳ aguardando credenciais | a tabela `tracking_events` já aceita a origem `paylog` |

## Organização de demonstração — ✅ código, testes e migration `20261203000600` aplicada em produção (03/12/2026, autorizado; nenhuma demonstração criada ainda — nasce pelo botão)
Pedido do usuário (03/12/2026): ver o sistema com números "como se a operação já estivesse rodando". Exceção controlada à regra de dados fictícios:
- **21/12/2026: o site não cria mais demonstrações** (botão "Ver demonstração" retirado do menu e da tela de primeira organização, a pedido do usuário). Uma demonstração já existente continua com a faixa e o botão "Apagar demonstração". As funções do banco ficam (testes usam a demonstração como massa de dados).
- Os dados ficam **só** numa organização `is_demo` ("Demonstração · Nutra"), criada antes pelo botão "Ver demonstração". Faixa amarela "Dados de demonstração" em todas as telas dela; aparece como "(fictícia)" na troca de organização.
- 45 dias de operação: 8 produtos e 2 kits, 90 clientes (e-mails `@demo.nutra.local`, telefones e endereços inventados, sem CPF), ~400 pedidos com itens, histórico, rastreio, ocorrências e devoluções coerentes, 28 negócios no CRM, tarefas, metas do mês, premiação e comissão de 5%. Todos os pedidos têm o próprio usuário como vendedor (não se criam contas fictícias).
- "Apagar demonstração" (só o proprietário) remove tudo da organização; organizações reais são recusadas pelo banco; `is_demo` não pode ser alterado. A auditoria do povoamento e da remoção permanece (é imutável). Eventos do outbox gerados pelo povoamento são descartados para o worker não processar dados fictícios.
- Testes: criação única e idempotente, consistência (totais = itens, nenhum evento no futuro), nada na organização real, remoção sem sobras em nenhuma tabela com `organization_id`.

## Fase 7 · Financeiro (parte interna) — ✅ código, testes e migration `20261203000700` aplicada em produção (03/12/2026)
| Item | Estado | Evidência |
|---|---|---|
| Recebimento com forma (Pix, boleto, cartão, dinheiro, transferência, outro) e data; data futura recusada; cada pagamento vira um registro (`order_payments`) | ✅ | `finance.test.ts`; recebimentos anteriores migrados do histórico (forma "outro") |
| Contas a receber: saldo por pedido, entregues há +7 dias, pagos em parte, busca; receber direto da lista | ✅ | idem |
| Conciliação manual (conferido no extrato), com referência, quem e quando; desfazer; só `finance.reconcile` | ✅ | vendedor e analista recusados |
| Pedidos frustrados: lista com quando frustrou e vendedor; receber depois tira da lista | ✅ | idem |
| Contas a pagar: lançar com categoria, vencimento e competência; pagar (valor, forma, data); cancelar; vencidas | ✅ | só `finance.manage` lança; analista só lê |
| Visão geral: a receber, recebido/pago no mês, vencidas, frustração, sem conciliar, entradas × saídas em 30 dias, formas de pagamento | ✅ | `public.finance_summary` |
| DRE gerencial por competência: vendas + frete − descontos − frustrados − devolvidos − reembolsos = receita líquida; − CMV (custo congelado no item, `order_items.unit_cost_cents`) = lucro bruto; − comissões (mesma regra do relatório) − despesas por categoria = resultado; visão de caixa | ✅ | teste confere cada soma; itens antigos receberam o custo cadastrado na instalação |
| Demonstração: recebimentos com formas variadas (90% conciliados após 3 dias), contas de 2 meses (aluguel, folha, mercadoria, anúncios, fretes, DAS 6%), duas em atraso | ✅ | teste: recebido do pedido = soma dos pagamentos; demonstrações existentes ganham os dados ao aplicar a migration |
| Telas `/financeiro/*` | ✅ build/typecheck · 🟡 não abertas logadas pelo agente | `pages-smoke.test.ts` cobre as consultas para os 10 cargos |
| Notas fiscais | ✅ registro manual · ✅ emissão pela Focus NFe (código e testes) | 🟡 nunca emitida contra a Focus real (sem token) |
| Confirmação automática de pagamento/frustração pela Paylog e leitura de extrato bancário | ⏳ aguardando credenciais | conciliação é manual |

## Fase 3 · Atendimentos (parte interna) — ✅ código, testes e migration `20261203000800` aplicada em produção (03/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Conversas e mensagens (`conversations`, `conversation_messages`), uma conversa por contato, reaberta quando o cliente volta a escrever | ✅ | `conversations.test.ts` |
| Entrada só pelo serviço (`public.conversation_ingest`), idempotente pelo id da mensagem do WhatsApp; vincula o cliente pelo telefone | ✅ | reentrega não duplica; usuário logado não consegue inserir mensagens |
| Visibilidade: quem não "vê toda a equipe" enxerga só a fila e os próprios atendimentos (RLS) | ✅ | vendedor não vê o atendimento do colega; financeiro sem acesso |
| Fila, assumir, transferir (com motivo, notificação e registro no histórico), devolver para a fila; status aberto/aguardando/encerrado | ✅ | vendedor não transfere; só o responsável ou a supervisão muda o status |
| Distribuição automática: manual, rodízio, menor carga; limite de abertos por atendente; manter o atendente anterior na reabertura. Escolha com trava no banco | ✅ | 6 mensagens simultâneas → 3 para cada atendente; atendente lotado é pulado |
| Notas internas; cadastrar o contato como cliente ou vincular a um cliente existente | ✅ | idem |
| Pedido criado dentro do atendimento (`orders.conversation_id`), com o mesmo cliente; entrega avisa o vendedor com o link `/atendimentos/{conversa}?order={pedido}` | ✅ | cliente diferente é recusado; notificação conferida |
| Webhook `/nutra/api/webhooks/whatsapp`: verificação (hub.challenge) e assinatura `X-Hub-Signature-256` (HMAC-SHA256 do corpo bruto com o App Secret), mensagens e status das enviadas | ✅ código e teste unitário · ⏳ sem credenciais | sem `WHATSAPP_APP_SECRET`/`WHATSAPP_VERIFY_TOKEN` responde 503 "Aguardando credenciais"; o número é ligado à organização por `integration_connections.config.phone_number_id` |
| **Responder pelo Nutra** (envio pela Cloud API, modelos fora da janela de 24 h, download de mídia) | ⏳ aguardando credenciais | a tela mostra o aviso e o botão "Abrir no WhatsApp" (wa.me) para responder pelo aplicativo; nenhum botão de envio simulado |
| Demonstração: ~34 conversas (fila, em andamento, aguardando cliente, encerradas) com clientes fictícios, notas e pedidos ligados | ✅ | teste da demonstração |
| Telas `/atendimentos`, `/atendimentos/{id}`, `/atendimentos/configuracoes` | ✅ build/typecheck · 🟡 não abertas logadas pelo agente | `pages-smoke.test.ts` cobre as consultas para os 10 cargos |

## Fase 6 · Marketing (parte interna) — ✅ código, testes e migration `20261203000900` aplicada em produção (03/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Campanhas com código de rastreio único (`#CÓDIGO`), plataforma, IDs de anúncios Click-to-WhatsApp, UTMs, pausar/arquivar | ✅ | `marketing.test.ts`: vendedor vê, não cria; ID de anúncio inválido recusado |
| Atribuição automática da conversa (primeiro toque): `referral.source_id` do anúncio → campanha; senão `#CÓDIGO` no texto. Somente o serviço atribui; reentrega do webhook não reatribui; campanha arquivada não atribui | ✅ | idem + `whatsapp.test.ts` (parser do referral) |
| "Anúncios sem campanha" no Tracking; ao ligar o anúncio, as conversas já recebidas passam a contar | ✅ | idem |
| Pedido criado no atendimento herda a origem; equipe informa/corrige a origem no atendimento (responsável ou supervisão, com registro na conversa) e no pedido (`orders.manage`) | ✅ | origem manual do pedido não é sobrescrita |
| Investimento diário por campanha (lançamento manual; mesmo dia substitui; sem datas futuras) | ✅ | idem |
| Relatório `/trafego` por campanha, plataforma ou dia: investimento, cliques, conversas, pedidos, CPA, vendido, recebido, frustrado, **ROAS sobre o recebido** (e sobre o vendido) — calculado no banco | ✅ | CPA e ROAS conferidos com valores exatos |
| Tracking com o rastreio automático pela Meta em destaque: mostra o que já funciona (Meta Ads conectado, WhatsApp oficial conectado, compra devolvida para a Meta) e o que falta, com link para resolver. O código no anúncio virou "Plano B", recolhido, só para enquanto o WhatsApp oficial não está conectado | ✅ | Conferido no preview com a conta real: Meta Ads ✓, WhatsApp oficial pendente (verificação da empresa), nenhuma compra enviada ainda |
| Assistente da equipe passa a se chamar **Nina** (antes Cláudia): botão, painel, saudação, avisos, instruções da IA e anotações "via Nina" nos pedidos. Nomes internos de arquivos e variáveis (`claudia*`, `NUTRA_CLAUDIA_MODEL`) continuam iguais; anotações antigas "via Cláudia" ficam como estão | ✅ | `claudia.test.ts` |
| Mapa de vendas abre com os pedidos recentes (de ontem até hoje; o filtro de período mostra os antigos) e passa a incluir pedido confirmado ainda aguardando envio ("a enviar / a caminho"), localizado na rua como os demais | ✅ | `sales-map.test.ts` (Postgres real). Pedidos antigos da AfterPay seguem sem endereço: a listagem da API não traz endereço, só o aviso (webhook) |
| Mapa: endereço achado na rua era descartado (o leitor procurava o campo `class`; no `jsonv2` é `category`), então só entravam endereços com número exato | ✅ corrigido · publicação e migration `20261221000300_map_street_retry` (refaz as buscas que falharam) autorizadas em 18/12/2026 | `geo.test.ts`, `sales-map.test.ts` |
| Pedido pago na AfterPay vira recebimento no Financeiro (forma "outra", data em que a AfterPay deu como pago, já conferido "Confirmado pela AfterPay"); os pedidos já pagos ganharam o recebimento uma vez. Recebimento lançado pela equipe num pedido da AfterPay não duplica (gatilho adiado para o fim da transação) | ✅ | `afterpay.test.ts` (Postgres real: pago → 1 recebimento conferido; aviso repetido não duplica; lançamento manual não duplica). A forma de pagamento real (Pix, boleto, cartão) ainda não vem: a AfterPay manda `payment_method` só na listagem e ela não é guardada |
| Financeiro reorganizado para o dia a dia: abas em dois grupos (Visão geral · Receber de clientes · Despesas · Frustrados | Recebimentos · Conciliação · DRE · Notas fiscais), atalhos na Visão geral. **Receber de clientes**: busca por nº, nome, telefone ou código da AfterPay; cada pedido tem "Confirmar pagamento" (valor, forma, data, observação; ex.: Pix não identificado) e "Marcar como frustrado" (motivo, com confirmação). **Despesas**: lançar já paga (forma e data) ou em aberto, numa transação só; totais em aberto/vencidas/pago no mês. Frustrado que paga depois sai da lista ao confirmar | ✅ | `finance.test.ts` (despesa paga e em aberto; vendedor não lança; busca por telefone; frustrado sai de A receber; ao confirmar o pagamento sai de Frustrados); telas conferidas no navegador sem gravar nada em produção |
| "A receber" (Visão geral, Financeiro e Receber de clientes) deixa de fora o pedido não pago que está voltando ou voltou ao remetente; ele aparece à parte ("fora: R$ X voltando ao remetente") e no filtro "Voltando ao remetente", onde dá para marcar como frustrado ou confirmar o pagamento. Em 09/12/2026 eram 32 pedidos e R$ 17.016 na organização real | ✅ | `finance.test.ts` (postado conta em a receber; voltando sai do total, entra em "voltando" e na lista própria; Visão geral e Financeiro dão o mesmo valor). Migration `20261218001500` corrige as funções pelo texto, com âncora conferida |
| Metas da equipe do **dia, da semana e do mês** em Equipe › Metas (indicador e alvo de cada uma; vazio = sem meta; renovam sozinhas): a do dia fica em destaque no modo TV, semana e mês logo abaixo, com o ritmo medido na janela certa (dia comercial, segunda a domingo, mês). A meta do dia de 10 pedidos já cadastrada é reconhecida. Modo TV corrigido para telas de 1024 a 1279 px (antes o card da meta ficava por cima do gráfico) e números maiores não cortam mais | ✅ | `daily-goal.test.ts` (cria as três, salvar de novo atualiza sem repetir, vazio tira a meta, texto sem número é recusado em vez de apagar a meta, vendedor recusado); TV conferida em 1024×768, 1366×768 e 1920×1080. Migration `20261218001600` (repetição semanal/mensal) |
| Rastreio por criativo em `/tracking`: o nome da campanha e uma linha "Conjunto / Criativo" por criativo geram um código curto para cada um; o Nutra mostra para copiar o nome do anúncio (`Nome [CÓDIGO]`) e a mensagem pronta do WhatsApp (`... #CÓDIGO`). A importação da Meta liga sozinha o anúncio que tem o código no nome (gasto, cliques e a campanha da Meta passam a contar na campanha dos códigos, sem duplicar). No pedido (novo ou já criado), colar a mensagem do cliente ou o código acha criativo, conjunto e campanha; vendedor só no próprio pedido. Resultado por criativo e por conjunto no período: investido, conversas, pedidos, faturado, ROAS e custo por pedido. Com o WhatsApp oficial, o clique do anúncio e o código na primeira mensagem ligam a conversa ao criativo sozinhos | ✅ | `ad-codes.test.ts` (Postgres real: códigos únicos, ligação na importação sem campanha duplicada, mensagem do pedido, clique e código pelo WhatsApp, período, permissões, palavras comuns não viram código). Ainda sem anúncio real com código importado |
| Dashboard de tráfego animada em `/trafego` (estilo UTMify): ROAS em medidor, faturado × investido com comparação ao período anterior, 12 indicadores com tendência, gráfico diário, funil impressão → entrega, campanhas, plataformas, dias da semana e horários (`traffic_hours`, no fuso do negócio); atualiza a cada minuto | ✅ | `marketing.test.ts` confere totais, período anterior, horários e bloqueio de quem não é da organização; aberta logada pelo agente em 06/12/2026 com dados reais |
| Rastreio por criativo (06/12/2026): importação da Meta por anúncio (`level=ad`: anúncio, conjunto, campanha); anúncio importado liga a conversa Click-to-WhatsApp à campanha sem cadastrar o ID na mão (inclusive conversas que chegaram antes da importação) | ✅ | `ads.test.ts` (conversa pendente atribuída na importação; investimento por criativo) + `tests/unit/ads.test.ts` · 🟡 próxima importação real ainda não rodou com `level=ad` |
| Importação da Meta que volta vazia (10/12/2026): pede de novo por campanha; se ainda vier vazia, mostra na conta em Tráfego › Conexões o motivo (último mês com gasto na conta ou "nenhum gasto para este login"). Situação real em 10/12/2026: só a conta "CA 03 - 300/d" ativa, importada sem erro e **sem nenhum gasto** devolvido; os 307 pedidos dos últimos 30 dias vêm da Afterpay sem campanha/código e não há conversas do WhatsApp oficial, então nenhuma venda está ligada a anúncio | ✅ código e testes · importado de novo contra a Meta em 10/12/2026: CA 03 trouxe a campanha "TESTE 02 URO" (R$ 38,63 hoje) e o criativo `CR 01 URO [JDZ7J]` ligou sozinho ao código JDZ7J (o vazio da madrugada era anúncio recém-criado, sem gasto ainda) | `tests/unit/ads.test.ts` (volta por campanha; motivo com o último gasto; nenhum gasto) |
| Gasto atualizado durante o dia: abrir Tráfego ou Tracking importa as contas ativas paradas há mais de 30 min (e de novo a cada 30 min com a aba aberta), só para quem gerencia marketing; antes só entrava às 06h (rotina diária da Vercel) ou no botão "Atualizar agora". Pedidos da Afterpay não trazem o código: a venda só liga ao criativo colando a mensagem/código no pedido ou pelo WhatsApp oficial | ✅ código · publicado (10/12/2026); a tela chama a verificação ao abrir (conferido), importação sozinha ainda não observada | `refreshStaleAdsAction`, `components/traffic/ads-auto-sync.tsx` |
| Conversas por criativo sem o WhatsApp oficial (10/12/2026): a importação da Meta traz as conversas por mensagem iniciadas (`messaging_conversation_started_7d`) por anúncio e dia; Tracking (criativos), Tráfego (criativos, campanhas, dias, totais) mostram o maior número entre as da Meta e as que chegaram ao WhatsApp do Nutra. Migration `20261219000300_ad_meta_conversations` | ✅ código e testes · migration aplicada em produção (10/12/2026, autorizado) · conferido no site: criativo `CR 01 URO [JDZ7J]` com 72 conversas e R$ 55,02 hoje no Tracking e no Tráfego · 🟡 não comparado com o Gerenciador de Anúncios; o cartão "Conversas novas" do Tracking segue contando só as do WhatsApp do Nutra (0 sem o WhatsApp oficial) | `ad-codes.test.ts` (Meta 7 × WhatsApp 1 = 7, campanha 7), `tests/unit/ads.test.ts` |
| Anúncios sincronizados a cada minuto, sem ninguém abrir a tela (10/12/2026): pg_cron → `/api/cron/ads-tick` (sem segredo: o banco reserva cada conta no máximo 1x por minuto, chamada a mais não consulta a Meta); hoje e ontem a cada minuto, 30 dias a cada hora; limite de consultas da Meta não vira erro na tela; atribuição unificada (a mesma do Gerenciador); Tracking também recarrega a cada 60 s como o Tráfego. Migration `20261219000400_ads_every_minute` | ✅ código e testes · migration aplicada e publicada (10/12/2026, autorizado) · observado em produção: chamada a cada minuto com resposta 200 `{"accounts":1,"ok":1}`, completa às 13:08 UTC e rápidas a cada minuto (CA 03: R$ 71,23, 80 conversas, 229 cliques hoje) · 🟡 comparação com o Gerenciador não feita pelo agente | `ads-tick.test.ts`, `tests/unit/ads.test.ts` |
| Tela inicial só com o período escolhido (10/12/2026, padrão "Hoje"): faturamento, investido + CPA, ROAS e recebido; faixa de anúncios estilo UTMify (conversas iniciadas, custo por conversa, cliques no link, CPC, CTR, CPM, impressões) e atendimentos do período (conversas com mensagem do cliente, novas e encerradas); gráfico por hora (1 dia) ou investido × faturado por dia; tabela de campanhas da Meta com status (Ativas / Todas com gasto), ordenável, com total. Importação traz `inline_link_clicks` e `effective_status`. Seção "Agora" separada para entregas, fila e metas. Recarrega a cada 60 s. Migration `20261219000500_ads_link_clicks_status` | ✅ código e testes · migration aplicada e publicada (10/12/2026, autorizado) · conferido em produção: CA 03 hoje R$ 83,99, 155 cliques no link, CTR 4,65%, CPC R$ 0,54, 94 conversas; 2 campanhas ativas e 2 pausadas com o status da Meta · todas as telas com período agora abrem em "Hoje" (`periodFrom`; a tela Equipe, sem filtro, continua no mês) | `ads-tick.test.ts`, `tests/unit/ads.test.ts` |
| Lucro dos anúncios: vendido atribuído − custo congelado dos itens − investido, no destaque da dashboard e por campanha/criativo (alternância Campanhas · Criativos) | ✅ | `marketing.test.ts` confere o lucro com o custo do banco |
| Compra devolvida para a Meta (API de Conversões para mensagens, `Purchase` com `ctwa_clid` e valor do pedido), uma por pedido, com fila, motivo e reenvio; cartão em Tracking | ✅ código e testes (`meta-capi.test.ts`, `marketing.test.ts`) · ⏳ **aguardando WhatsApp Cloud API conectado e a permissão `whatsapp_business_manage_events`** · nunca executado contra a API real | sem credenciais fica "Aguardando" com o motivo |
| `/tracking`: origem das conversas e pedidos por forma de atribuição, gerador de link wa.me com o código e de link com UTM | ✅ | links testados (inclusive recusa de `javascript:`) |
| Demonstração: 6 campanhas, 45 dias de investimento, pedidos e conversas atribuídos, um anúncio sem campanha | ✅ | teste da demonstração |
| **Meta Ads / Google Ads** — migration `20261203001000` aplicada em produção (03/12/2026, autorizado) | ✅ código e testes · ⏳ aguardando credenciais | ver linhas abaixo |
| Fluxo estilo UTMify: "Conectar com o Facebook/Google" → login → lista de contas com caixas → "Salvar e importar" (migration `20261203001100`, aplicada em produção em 03/12/2026, autorizado) | ✅ código e testes · ⏳ nunca executado contra a Meta/Google (sem o app) | `ads.test.ts` (integração) |
| Token no Supabase Vault; state de uso único no banco (sem chaves extras no servidor) | ✅ | usuário não lê `private.ad_logins` nem `vault.secrets`; vendedor não lê o token; state recusado para outro usuário/plataforma/reuso |
| Contas que o login enxerga (Google: diretas e sob MCC) = teste real; "conectada" só aí | ✅ código e testes com respostas simuladas | `ads.test.ts` (unit) |
| Importação (90 dias / depois 30; só BRL); campanha da plataforma entra na campanha do Nutra de mesmo nome ou numa nova; ajuste manual respeitado; importado substitui o manual no relatório | ✅ | valores exatos, sem duplicar campanha, "fora do relatório" respeitado, desmarcar remove, desconectar mantém histórico e apaga o segredo |
| Rotina diária `/nutra/api/cron/ads-sync` (Vercel Cron 09:00 UTC); `CRON_SECRET` opcional (sem ele, só contas paradas há 6 h+) | ✅ código | `apps/web/vercel.json` |
| Organização de demonstração não se conecta a contas reais | ✅ | teste |
| Telas `/trafego`, `/trafego/campanhas`, `/trafego/investimento`, `/trafego/conexoes`, `/tracking` e a origem em `/atendimentos/{id}` e `/pedidos/{id}` | ✅ build/typecheck · 🟡 não abertas logadas pelo agente | `pages-smoke.test.ts` cobre as consultas para os 10 cargos |

## Guias de configuração, WhatsApp, Automações (Fase 4), Notas fiscais e IA (Fase 10) — ✅ código, testes e migrations `20261204000100`/`20261204000200` aplicadas em produção (03/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Nenhuma tela mostra "Em preparação": cada integração tem passo a passo numerado, links oficiais, URLs para copiar e a lista de variáveis com "Configurada/Falta" (sem mostrar valores) | ✅ | `lib/setup.ts`, `components/ui/setup-guide.tsx`; conferido no navegador (Integrações, IA, Automações, Notas) |
| WhatsApp: listar números da conta (token do usuário do sistema) e "Usar este número"; inscrição do app na WABA; responder pelo atendimento com a janela de 24 h vinda do banco; erros da Cloud API em português | ✅ código e testes com `fetch` simulado · 🟡 nunca executado contra a Cloud API real | `whatsapp-automations.test.ts` |
| Automações: gatilhos conversa nova / pedido confirmado / logística / financeiro; ações mensagem WhatsApp (texto na janela ou modelo aprovado), tarefa, aviso; uma execução por evento; automação nova não age sobre evento antigo; histórico | ✅ | idem (envio simulado, idempotência, tarefa) |
| Notas fiscais: registrar (número, série, chave de 44 dígitos, PDF), impedir duplicada, cancelar com motivo; pedidos confirmados sem nota | ✅ | idem |
| Paylog webhook v2 (assinatura HMAC, evento de teste, rastreio e situação automáticos, idempotência) | ✅ código e testes · 🟡 nenhum evento real recebido | idem |
| IA: testar conexão, resumir atendimento e sugerir resposta como nota interna; só com a permissão "Usar IA" | ✅ código · 🟡 nunca chamado contra a API real | teste de permissão |
| Menu: todos os itens disponíveis | ✅ | `rbac.test.ts` |
| App da Meta / Google da plataforma, estilo UTMify (migration `20261205000100`, substitui `20261204000300`): o administrador da plataforma ativa o app uma vez (ID + chave, testados na plataforma, chave no Vault) e todas as empresas só clicam em Conectar e fazem login; clientes veem "Em liberação" enquanto não há app; guia de aprovação (Meta: verificação da empresa + acesso avançado `ads_read`; Google: nível de acesso do projeto no Cloud) | ✅ código e testes (só admin grava, mesmo app para todas, Vault) · 🟡 nunca testado contra a Meta/Google reais; aprovação das plataformas depende da Renowa | `ads.test.ts` (unit e integração) |
| Central de Integrações e visual novo (05/12/2026): Integrações no topo do menu e atalho na barra do celular; cartões com a situação real de cada conexão (Meta, Google, WhatsApp, Paylog, IA, notas, rotinas) e página própria com o passo a passo; Início com atalhos e resumo das integrações (sai o roteiro de fases); visual limpo (sem desfoque/brilho/fundo animado), menu do celular em painel lateral | ✅ conferido no navegador (computador e celular) · 🟡 telas com filtros longos no celular continuam empilhadas | `pages-smoke.test.ts` |
| Guia da Meta: o painel `developers.facebook.com/apps` mostra "Página não encontrada" para quem não está logado/registrado como desenvolvedor; o guia agora começa pelo registro (`/async/registration`) e cria o app em `/apps/creation/` (documentação oficial conferida em 03/12/2026) | ✅ | conferido no navegador |

## Funis de automação no WhatsApp — ✅ código, testes e migration `20261207000100` aplicada em produção (07/12/2026, autorizado) · ⏳ envio real depende do WhatsApp Cloud API conectado
| Item | Estado | Evidência |
|---|---|---|
| Automações › **Funis do WhatsApp** (nova aba; as regras antigas ficam em "Regras automáticas"): lista de funis com ligar/desligar e números de 30 dias (entraram, no funil agora, para a atendente), modelo pronto ("Boas-vindas e escolha do tratamento") e contatos recentes | ✅ código | `automacoes/page.tsx` |
| Editor com abas **Lista** (passos em sequência; perguntas abrem um caminho por botão; "ir para" um passo existente) e **Quadro** (cartões arrastáveis ligados por setas, painel de edição, "Organizar") sobre o mesmo desenho | ✅ conferido no navegador em 07/12/2026 com o banco de produção (modelo pronto, Lista, Quadro, arrastar, painel lateral; funil de conferência apagado em seguida) | `components/funnels/*` |
| **Quadro em canvas** (aba padrão do editor): mover a área (arrastar o fundo ou rolar), zoom (Ctrl/⌘ + rolar, botões, 20–160%), encaixar o funil na tela, 100%, minimapa clicável, tela cheia, organizar da esquerda para a direita, desfazer/refazer (botões e Ctrl/⌘ + Z) | ✅ conferido no navegador em 09/12/2026 com o banco de produção, só na memória da página (nada salvo; funil vazio da conta real continuou vazio) | `components/funnels/board-view.tsx`, `editor.tsx` |
| **Ligações puxando a seta:** cada caixa tem ponto de entrada e pontos de saída (um por botão da pergunta, por caminho de palavra, "respondeu"/"qualquer outra resposta", "outra resposta" e "sem resposta"); arrastar até a caixa liga, soltar no vazio (ou clicar num ponto livre) cria o próximo passo já ligado; clicar na seta seleciona e ✕/Delete desliga; o "Início" também é um ponto | ✅ conferido no navegador (ligar arrastando, criar no vazio, apagar com ✕, desfazer) | idem, `model.ts` (`ports`) |
| **Passo "Aguardar resposta"**: o funil para até o cliente mandar qualquer mensagem e segue pela ligação; caminhos opcionais por palavra (palavra inteira, sem acento/maiúscula, o primeiro que bate), "qualquer outra resposta" e prazo "sem resposta em…" com caminho próprio | ✅ código, testes de integração (Postgres real) | `automation-engine/src/funnel.ts` (`matchRoute`), `validation/src/funnel.ts` |
| A execução segue as ligações, não a ordem das caixas (já era assim: o desenho guarda `next`/botões em jsonb). Os 5 funis em produção já estavam todos ligados (conferido em 09/12/2026, só leitura), então **não houve migração de dados nem de banco**; o esquema novo é compatível com os funis salvos | ✅ teste com caixas fora de ordem | `funnels.test.ts` |
| **Indicador antes do áudio** (liga/desliga e 1–25 s): a Cloud API **não tem "gravando áudio…"**, só "digitando…" (documentação relida em 09/12/2026, INTEGRATIONS.md); a tela avisa isso no passo de áudio. O arquivo sobe antes do indicador e o indicador usa a mensagem mais recente do cliente | ✅ código e teste (ordem: subir arquivo → digitando com o id da resposta → áudio) · ⏳ envio real depende do WhatsApp Cloud API conectado | idem |
| Limitação conhecida: se o cliente escreve enquanto o robô ainda está enviando os passos anteriores (ex.: durante o "digitando…"), essa mensagem não conta como resposta do "Aguardar resposta" seguinte (o funil espera a próxima). Mesma regra das perguntas com botões | 🟡 | `funnel_on_inbound` só grava resposta em `waiting_reply` |
| Gatilhos escolhidos em abas: primeira mensagem, veio de anúncio (campanhas do Nutra e/ou criativos importados da Meta), palavra-chave, manual pela atendente (na tela da conversa) | ✅ código e testes | `funnels.test.ts` |
| Passos: mensagem com "digitando…" (até 20 s), áudio/foto/vídeo/PDF (até 4 MB; `.ogg` OPUS vai como áudio de voz), esperar, pergunta com até 3 botões ou lista de até 10, caminho para "outra resposta" e "sem resposta em X", passar para a atendente (atribui, avisa e marca na conversa), encerrar | ✅ código e testes com `fetch` simulado · 🟡 nunca executado contra a Cloud API real | `funnels.test.ts`, `whatsapp.test.ts` |
| Resposta entendida pelo botão tocado, pelo texto igual ao botão, pelo número da opção ou pela palavra na frase; se não entender, pergunta de novo uma vez e depois passa para a atendente | ✅ | idem |
| A atendente que responde pela conversa (ou clica em "Parar funil e assumir") para o funil; desligar o funil para quem estava nele; um funil ativo por conversa | ✅ | idem |
| Execução: logo após o webhook e a cada minuto (rotina existente); esperas longas voltam no horário (precisão de ~1 min); erro temporário do WhatsApp tenta de novo em 1 min; sem token/número registra "falhou" com o motivo (nada de envio fingido); passado 24 h sem o cliente escrever, o funil para (o WhatsApp não aceita mensagem livre) | ✅ código e testes | idem |
| Não existe pré-visualização (simulação da conversa) no editor | ⏳ não feito | — |

## Jornada do cliente ao vivo (anúncio → funil → atendente → venda → Meta) — ✅ código, testes e migrations `20261208000100`/`20261208000200` aplicadas em produção (08/12/2026, autorizado) · ⏳ dados reais dependem do WhatsApp Cloud API conectado

| Item | Estado | Onde |
|---|---|---|
| Tempo real → "Jornada ao vivo": no funil agora, esperando a atendente (com o mais antigo), contatos e vendas de anúncio hoje, criativos do dia (contatos, vendas, R$) e feed das últimas 24 h (contato com criativo, entrou no funil, respondeu, passou para a atendente, atendente respondeu, venda com criativo, compra enviada à Meta) | ✅ teste de ponta a ponta · conferido no navegador com o banco de produção (estados vazios na conta real; organização de demonstração sem eventos nas últimas 24 h) | `public.journey_live`, `components/journey/live.tsx` |
| Linha do tempo do cliente no atendimento e no pedido, com origem legível (nome do anúncio, conjunto, campanha) e aviso quando falta o identificador do clique | ✅ teste · conferido no navegador (atendimento e pedido da demonstração); mostra só os pedidos daquele atendimento | `public.customer_journey`, `components/journey/timeline.tsx` |
| Funil: quantos chegaram em cada passo (% de quem entrou) e quantos escolheram cada botão, últimos 30 dias, na Lista e no Quadro | ✅ teste · 🟡 sem funil com contatos para conferir no navegador | `public.funnel_step_stats` |
| Privacidade: quem vê o Tempo real sem acesso a atendimentos (ex.: analista) não vê nome de cliente | ✅ | `journey_live` |
| Atribuição | primeiro toque: a conversa guarda o primeiro anúncio; pedido criado na conversa herda a origem | — |

### Demonstração com anúncios, funis e jornada — ✅ migrations `20261208000300`/`20261208000400` aplicadas em produção (07/12/2026, autorizado; só na organização de demonstração)
| Item | Estado | Evidência |
|---|---|---|
| Conta Meta fictícia (sem login; a sincronização ignora demonstrações), 3 campanhas ligadas, 6 criativos com 45 dias de investimento; investimento importado substitui o lançado à mão | ✅ | teste da demonstração (`ad_spend` meta_api, nada a sincronizar) |
| 3 funis ligados com execuções dos últimos 30 dias (números por passo e por botão no editor) | ✅ | teste (`funnel_step_stats`) |
| 17 contatos de hoje: no funil, esperando a atendente, em conversa e 6 vendas com compra enviada à Meta | ✅ | teste + conferido no Tempo real (3 no funil, 3 esperando, 16/17 com criativo) |
| Pedidos antigos das campanhas Meta ligados à conversa do anúncio (primeiro toque) para lucro e ROAS por criativo | ✅ | conferido em Tráfego → Criativos (30 dias) |
| Horários relativos à criação: o "ao vivo" vale 24 h; para renovar, apagar e criar a demonstração de novo | ⚠️ limitação conhecida | — |

## Estoque inteligente — ✅ código, testes e migration `20261209000100_inventory` aplicada em produção (07/12/2026, autorizado; organização real só passa a controlar após a primeira contagem)
| Item | Estado | Evidência |
|---|---|---|
| Saldo por produto + livro de movimentos imutável (contagem, compra, perda, ajuste, venda, cancelamento, devolução); escrita só por funções do banco | ✅ | `inventory.test.ts` (ninguém altera as tabelas direto) |
| Venda confirmada baixa o estoque na mesma transação; kit baixa cada produto da composição; rascunho não baixa (aparece como "em rascunho") | ✅ | `inventory.test.ts` |
| Cancelamento devolve o que saiu; devolução encerrada com "voltou ao estoque" repõe uma vez só | ✅ | `inventory.test.ts` |
| Produto só é controlado depois da primeira contagem (organização real não vê saldo negativo sem sentido) | ✅ | `inventory.test.ts` |
| Compra com custo atualiza o custo médio do produto | ✅ | `inventory.test.ts` |
| Inteligência: ritmo de venda (30 dias com peso na última semana), tendência, cobertura em dias, data prevista para acabar, ponto de reposição (prazo do fornecedor + 7 dias, ou mínimo informado), sugestão de compra (prazo + 30 dias, descontando rascunhos), situações acabou/crítico/repor/em dia/parado/excesso | ✅ | `tests/unit/inventory.test.ts` |
| Aviso nas Notificações para quem edita produtos quando o saldo zera ou cruza o ponto de reposição | ✅ | `inventory.test.ts` |
| Relatórios → "Estoque e giro" (vendas abertas por produto, receita com kit rateado, compras, perdas, ajustes, saldo, giro) + CSV | ✅ | teste do relatório + smoke das telas |
| Saldo visível no novo pedido (produtos e quantos kits dá para montar) e na lista de produtos | ✅ | — |
| Demonstração com estoque contado há 60 dias, compras, perda e vendas reais baixando; situações variadas | ✅ | teste da demonstração (saldo = soma dos movimentos) |
| A baixa é feita por gatilho no banco (mesma transação da venda), não pelo outbox: o saldo não pode atrasar nem duplicar | decisão | — |
| Vender sem estoque não é bloqueado (o saldo fica negativo e a tela mostra "acabou") | decisão · pode virar opção | — |

## Notificações no celular e WhatsApp da atendente — ✅ código, testes e migration `20261210000100_push_and_seller_whatsapp` aplicada em produção (07/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Venda fechada (pedido confirmado) avisa dono, administrador, gerente e a vendedora do pedido; quem fechou não é avisado | ✅ | `notifications-push.test.ts` |
| Dinheiro recebido (cada pagamento, parcial ou quitação) avisa os mesmos, com valor recebido e quanto falta | ✅ | `notifications-push.test.ts` |
| Toda notificação do sino também vai ao celular (Web Push, padrão W3C): botão "Ativar notificações neste aparelho" em Notificações, aviso de teste, aparelho que sai (404/410) é apagado | ✅ código · 🟡 entrega real num celular não testada pelo agente | `notifications-push.test.ts` (inscrições, destinos, chaves) · `foundation.spec.ts` (service worker, manifesto e ícones públicos) |
| iPhone/iPad: só no Nutra adicionado à Tela de Início (iOS 16.4+); a tela explica o passo | ✅ | manifesto `display: standalone` |
| Chaves VAPID geradas pelo próprio servidor na primeira vez e guardadas no esquema privado (ninguém copia chave) | ✅ | `notifications-push.test.ts` |
| A notificação chega ao celular quando a fila roda (a cada minuto); o aviso de teste é enviado na hora | decisão | — |
| WhatsApp de cada pessoa: a própria pessoa em Notificações; gestores em Equipe › Colaboradores | ✅ | `notifications-push.test.ts` |
| Automação nova "WhatsApp da atendente do pedido" + atalho pronto "Pedido entregue → atendente cobra": cliente, telefone, endereço, itens, total, quanto falta e link `wa.me` que abre a conversa | ✅ código · ⏳ envio real depende do WhatsApp conectado e de um modelo aprovado | `notifications-push.test.ts` (corpo da chamada ao WhatsApp) · `tests/unit/whatsapp.test.ts` |
| Webhook de notificação por pessoa (Pushcut ou qualquer aplicativo que receba POST JSON): até 5 endereços, guardados só no servidor e exibidos mascarados; bloqueia http, IP e rede interna; não segue redirecionamento | ✅ código e migration `20261210000200_notification_webhooks` aplicada em produção (07/12/2026, autorizado) · 🟡 envio real ao Pushcut não testado pelo agente (exige o segredo da conta do usuário) | `notifications-push.test.ts` · `tests/unit/webhook.test.ts` |
| "Testar" em cada webhook (mostra a resposta do aplicativo) e "Enviar notificação de teste" geral (mostra em quais celulares e webhooks chegou ou falhou) | ✅ | `notifications-push.test.ts` (`deliverySince`) |
| Jornada do pedido com valor: pedido enviado (com rastreio), saiu para entrega (quanto falta) e entregue ("hora de cobrar") passam a avisar gestores e a vendedora, como venda fechada e dinheiro recebido; textos numa função só (`private.order_notice`) | ✅ código e migration `20261210000300_order_journey_notifications` aplicada em produção (07/12/2026, autorizado) | `notifications-push.test.ts` |
| "Simular um pedido do começo ao fim" em Notificações: 5 avisos em sequência (venda fechada → enviado → saiu para entrega → entregue → dinheiro recebido), mesmo texto dos reais com o prefixo "Simulação", só para quem clicou, mostrando em quais celulares/webhooks chegou; não cria pedido, cliente nem lançamento | ✅ em produção | `notifications-push.test.ts` |
| Avisos de aguardando retirada, ocorrência, voltando, devolvido, cancelado e envio parado na 123log, também para proprietário, administrador e gerente (pedido da 123log não tem vendedora) | ✅ código e testes · publicação e migration `20261221000400_delivery_problem_notices` autorizadas em 18/12/2026 · 🟡 nenhum aviso de entrega real da 123log ainda | `notifications-push.test.ts`, `log123.test.ts` |
| Fora da janela de 24 h o WhatsApp só aceita modelo aprovado: a tela traz o texto sugerido (categoria Utilidade) e a ordem das variáveis | ⏳ o usuário cria o modelo no WhatsApp Manager | INTEGRATIONS.md |

## Etapas do pedido devolvidas para a Meta (enviado, entregue, cancelado, devolvido) — ✅ código, testes e migration `20261210000400_capi_order_events` aplicada em produção (07/12/2026, autorizado) · ⏳ envio real depende do WhatsApp Cloud API conectado
| Item | Estado | Evidência |
|---|---|---|
| Compra (Purchase) continua na venda fechada, com valor, sem mudança | ✅ | `marketing.test.ts` |
| Pedido enviado → OrderShipped; entregue → OrderDelivered; cancelado ou frustrado → OrderCanceled; devolvido ou estornado → OrderReturned; um de cada tipo por pedido, sem valor | ✅ código · ⏳ envio real depende do WhatsApp Cloud API conectado | `marketing.test.ts` · `tests/unit/meta-capi.test.ts` |
| Só pedidos de conversa com clique de anúncio (ctwa_clid), fora da demonstração, cuja compra entrou na fila; a etapa espera a compra sair primeiro; um evento por requisição (lote com evento de mais de 7 dias é recusado inteiro) | ✅ | `marketing.test.ts` |
| Tracking mostra quantas etapas foram enviadas por tipo, aguardando e com falha | ✅ | `npm run check` (build) |
| Se a Meta usa as etapas para otimizar ou só para relatório não está escrito na documentação | 🟡 | INTEGRATIONS.md |

## Cláudia, assistente da equipe — ✅ código, testes e migration `20261211000100_claudia` aplicada em produção (07/12/2026, autorizado) · `ANTHROPIC_API_KEY` cadastrada na Vercel e publicada (08/12/2026)
| Item | Estado | Evidência |
|---|---|---|
| Botão "Cláudia" fixo em todas as telas, para todas as pessoas da equipe; conversa por texto ou voz (ditado do navegador), guardada por pessoa e organização; "Nova conversa" | ✅ código · 🟡 não testado com a IA real | `claudia.test.ts` |
| Consulta pedidos (por cliente ou número), detalhes do pedido com as próximas situações permitidas, clientes e estoque | ✅ | `claudia.test.ts` |
| Altera só depois de "Confirmar": mudar situação (ex.: cliente sumiu → Frustrado), registrar pagamento, registrar devolução (mercadoria de volta → soma ao estoque) e movimento de estoque; cancelar ou escrever outra coisa não altera nada | ✅ | `claudia.test.ts` |
| Age como a pessoa logada: mesmas permissões e regras do banco; histórico do pedido marca "via Cláudia" | ✅ | `claudia.test.ts` |
| Pedido impossível (situação não permitida) volta para a IA corrigir antes de chegar à confirmação | ✅ | `claudia.test.ts` |
| IA barata: Claude Haiku 5.5 por padrão (fração de centavo por pedido); troca por `NUTRA_CLAUDIA_MODEL` | ✅ funcionando no site publicado com a chave nova (08/12/2026: respondeu o estoque da organização de demonstração) | INTEGRATIONS.md |
| Chave colada com espaço, quebra de linha, aspas ou "ANTHROPIC_API_KEY=" junto é limpa automaticamente; quando a Anthropic recusa, o aviso diz o motivo provável sem mostrar a chave (chave da OpenAI, de administrador, token de login…), também em Administração › IA; não adivinha pelo prefixo, porque o formato das chaves da Anthropic muda | ✅ | `api-key.test.ts` |
| Consulta todas as abas do menu (`consultar_area`: visão geral, relatório de vendas, atendimentos, automações, CRM, produtos, rastreamento, ocorrências, devoluções, tráfego, tracking, financeiro, contas a receber/pagar, recebimentos, frustrados, notas, tarefas, notificações, equipe, comissões, premiações, integrações, auditoria, monitoramento) com as mesmas funções e permissões das telas; conhece o mapa do menu para dizer onde fica cada coisa | ✅ · 🟡 não conferido com a IA real | `claudia.test.ts` (todas as abas abrem; vendedora não vê auditoria) |
| Metas: consulta as metas de hoje/atuais com o realizado (`ver_metas`) e cria meta (`criar_meta`, ex.: R$ 1.000 em pedidos agendados = pedidos confirmados, só hoje), sem duplicar | ✅ · 🟡 não conferido com a IA real | `claudia.test.ts` |
| Alterações pela Cláudia só para Proprietário e Administrador; os demais cargos só consultam (a IA nem recebe as ações de alteração, e o servidor barra proposta e confirmação) | ✅ | `claudia.test.ts` |
| Respostas em texto simples e diretas (começa pela resposta, sem saudação nem enrolação, só os dados necessários); boas-vindas de uma linha e sugestões genéricas (vendas do mês, cliente sumiu, cliente devolveu, minhas tarefas do dia); consulta "minhas tarefas" | ✅ · 🟡 não conferido com a IA real | `claudia-core.ts`, `components/claudia.tsx` |
| Com notificações não lidas, a Cláudia abre perguntando "Você tem N novas notificações. Deseja visualizar?": Sim mostra a lista simplificada ali mesmo (título, resumo, há quanto tempo, link) e marca como lidas; Não abre uma conversa nova | ✅ · 🟡 "Sim" não clicado no navegador (marcaria notificações reais como lidas) | `components/claudia.tsx`, `claudiaNotificationsAction` |
| Mascote (folha enviada pelo usuário; poses recortadas sem fundo em `public/claudia/`): respira com sombra no chão, pisca com pálpebras de verdade em intervalos irregulares, entra com mola; "Saudando" na conversa vazia, "Digitando" enquanto trabalha, "Aprovando" com pulinho quando uma alteração dá certo; o roxo fica só na ilustração e a interface segue verde; "reduzir movimento" desliga tudo | ✅ conferido no navegador local | `components/claudia-mascot.tsx` |
| Aviso no canto: com tarefas abertas da própria pessoa (ou notificações não lidas), a Cláudia "Notificando" aparece com um balão ("Você tem 3 tarefas abertas, 1 atrasada · Próxima: …"), dá um pulinho de tempos em tempos e leva para Tarefas/Notificações; some sozinho em 15 s ou no ×, volta quando muda a contagem | ✅ conferido no navegador local | `myOpenTasks` (`team.ts`), `components/claudia.tsx` |
| Não envia mensagens a clientes nem mexe fora dessas ações | decisão | — |
| **Nina com mais ações (09/12/2026)**, todas com cartão "Confirmar": financeiro (lançar despesa paga ou em aberto, pagar e cancelar despesa), tarefas (criar com prazo/responsável/prioridade, concluir, cancelar, reabrir), CRM (criar negócio, mover de etapa), clientes (cadastrar, atualizar, anotar com data), pedidos (criar rascunho ou já confirmado, com desconto e frete), equipe (metas da equipe do dia/semana/mês do modo TV, metas diária/semanal/mensal da vendedora mantendo as não informadas, premiação); consultas novas: tarefas, funil, produtos e kits | ✅ · 🟡 não conferido com a IA real | `nina-actions.ts`, `nina-actions.test.ts` |
| **Avisos da Nina por regras** (sem IA, só o que o cargo vê): entregues há +7 dias sem pagamento, ocorrência na entrega, aguardando retirada, voltando ao remetente, despesas vencidas, estoque acabando/zerado, meta do dia atrasada (depois das 14h, abaixo de 70% do esperado) e meta do dia batida. Aparecem num balão só quando há **novidade** (tipo novo ou número maior) e **no máximo a cada 30 min** (`assistant_insight_seen`); botão "Avisos" no painel da Nina lista todos | ✅ · 🟡 migration `20261218001700_nina_insights` ainda não aplicada em produção | `nina-insights.ts`, `nina-actions.test.ts` |
| **Resumo do dia pela IA**: no primeiro acesso do dia a Nina escreve 2–4 frases com vendas de hoje/ontem/mês, metas e avisos (só os números que a pessoa vê) e mostra no balão; um por pessoa e dia (`assistant_daily_briefs`); se a IA falhar, o dia fica sem resumo e os avisos continuam | ✅ código · 🟡 não conferido com a IA real | `writeDailyBrief` (`lib/claudia.ts`), `ninaFeedAction` |
| **Tarefas: luz piscando** no botão da Nina enquanto houver tarefa aberta da pessoa (verde; âmbar e mais rápida se houver atrasada), até a tarefa ser feita | ✅ · 🟡 conferir no navegador | `globals.css` (`.nina-alert`), `components/claudia.tsx` |
| **Notificações: a Nina só fala das importantes** (ocorrência, pedido bloqueado, estoque baixo, tarefa atribuída, atendimento atribuído, premiação, faixa atingida); as de rotina (confirmado, saiu para entrega, entregue, recebido, mensagens) ficam só na aba Notificações. Ao mostrar, marca como lidas só as que mostrou | ✅ | `IMPORTANT_NOTIFICATION_KINDS` (`shared/notifications.ts`), `importantUnread` |

## Painel executivo no Início, menu reorganizado e Mapa de vendas — ✅ código e testes e migration `20261212000100_sales_map` aplicada em produção (08/12/2026, autorizado) e migration `20261213000100_sales_map_orders` (um ponto por venda, endereço na rua) aplicada em produção (08/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Início com a saúde da operação: hoje (pedidos agendados e valor contra ontem, investido em tráfego e custo por pedido, recebido hoje, contas vencendo hoje, para receber agora = entregue sem pagamento, valor a caminho), mês (faturamento agendado, ticket, investido, ROAS agendado, recebido e % do agendado, frustração), pedidos dos últimos 14 dias, "Saúde da operação" (pagamentos atrasados, contas vencidas, estoque zerado ou crítico, frustração alta, ROAS < 1, ocorrências, envios parados, fila do atendimento, tarefas atrasadas, rascunhos, aguardando envio), entregas, atendimento e metas em andamento | ✅ · 🟡 conferido só no navegador local | `executiveSummary` (`executive.ts`), `pages-smoke.test.ts`, `sales-map.test.ts` |
| Cada bloco só aparece para o cargo que pode ver aquela área (vendedor não vê financeiro nem tráfego) | ✅ | `pages-smoke.test.ts` (todos os cargos) |
| Menu lateral em seções recolhíveis com ícone por item: Painel, Vendas, Entregas e estoque, Marketing, Financeiro, Equipe, Configurações; a seção da página aberta fica expandida | ✅ | `sidebar-nav.tsx`, `menu.ts`, `rbac.test.ts` |
| Mapa de vendas (`/mapa`, permissão de relatórios): **cada venda é um ponto**; globo de longe que, ao aproximar, vira o mapa das ruas (MapLibre + OpenFreeMap, cores da marca, nomes em português); vendas próximas se juntam num grupo com o total, colorido pela parcela de frustrados, e se separam ao aproximar (clique no grupo aproxima); clique na venda abre o pedido (número com link, cliente, endereço completo, valor, recebido, entrega, pagamento, data) e "Ver na rua"; várias vendas no mesmo endereço aparecem juntas; filtros por situação; ranking de cidades e estados | ✅ · 🟡 conferido no navegador local com vendas fictícias (página temporária, apagada); migration aplicada em produção | `sales-map-gl.tsx`, `sales-map-view.tsx`, `sales_map_orders` |
| Endereço → ponto na rua pelo OpenStreetMap (Nominatim): no máximo 3 por minuto para o sistema inteiro, cache só com hash do endereço; até localizar, a venda aparece perto do CEP ou do centro da cidade, com borda escura e "local aproximado" | ✅ código e testes (respostas simuladas) · consultas reais ligadas em produção; uma base com milhares de endereços leva horas para ficar toda na rua | `geo.ts`, `geo-core.ts`, `sales-map.test.ts`, `tests/unit/geo.test.ts` |
| Privacidade: nome do cliente só com `customers.read`; endereço completo só com `customers.pii` (marketing vê pontos e valores, sem nome nem endereço) | ✅ | `sales_map_orders`, `sales-map.test.ts` |
| Localização pelo CEP do endereço de entrega: BrasilAPI (ponto) → centro oficial do município no IBGE → ViaCEP → nome da cidade no IBGE; rotina de minuto em minuto, cache permanente, sem dado pessoal | ✅ com APIs simuladas nos testes · 🟡 chamadas reais só depois da migration em produção | `geo-core.ts`, `sales-map.test.ts`, INTEGRATIONS.md |
| Entram os pedidos confirmados e já enviados no período; frustrado = financeiro frustrado/estornado ou devolvendo/devolvido; rastreio das integrações atualiza a situação sozinho | ✅ | `sales_map` |

## Painel do vendedor, metas por vendedor, faixas de faturamento e cadastro só de vendedor — ✅ código e testes · migrations `20261214000100_seller_panel` e `20261214000200_seller_only_signup` aplicadas em produção (08/12/2026, autorizado; proprietário atual liberado para abrir organizações, RLS ativo nas 3 tabelas novas)

| Item | Estado | Onde |
|---|---|---|
| Meu painel (`/vendedor`): leads de atendimento urgente (passaram por todo o funil de automação e ninguém da equipe respondeu; só fila e as próprias conversas, mais antigos primeiro, com tempo de espera), vendas de hoje/mês, recebido no mês, metas, faixas de faturamento, pendências dos próprios pedidos, posição no ranking do mês e cartão da Cláudia com perguntas prontas | ✅ testes de integração · 🟡 tela não conferida no navegador (sessão local deslogada) | `seller_panel`, `vendedor/page.tsx` |
| Vendedor entra direto no Meu painel e vê o menu enxuto (Meu painel, Notificações, Atendimentos, Pedidos, Clientes, Tarefas, Produtos, Comissões); demais rotas continuam protegidas pelas permissões | ✅ teste unitário | `buildMenu(perms, role)`, `SELLER_MENU_KEYS` |
| Metas diária, semanal (segunda a domingo) e mensal de cada vendedor, definidas em Equipe › Metas; campo vazio remove; vendedor só vê as próprias | ✅ | `seller_targets`, `seller_targets_overview` |
| Faixas de faturamento (placas, como nos gateways): valor, prêmio, acumulado ou mensal, recebido ou vendido; botão de faixas sugeridas 10K a 1 milhão; conquista gravada uma vez pela rotina de minuto em minuto, com aviso ao vendedor e a quem gerencia metas | ✅ | `revenue_tiers`, `revenue_tier_achievements`, `revenue_tiers_check` (em `drainEvents`) |
| Troca de perfil só para o proprietário: botão na barra lateral "Ir para o perfil de vendedor" / "Voltar ao perfil de proprietário"; muda só a tela (início no Meu painel e menu enxuto), as permissões seguem as do cargo; escolha guardada em cookie de sessão protegido (`nutra_view`), recusada no servidor para outros cargos | ✅ teste unitário · 🟡 não conferido logado no navegador | `switchView`, `viewRole`, `screenRole` |
| Cláudia: nova área `meu_painel`; cartões do painel abrem a Cláudia já com a pergunta | ✅ | `claudia-areas.ts`, evento `claudia:ask` |
| Cadastro aberto cria só conta de vendedor: conta nova não abre organização (tela "Aguardando liberação"); abre organização só quem já é proprietário de organização real (proprietários atuais liberados em `private.org_creators`); só o proprietário convida proprietário; convite começa em Vendedor | ✅ testes de integração | `create_organization`, `can_create_organization`, `invitations_owner_only` |

## AfterPay (Paylog): pedidos importados e situação acompanhada — ✅ código e testes · migration `20261215000100_afterpay` aplicada em produção (08/12/2026, autorizado) · ⏳ falta criar o webhook e o token no painel da AfterPay e colar no Nutra

| Item | Estado | Onde |
|---|---|---|
| Segredo do webhook e token da API no Supabase Vault, colados na tela (só gestor de integrações; demonstração recusada); tela mostra só "guardado", conta, pedidos importados, últimos avisos e erros | ✅ testes de integração · 🟡 tela não conferida no navegador (o servidor local usa o banco de produção, sem a migration) | `afterpay_save`, `afterpay_status`, `integracoes/[key]/page.tsx` |
| Webhook `/api/webhooks/afterpay/{org}`: assinatura HMAC-SHA256 do corpo bruto, idempotente por `idempotency_key`, aviso de teste registrado | ✅ testes (assinatura, leitura do aviso, aplicação no banco) · 🟡 sem aviso real recebido ainda | `afterpay-core.ts`, `route.ts`, `afterpay_apply` |
| Pedido novo → cliente, endereço, itens, total; situação nos três eixos sem voltar; cancelado, frustrado, pago; rastreio | ✅ | `afterpay_apply` |
| Histórico pela API em silêncio (sem avisos, estoque ou automação); conferência a cada ~10 min pelo `updated_since`; repetição não duplica rastreio | ✅ testes com AfterPay simulada · 🟡 formato real da listagem não documentado (leitura tolerante; se não reconhecer, o erro mostra só os nomes dos campos) | `syncAfterpay` em `drainEvents` |
| Códigos reais sem hífen (`ORDKS75YC`, diferente do exemplo `ORD-…` da documentação) aceitos; pedido recusado vira aviso na tela em vez de passar em silêncio | ✅ teste · migration `20261215000200_afterpay_codes` aplicada em produção (08/12/2026, autorizado) | `afterpay_apply`, `syncAfterpay` |
| Formato real da listagem (client, amounts, product/offer, shipping) lido; pedidos importados antes sem itens/valor são completados (itens, total, recebido, telefone; endereço quando vier pelo webhook), sem baixa de estoque; a listagem não traz endereço | ✅ teste · migration `20261215000300_afterpay_backfill` aplicada em produção (08/12/2026, autorizado) | `parseOrderPage`, `afterpay_apply` |
| Endereço do aviso do webhook preenche pedido já importado ainda sem endereço (nunca sobrescreve) | ✅ teste · migration `20261215000400_afterpay_address` aplicada em produção (08/12/2026, autorizado) | `afterpay_apply` |
| Nenhum evento de automação/Meta por pedidos da AfterPay (a AfterPay já fala com o cliente) | ✅ teste | — |
| Pessoas da AfterPay (USR-…) ligadas a vendedores do Nutra: pedidos antigos e novos passam a contar para metas e premiações | ✅ | `afterpay_people`, `afterpay_person_link` |
| Paylog/AfterPay desligada na Renowa Nutra; 936 pedidos e 929 clientes vindos só dela apagados em produção, sem cópia (18/12/2026, pedido e confirmado pelo usuário). A contagem recomeça com a 123log | ✅ | contagem conferida no banco e nas telas |
| Custo do frete por pedido (campo no pedido, só financeiro lança), descontado na DRE, no relatório completo e no tráfego | ✅ migration `20261221000500_order_freight_cost` aplicada em produção (18/12/2026, autorizado) | `finance.test.ts` |
| Frete puxado da 123log | ⚠️ API e Postback não informam; importação da tabela/CSV do painel pronta, formato ainda não conferido com um relatório real | `freight-report.test.ts` |
| Lançar pedido com kits, quantidade personalizada com valor livre e forma de pagamento combinada; ao receber, escolhe como o dinheiro entrou; lançar confirma e o botão Salvar como rascunho guarda sem enviar; rascunho pode ser editado (`20261221001200_order_draft_edit`); quem vendeu cancela o próprio pedido antes do envio, e a gestão é avisada (sino e Pushcut) com nome e motivo | ✅ publicado em 18/12/2026 (`20261221001000_order_payment_method`, `20261221001100_order_cancel`) · 🟡 cancelamento na 123log só testado com a falsa | `seller-dashboard.test.ts` |
| Campanha excluída ou arquivada na Meta deixa de aparecer como ativa; em Tráfego › Campanhas a situação vem da Meta | ✅ publicado em 18/12/2026 (`20261221000900_campaigns_not_listed`) | `ads-tick.test.ts` |
| Metas da semana e do mês contam o período inteiro; tráfego por dia separa venda de anúncio; data do cliente da 123log é a da compra | ✅ publicado em 18/12/2026 (`20261221000800_counts_fix`) | `daily-goal.test.ts`, `marketing.test.ts`, `log123.test.ts` |
| Relatórios com 7 partes de custo (produto, frete, tráfego, salário, comissão, ferramentas, impostos), lucro previsto, por kit, pedido, dia e vendedora; valores definidos na tela | ✅ publicado em 18/12/2026 (`20261221000600_profit_report`) | `profit-report.test.ts` |
| Nome do kit pela 123log (oferta e quantidade) no pedido, na lista e nos relatórios | ✅ publicado em 18/12/2026 | `profit-report.test.ts` |

## Pendências da Fase 1
| Item | Estado | Evidência |
|---|---|---|
| Convite de quem ainda não tem conta | ✅ código, testes e migration `20261203000400_invitations` aplicada em produção (03/12/2026) | `invitations.test.ts`: convite pendente vira vínculo no primeiro login com o cargo do convite; quem já tem conta entra na hora; anti-escalonamento; convite cancelado não dá acesso; ninguém cria vínculo para si sem convite. O Nutra **não envia e-mail de convite** (exigiria service role key ou SMTP próprio): o administrador avisa a pessoa |
| Recuperação de senha | ✅ código · 🟡 envio real não testado pelo agente (mandaria e-mail a uma pessoa real) | `/recuperar-senha` → e-mail do Supabase → `/auth/callback` (PKCE ou token) → `/redefinir-senha`. Resposta igual exista ou não a conta; `next` só aceita caminho interno. O cadastro também passa a voltar logado pelo `/auth/callback`. Desde 28/12/2026 o link abre em qualquer navegador ou celular (fluxo implícito: a sessão vem no # e o `/auth/callback` a grava em cookie httpOnly) |
| Primeira senha definida pelo proprietário (28/12/2026): a pessoa entra só com e-mail e senha, sem link | ✅ código e testes · ✅ migration `20261228001000_first_password` aplicada em produção e publicado (29/12/2026, autorizado) | Permissões › "Definir a primeira senha". Só o proprietário de organização real, só para quem nunca entrou (corrige até o primeiro acesso), com e-mail confirmado e sem outra organização real; auditado sem a senha. `first-password.test.ts` e `first-password.spec.ts` (Postgres real, Auth simulado); primeiro login real confirmado em 29/12/2026 |
| Meu perfil (29/12/2026): nome, WhatsApp, foto e troca de senha pela própria pessoa; foto no menu, em Colaboradores e em Permissões | ✅ código e testes · ✅ migration `20261229000100_user_profile` aplicada em produção e publicado (29/12/2026, autorizado) | `/perfil`; `profile.test.ts`, `people.test.ts` e `profile.spec.ts` (Postgres real, Auth simulado). A foto é cortada no aparelho, o que descarta a localização do arquivo |
| Restrição de membro por operação | ⏳ | a tabela `membership_operations` existe, mas pedidos, clientes e negócios ainda não têm operação; uma tela agora não teria efeito real. Decisão pendente com o usuário |
| Páginas públicas exigidas pela Meta (06/12/2026): `/privacidade` (Política de Privacidade, LGPD, dados de anúncios lidos com `ads_read`, token no Vault) e `/exclusao-de-dados` (desconectar, remover o app no Facebook ou pedir por e-mail em até 15 dias); abertas sem login e sem banco | ✅ | `foundation.spec.ts` (e2e) |

## Notas fiscais pela Focus NFe (08/12/2026) — ✅ código, testes e migration `20261216000100_focus_nfe` aplicada em produção (08/12/2026, autorizado) · 🟡 sem teste real com a Focus

| Item | Situação | Prova |
|---|---|---|
| Conexão: token por ambiente (homologação/produção) no Vault; demo e vendedor não conectam; credencial só para o serviço | ✅ | `focus-nfe.test.ts` |
| Dados fiscais da empresa (CNPJ, UF, NCM, CFOP 5xxx/6xxx, CSOSN, origem, PIS/COFINS, unidade, presença, pagamento) em Financeiro › Notas fiscais | ✅ | idem |
| Emitir NF-e do pedido: exige pedido confirmado, CPF e endereço completo (mensagens claras); envio, consulta e autorização pela rotina de cada minuto (e na hora, ao clicar) | ✅ com Focus falsa | idem (homologação e produção) |
| Nota de produção autorizada vira nota emitida com DANFE/XML pelo Nutra; homologação fica só como teste | ✅ com Focus falsa · 🟡 download do DANFE não conferido (host dos arquivos não documentado) | idem |
| Recusa da SEFAZ mostra o motivo e reenvia com a mesma referência; 401 aparece em Integrações; Focus fora do ar volta para a fila | ✅ | idem |
| Cancelamento na SEFAZ pela Focus (motivo 15–255); recusa mostra o motivo; nota emitida fica cancelada | ✅ com Focus falsa | idem |
| Gatilhos (webhooks) da Focus | ⏳ não usados de propósito (a rotina consulta a cada minuto) | INTEGRATIONS.md |
| Regime normal (CST com base/alíquota de ICMS), notas por produto com NCM diferente, emissão automática ao confirmar/enviar | ⏳ não implementado | — |

## WhatsApp pelo botão "Conectar WhatsApp" (cadastro incorporado da Meta, 08/12/2026) — ✅ código e testes · ✅ migration `20261217000100_whatsapp_embedded_signup` aplicada em produção (08/12/2026, autorizado) · 🟡 nunca executado contra a Meta real

| Item | Situação | Evidência |
|---|---|---|
| Botão abre a janela oficial da Meta (SDK do Facebook, configuração do Facebook Login for Business); a empresa cria/escolhe a conta, cadastra o número novo e confirma o código | ✅ código · ✅ configuração `2134240203890811` criada e gravada, domínio liberado e botão visível em produção (08/12/2026) · 🟡 primeiro cadastro real ainda não feito | `components/whatsapp-connect.tsx` |
| Servidor troca o código pelo token, confere o número, liga os webhooks e registra o número com PIN gerado na hora; token e PIN no Vault; "Registrar número" repete o registro | ✅ com Meta falsa | `whatsapp-embedded.test.ts` |
| Só quem administra integrações conecta; demonstração recusada; token nunca volta para a tela; reconectar não acumula segredos; desconectar apaga token e PIN | ✅ | idem |
| Envio, modelos, funis, automações e API de Conversões usam o token de cada empresa (reserva: `WHATSAPP_ACCESS_TOKEN`) | ✅ código · testes existentes verdes | `whatsapp-automations.test.ts`, `funnels.test.ts` |
| Webhook assinado com o segredo do app da plataforma (cofre) quando a Vercel não tem `META_APP_SECRET` | ✅ código | `api/webhooks/whatsapp/route.ts` |
| ID da configuração gravado só pelo administrador da plataforma | ✅ | `whatsapp-embedded.test.ts` |
| Número do próprio Business Manager (token de usuário do sistema colado pela pessoa, direto para o Vault): acha a conta e o número, liga os webhooks, registra com PIN; usado quando a Meta recusa o portfólio no cadastro incorporado | ✅ código (reaproveita `whatsapp_connect_embedded`, já testado) · 🟡 nunca executado contra a Meta real | `admin/integracoes/actions.ts` (`connectWhatsappTokenAction`) |
| Webhook do app na Meta (URL `/nutra/api/webhooks/whatsapp`, campos `messages` e `account_update`) | ✅ salvo no Painel de Apps e conferido após recarregar (08/12/2026) · 🟡 só webhooks de teste até o app ser publicado | INTEGRATIONS.md |
| Token da empresa com validade de 60 dias (modelo da Meta escolhido) | 🟡 sem renovação automática: a empresa reconecta pelo botão | INTEGRATIONS.md |
| Clientes externos (fora do app) | ⏳ exige app em modo ativo com acesso avançado e portfólio verificado | INTEGRATIONS.md |

## WhatsApp: vários números e coexistência com o app WhatsApp Business do celular (08/12/2026) — ✅ código e testes · ✅ migration `20261218000100_whatsapp_numbers_coexistence` aplicada em produção · 🟡 nunca executado contra a Meta real

| Item | Situação | Evidência |
|---|---|---|
| Vários números por empresa (`whatsapp_numbers`: modo cloud/coexistência, token e PIN de cada número no Vault, atendente responsável, andamento da sincronização); conexões antigas viram o primeiro número na migration; a conexão antiga continua como reserva | ✅ | `whatsapp-coexistence.test.ts` |
| Botão "Conectar WhatsApp Business (manter no celular)" (featureType `whatsapp_business_app_onboarding`): troca o código, confere o número, liga os webhooks, **não registra** o número e pede contatos e histórico (`smb_app_data`) logo em seguida; "Sincronizar de novo" dentro das 24 h se o pedido falhar | ✅ código · chamadas testadas com Meta falsa · 🟡 depende da Meta liberar o cadastro incorporado do portfólio (verificação da empresa, acesso avançado, app publicado) e do número estar num portfólio diferente do dono do app (3441128) | `admin/integracoes/actions.ts` (`connectWhatsappCoexistenceAction`) |
| Mensagens enviadas pelo celular (`smb_message_echoes`) entram na conversa como enviadas, zeram as não lidas, idempotentes | ✅ | idem |
| Histórico de até 180 dias (`history`): conversas antigas entram fechadas, sem automação, sem notificação e sem atribuição de campanha; chunks fora de ordem não trocam a prévia; barra de progresso; recusa no celular (2593109) aparece na tela | ✅ | idem |
| Contatos do celular (`smb_app_state_sync`) dão nome às conversas; não criam clientes | ✅ | idem |
| Conversa guarda o número por onde chegou; resposta, funis, automações e aviso à atendente saem por esse número com o token dele | ✅ código · testes existentes verdes | `whatsapp-coexistence.test.ts`, `funnels.test.ts`, `whatsapp-automations.test.ts` |
| Conversa nova de um número vai para a atendente responsável dele (só quem pode responder atendimentos) | ✅ | `whatsapp-coexistence.test.ts` |
| Limite: uma conversa por cliente na empresa (se o mesmo cliente falar com dois números, a conversa segue pelo último número usado) | 🟡 conhecido | — |
| Assinar `history`, `smb_message_echoes`, `smb_app_state_sync` (e `messages`, `account_update`) no webhook do app da plataforma | ✅ 16/12/2026 no app novo Renowa Nutra (BM Renowa); falta publicar o app e pedir acesso avançado | INTEGRATIONS.md |
| Mídia (fotos/áudios) do histórico e dos echoes: registradas pelo tipo e legenda, sem baixar o arquivo | 🟡 | — |

## Organização do código e da documentação (09/12/2026) — ✅ sem mudança de comportamento
| Item | Estado | Evidência |
|---|---|---|
| `packages/validation` dividido por módulo (organizations, commercial, logistics, finance, conversations, marketing, whatsapp, automations, notifications, invoices, inventory, claudia, funnel; ajudantes internos em `common.ts`) | ✅ | o pacote exporta exatamente os mesmos 117 nomes de antes; `npm run check` e `npm run test:e2e` |
| Mapa do código por módulo (rota → domínio → validação) | ✅ | ARCHITECTURE.md, "Mapa por módulo" |
| README e ARCHITECTURE sem informações vencidas (estado atual, publicação, stack realmente usada) | ✅ | — |

## Automações visuais (fluxos no-code com editor e motor no servidor) (09/12/2026) — ✅ código e testes · ✅ migrations `20261219000100_rbac_seed_flows` e `20261219000200_flows` aplicadas em produção (10/12/2026, autorizado; texto gravado conferido com o arquivo) e publicado · 🟡 nunca executado contra WhatsApp/Anthropic reais · 🟡 editor não conferido num navegador
Documento do módulo: `docs/AUTOMACOES_FLUXOS.md` (auditoria, arquitetura, ADRs, telas, webhook, segurança, limites).

| Item | Situação | Evidência |
|---|---|---|
| Node Registry único (65 tipos: gatilhos, comunicação, lógica, atendimento, Nutra, externas, IA, encerramento) com schema zod, padrão, portas, campos, validação e variáveis; tela e motor usam o mesmo contrato | ✅ | `packages/validation/src/flows/registry.ts`, `tests/unit/flows.test.ts` |
| Variáveis `{{caminho \| padrão}}` sem `eval`, condições, fuso/expediente, agendamento | ✅ | idem |
| Banco: fluxos, versões imutáveis, gatilhos, execuções, passos, caixa de entrada, efeitos, credenciais (Vault), webhooks, agentes, conhecimento, setores, opt-out, configurações; RLS por `automations.*`, auditoria | ✅ código e produção (RLS ligado nas 15 tabelas; aviso pendente: `private.flow_version_immutable` sem `search_path` fixo, só levanta erro) | `supabase/migrations/20261219000200_flows.sql` |
| Motor: interpretador único (motor e simulador), estado persistido a cada bloco, esperas longas em `wake_at` (sobrevivem a deploy), trava por execução com `lock_token`, nova tentativa com espera crescente, limites (passos, mensagens, duração), transferência em falha, efeitos externos com chave idempotente e **resultado desconhecido nunca repetido** | ✅ | `packages/automation-engine/src/flows/`, `tests/integration/flows.test.ts` |
| Gatilhos pelo outbox (consumidor `flows` antes de `funnels`), dedupe e reentrada, exclusão mútua com os funis, robô para quando uma pessoa responde | ✅ | idem |
| WhatsApp: texto, mídia, botões, lista, modelo, "digitando…", janela de 24 h, opt-out por palavra, limite diário por contato, horário de silêncio | ✅ código · 🟡 só com `fetch` simulado | idem |
| Ações internas (cliente, pedido, CRM, tarefa, etiqueta, nota, transferência por setor com 4 modos de distribuição) com a identidade de quem publicou | ✅ | idem |
| HTTP/webhook de saída com bloqueio de rede interna na conexão; webhook de entrada com HMAC | ✅ | `tests/unit/flows.test.ts` (SSRF), `app/api/webhooks/fluxos/[token]/route.ts` |
| Agentes de IA (cadastro, ferramentas estreitas, base de conhecimento, saídas resolvido/pessoa/limite/inatividade/erro), classificar, extrair, resumir | ✅ código · ⏳ sem `ANTHROPIC_API_KEY` usada aqui = "IA aguardando credenciais" (transfere para a equipe) | `apps/web/lib/flow-ai.ts`, teste "IA sem credencial" |
| Simulador com o mesmo motor, IA/WhatsApp/HTTP de teste, relógio virtual e falhas forçadas | ✅ | `tests/unit/flows.test.ts` |
| Versionamento: publicar valida antes, execuções fixadas na versão, restaurar versão antiga = nova publicação | ✅ | `tests/integration/flows.test.ts` |
| Telas: Visão geral (KPIs com filtros), Meus fluxos (busca, filtros, duplicar, pausar, arquivar, importar/exportar), editor React Flow (biblioteca, arrastar, campos inline, saída por opção, curvas, minimapa, seleção múltipla, copiar/colar, desfazer/refazer, auto layout, salvamento automático com revisão, Validar/Testar/Publicar, versões), Modelos, Execuções (detalhe e repetição segura), Logs e erros, Agentes, Credenciais, Configurações; "Colocar no fluxo" na conversa; funis movidos para `/automacoes/funis`; menu "Automações" | ✅ código, typecheck, build · 🟡 **não aberto num navegador** (a prévia local sem banco foi recusada pelo controle de permissões) | `apps/web/app/(app)/automacoes/*`, `apps/web/components/flows/*`, testes do modelo do canvas em `tests/unit/flows.test.ts`, `pages-smoke.test.ts` |
| Arquivar fluxo cancela as execuções em andamento | ✅ | `tests/integration/flows.test.ts` |
| Converter funil em fluxo; fluxos na jornada do contato | ❌ não feito | — |

## Anúncios: contas em outra moeda e vários perfis (16/12/2026)
| Item | Estado | Evidência |
|---|---|---|
| Conta em dólar (ou outra moeda cotada pelo BC) entra no relatório convertida para reais pela PTAX de venda do dia do gasto | ✅ código · testes | `tests/unit/ptax.test.ts`, `tests/integration/ads.test.ts` |
| Cotação usada em cada dia guardada (`ad_fx_daily`, só leitura para quem vê marketing) | ✅ | `tests/integration/ads.test.ts` |
| Hoje antes do fechamento usa o último boletim do dia; ajusta sozinho na reimportação de cada minuto | ✅ | `tests/unit/ptax.test.ts` |
| IOF de 3,5% somado à cotação do dia (22/12/2026, migration `20261222000400_ads_iof` aplicada em produção, autorizado); a margem do banco no câmbio do cartão não entra | ✅ · 🟡 margem | `ptax.test.ts`, INTEGRATIONS.md |
| Vários perfis do Facebook na mesma empresa, cada um com suas contas, somando no mesmo relatório | ✅ já existia; botão "Adicionar outro perfil do Facebook" e explicação na tela | Conexões |
| Outros perfis/clientes só conseguem entrar depois de o app Renowa Nutra ser publicado com acesso avançado (antes disso, só quem tem função no app ou na BM Renowa) | ⏳ publicar o app | INTEGRATIONS.md |
| Login feito com o app anterior pede para conectar de novo (em vez de "tente em alguns minutos") | ✅ | `tests/unit/ads.test.ts` |
| Escolher no painel o que ver: todas as contas, um perfil inteiro ou contas avulsas; muda Início (investido, CPA, ROAS, campanhas, anúncios, horários) e Tráfego na hora | ✅ código · testes | `tests/integration/ads-view.test.ts` |
| A escolha fica guardada neste navegador (cookie por empresa) e vale nas duas telas; conta desmarcada em Conexões sai da escolha sozinha | ✅ | `apps/web/lib/ads-view.ts` |
| Com contas escolhidas, o lançamento manual de investimento não entra (não pertence a uma conta) e só contam conversas/pedidos das campanhas ligadas a elas | 🟡 regra conhecida | migration `20261219000700_ads_view_filter` |

## Varredura das telas em produção, logado como proprietário (17/12/2026)
| Item | Estado | Evidência |
|---|---|---|
| As 63 telas do menu (inclusive pedido, cliente, fluxo e funil abertos, e as páginas de integração) abertas no site publicado, uma a uma, no navegador | ✅ nenhuma quebra, nenhum "undefined/NaN/Invalid Date" na tela | varredura com janela auxiliar no Chrome logado; erros do servidor dos últimos 7 dias (Vercel) só da Meta fora do ar/limite e da troca de app em 16/12 |
| Pedido antigo da AfterPay que chega pelo aviso já concluído/furtado era gravado com a hora do aviso (6 pedidos, #931–#936; #936 aparecia como venda de hoje) | ✅ corrigido no código · ⏳ migration `20261219000800_afterpay_created_at` não aplicada em produção | `afterpay_set_created` corrige a data quando a listagem da API traz `created_at` mais antigo; a migration volta o cursor para 10/12 e a conferência relê esses pedidos. Teste em `afterpay.test.ts` |
| Gráfico "Entradas e saídas" com período de um dia repetia a data três vezes | ✅ corrigido | `financeiro/page.tsx` |
| Aviso do `pg` "client.query() quando já está executando" em várias telas (consultas em paralelo na mesma transação) | 🟡 conhecido, sem erro hoje; quebra só no pg 9 | logs da Vercel |
| Dados que dependem do cadastro: 1 produto (Urovix) com custo R$ 0 (margem aparece 100%), estoque sem contagem, 1 pessoa na equipe | ⏳ cadastro do usuário | telas Produtos e Estoque |

## Painel da vendedora (estilo Kiwify) e lançamento rápido de pedido (17/12/2026) — ✅ código e testes · ✅ migration `20261220000100_seller_dashboard` aplicada em produção (17/12/2026, autorizado) · ⏳ envio à 123log
| Item | Estado | Evidência |
|---|---|---|
| Meu painel: vendas do período (Hoje por hora, Ontem, 7 dias, 30 dias, Este mês) com gráfico vendido × recebido e comparação com o período anterior | ✅ | `public.seller_dashboard`; `tests/integration/seller-dashboard.test.ts` |
| Placas acumuladas em pedidos pagos (10K → 50K → 100K → 250K → 500K → 1 Milhão), barra até a próxima | ✅ | a migration criou as 6 placas só nas organizações reais que ainda não têm placas acumuladas; editáveis em Equipe › Premiações |
| Comissão hoje, semana, mês e total; liberada (recebido), prevista (a caminho) e perdida (frustrado/estorno) | ✅ | mesma regra de percentual do relatório de comissões |
| Gasto com anúncio por vendedora (pela campanha), CPA por pedido e por pedido pago, custo por conversa, ROAS e lucro sobre anúncio | ✅ | gestor marca a dona de cada campanha em Tráfego › Campanhas (`public.ad_campaign_set_seller`, exige marketing.manage) |
| Gestor vê o painel de qualquer vendedora (seletor "Ver painel de") | ✅ | exige team.read, conferido no banco |
| Estoque, mais vendidos e últimos pedidos no painel | ✅ | |
| Lançar pedido numa tela: WhatsApp acha cliente já cadastrado, CEP preenche o endereço (ViaCEP), produtos com estoque, já confirmado em nome da vendedora, "copiar resumo para o WhatsApp" | ✅ código e testes · 🟡 tela não conferida num navegador | `quickOrder`; uma transação só |
| Envio automático à 123log | 🟡 | ver a seção 123log |
| Vendedoras da AfterPay (códigos USER…) ainda sem login no Nutra | ⏳ configuração | o painel mostra dados de quem tem login; ligar o código da AfterPay a cada vendedora depois do convite |

## Relatório completo do proprietário (17/12/2026) — ✅ código e testes · ✅ migration `20261220000200_owner_report` aplicada em produção (17/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Relatórios abrem na "Visão completa": faturamento, recebido, lucro estimado e anúncios com variação sobre o período anterior | ✅ | `public.owner_report` (exige reports.read); `tests/integration/owner-report.test.ts` |
| Ticket médio, CPA, taxa de entrega e de frustração (em pontos percentuais), a receber, clientes novos × recorrentes | ✅ | |
| Gráficos: evolução diária (vendido, recebido, anúncios), funil confirmado → enviado → entregue → pago, roscas de pagamentos e entregas, mapa de calor dia × hora | ✅ código · 🟡 conferir no navegador após publicar | |
| Rankings de produtos (com margem), vendedoras (inclui códigos da AfterPay sem login) e estados | ✅ | |
| Abas para os relatórios antigos (por dia, vendedor, produto, estoque) e CSV | ✅ | |
| Lucro estimado depende do custo cadastrado nos produtos (Urovix hoje com custo R$ 0) | ⏳ configuração | |

## 123log: envio, pedidos, estoque e rastreio (18/12/2026) — ✅ código e testes · ✅ migration `20261221000100_log123` em produção (autorizado) · ✅ migration `20261221000200_log123_import` em produção (18/12/2026, autorizado) · 🟡 envio nunca executado contra a 123log real
| Item | Estado | Evidência |
|---|---|---|
| Conectar colando a chave (Vault) com teste real na hora; "conectado" só depois de resposta boa | ✅ real (18/12/2026) | `tests/integration/log123.test.ts` |
| Ligar produto/kit à oferta da 123log; item sem ligação não é enviado | ✅ | idem |
| Enviar pelo botão no pedido ou sozinho ao confirmar (começa desligado); resposta perdida não duplica | ✅ com 123log falsa | idem |
| Transportadora, rastreio, eventos e situação voltam ao pedido (lidos a cada 5 min) | ✅ com 123log falsa · 🟡 textos reais dos eventos a conferir | idem |
| Cancelar o envio (botão ou pedido cancelado no Nutra); nota fiscal informada quando sai | ✅ com 123log falsa | idem |
| Pedidos lançados direto na 123log entram no Nutra, uma vez só, com cliente, itens, valor, rastreio e situação | ✅ com 123log falsa · ⏳ real após publicar | idem |
| Saldo da 123log vira o estoque do Nutra, descontando venda ainda não separada | ✅ com 123log falsa · ⏳ real após publicar | idem |
| Lançar pedido já enviando para a 123log (marcado para quem pode enviar; a vendedora depende do envio automático) | ✅ regras · ⏳ tela a conferir após publicar | idem |
| "Valor combinado" no lançamento (o servidor acha o desconto) e kit enviado pela oferta do produto com a quantidade certa | ✅ | idem |
| Pagamento do cliente vindo da 123log | ⛔ a API não informa; baixa manual | INTEGRATIONS.md |
| Vendedora confirma o pedido, mas o botão de enviar é de quem cuida de pedidos ou logística | ✅ | idem |
| Telas conferidas no navegador | 🟡 | conexão conferida; as demais após publicar |

## Celular e computador: revisão de todas as telas (21/12/2026) — ✅ código e testes · 🟡 publicar
Todas as 63 telas foram abertas num celular (375 px) e num computador (1280 px), com a organização de demonstração num banco local, medindo o que passava da largura e fotografando cada tela.
| Item | Estado | Evidência |
|---|---|---|
| Nenhuma tela mais larga que o celular (antes: Equipe, Relatórios, Tempo real, Estoque, Despesas, Configurações, Integrações, Tráfego, TV) | ✅ medido de novo após a correção | itens de grade e cartões podem encolher (`.app-main .grid > *`, `.card`) |
| Tabelas no celular viram cartões "Coluna: valor" (todas as `.table` e as do tráfego) | ✅ conferido no navegador | `components/ui/table-labels.tsx` + `globals.css`; classe `table-grid` mantém a grade se alguma tabela precisar |
| Nina no celular: botão pequeno (só o rosto), aviso cabe na tela e não cobre a página; espaço no fim da página para o botão | ✅ | `components/claudia.tsx`, `app/(app)/layout.tsx` |
| Menus de seção (Financeiro, Marketing, Automações, Equipe) e filtros em abas quebram linha: todas as opções à vista; Automações não corta mais no computador | ✅ | `nav.tabs` em `globals.css` |
| Tarefas: título em linha inteira, botões abaixo no celular; Relatórios: indicadores em 2/3/4 colunas (antes 7 espremidas no computador); modo TV no celular | ✅ | |
| Pedidos: sem a coluna "Abrir" (a linha toda abre); valores em dinheiro não quebram linha nas tabelas | ✅ | |
| Telas com o banco real (Clarissa, pedidos reais) não conferidas pelo agente no celular | 🟡 | a revisão usou a demonstração local |
| Gráficos (painel da vendedora, Tráfego, Início, Relatórios): leitura ao tocar mostra o valor inteiro (valor não quebra nem encolhe; a caixa cresce com o número) | ✅ código · 🟡 conferir num iPhone após publicar | `vendedor/charts.tsx` |

## Mais vendidos por kit (21/12/2026) — ✅ código e testes · ✅ migration `20261221001300_top_kits` aplicada em produção (21/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Item com o produto na quantidade exata de um kit de um produto só (ex.: "UROVIX - VENDA DIRETA" × 4 vindo da 123log) conta como esse kit nos Mais vendidos do painel da vendedora e da visão geral, e no nome do kit dos relatórios | ✅ | `private.item_kit_match`; `seller-dashboard.test.ts` · ensaio com os dados reais (desfeito): Kit 4 frascos 6 vendas, Kit 6 frascos 5 vendas |

## Placar do meio-dia e das 18h (21/12/2026) — ✅ código e testes · ✅ migration `20261221001400_daily_pulse` aplicada em produção (21/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Às 12h e às 18h (fuso da empresa), notificação divertida com o faturamento do dia: gestão recebe o da empresa (com a meta do dia, se houver); vendedora recebe o próprio, pelo nome | ✅ | `public.daily_pulse_check` (rotina de cada minuto); `tests/integration/daily-pulse.test.ts` · ensaio com os dados reais (desfeito) |
| Tom pelo resultado: meta batida, bom ritmo (meta: 40% ao meio-dia, 75% às 18h; sem meta: igual ou acima de ontem na mesma hora), ritmo fraco, placar zerado; frase muda com o dia | ✅ | idem |
| Uma vez por horário e só nos primeiros 30 minutos (rotina parada não manda aviso velho); demonstração não recebe | ✅ | idem |
| Vai para o sino e para o celular (Web Push e Pushcut) como as outras notificações | ✅ código · 🟡 chegada no celular a conferir | `pushConsumer` |

## Escolher as campanhas que contam (21/12/2026) — ✅ código e testes · ✅ migration `20261221001500_ads_choose_campaigns` aplicada em produção (21/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Tráfego › Conexões › "Escolher campanhas", por conta: todas, ou só as marcadas; campanha nova não entra sozinha quando há escolha | ✅ conferido no navegador (celular, banco local) | `public.ad_campaigns_choose`; `ads-view.test.ts` |
| O filtro vale em todos os relatórios (Tráfego, Tracking, Início, painel da vendedora, lucro): `ad_platform_daily` e `ad_platform_ad_daily` são visões só com as campanhas que contam; os números de todas ficam em `*_all` e voltam ao trocar a escolha | ✅ | idem · ensaio desfeito com os dados reais (R$ 22.861,28 → R$ 3.370,69 com uma campanha) |
| Atalhos entre as duas telas: Conexões (quais contam) ↔ Campanhas (de qual vendedora é) | ✅ código | |

## Criativo no pedido e envio manual da venda ao Facebook (21/12/2026) — ✅ código e testes · ✅ migration `20261221001600_creative_choice_manual_capi` aplicada em produção (21/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Criativo escolhido em lista no lançamento da vendedora, no rascunho e na tela do pedido; só anúncios das campanhas que contam e criativos com código | ✅ | `public.order_creatives`, `public.order_set_creative`; `order-creative.test.ts` |
| A venda conta no criativo escolhido nos relatórios por anúncio (Tráfego e Tracking); sem escolha, vale o anúncio da conversa | ✅ | `public.traffic_ads`; idem |
| Tráfego › Conexões › "Enviar vendas ao Facebook": número do conjunto de dados + código de acesso (Vault) | 🟡 falta o código de acesso real | `private.meta_datasets` |
| Pedido confirmado › cartão "Facebook": valor editável, um envio por pedido, até 7 dias, resultado na tela (só gestão) | 🟡 nunca enviado de verdade | `public.capi_manual_start`; `meta-capi.test.ts`, `order-creative.test.ts` |
| O envio automático (WhatsApp oficial) e o manual nunca enviam a mesma venda | ✅ | `order-creative.test.ts` |
| Política de Privacidade descreve o envio (telefone só como SHA-256) | ✅ código | `/privacidade` |

## Valor da venda separado da taxa do cartão (21/12/2026) — ✅ código e testes · ✅ migration `20261221001700_sale_value_card_fee` aplicada em produção (21/12/2026, autorizado) · ✅ telas publicadas (autorizado)
| Item | Estado | Evidência |
|---|---|---|
| 4 frascos R$ 488 e 6 frascos R$ 688 (preço do kit cadastrado); o que passa disso é taxa do parcelamento, só anotada no pedido | ✅ | `orders.card_fee_cents`, `public.order_settle_value`, gatilho `orders_split_card_fee`; `sale-value.test.ts` |
| Pedidos já feitos corrigidos (#937, #942, #943, #944, #947, #948), com o valor de antes guardado | ✅ conferido em produção | `order_value_changes` |
| Alterar valor na página do pedido, com motivo | ✅ testado no banco · 🟡 envio pela tela a conferir em produção | `public.order_change_value`; `sale-value.test.ts` |
| Metas, a receber, relatórios, DRE e comissão usam só o valor da venda | ✅ | `sale-value.test.ts` |

## Fretes da 123log e aviso de pedido sem rastreio (22/12/2026) — ✅ código e testes · ✅ migration `20261221001800_missing_tracking_notice` aplicada em produção (22/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| "Trazer os fretes do relatório da 123log" lê a tabela como ela sai do painel de verdade | ✅ conferido com o relatório real | `freight-report.test.ts` |
| Pedido confirmado sem código de rastreio no 2º dia útil: aviso à gestão e a quem vendeu, uma vez, das 9h às 20h | ✅ | `public.tracking_watch`; `tracking-watch.test.ts` |
| Frete chegar sozinho | ❌ a API da 123log não informa (documentação relida em 22/12/2026) | INTEGRATIONS.md |

## Logística da 123log nos custos (21/12/2026) — ✅ código e testes · ✅ migration `20261221001900_handling_cost` aplicada em produção (autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Logística por pedido, lida junto com o frete no relatório da 123log e somada em Custos e lucro, por kit, pedido, dia e vendedora, DRE, lucro por anúncio e CSV | ✅ | `profit-report.test.ts`, `freight-report.test.ts` |

## Valor exato por produto e kit (22/12/2026) — ✅ código e testes · ✅ migration `20261222000100_item_net_value` aplicada em produção (autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Mais vendidos (visão geral e painel da vendedora), relatório completo, vendas por produto e estoque somam a parte exata de cada item no pedido, com desconto e sem centavo de arredondamento | ✅ conferido em produção | `private.item_net`; `sale-value.test.ts` |

## Criativo automático da vendedora (22/12/2026) — ✅ código e testes · ✅ migration `20261222000200_seller_default_creative` aplicada em produção (autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Lançar pedido já vem com o criativo quando só existe um nas campanhas ligadas à vendedora; pedido de fora entra ao ganhar vendedora | ✅ | `private.seller_creative`, gatilhos `orders_seller_creative_*`; `order-creative.test.ts` |
| Troca de campanha (28/12/2026): com campanha ativa ligada a ela, só valem os anúncios das ativas; todas pausadas, a regra de antes | ✅ código e testes | `20261228000100_seller_creative_active`; `order-creative.test.ts` |

## Frustração esperada, devolvido e roubado (22/12/2026) — ✅ código e testes · ✅ migration `20261222000300_losses_and_restock` aplicada em produção (22/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Da venda ao lucro com frustração esperada (10% ao abrir), que muda custo e lucro na hora, também nos números do topo | ✅ testado no navegador (fora do site) | `forecast.test.ts`, `components/reports/forecast.tsx` |
| Devolvido perde frete e logística; roubado perde também o produto; quadro "Prejuízo com entregas" e selo na lista por pedido | ✅ | `losses.test.ts` |
| Produto volta ao estoque na devolução, uma vez só; produto guardado na 123log segue o saldo de lá | ✅ | `private.restock_order`; idem |
| 123log avisa roubo, furto ou extravio: pedido marcado sozinho | 🟡 textos reais ainda não vistos | `shipmentTarget` |

## Versão para celular: 5 abas e tema claro/escuro (25/12/2026)

| Item | Situação | Onde |
|---|---|---|
| Barra de abas até 1023 px (Início, Vendas, Entregas, Resultados, Menu), montada do mesmo menu do computador e das mesmas permissões; aba com uma tela só vai para Menu (vendedora: Início, Vendas, Menu) | ✅ `mobile-menu.test.ts`: toda tela tem um lugar, e nenhum cargo ganha ou perde tela | `packages/shared/src/menu.ts` (`mobileNav`, `mobilePlace`), `components/ui/mobile-nav.tsx` |
| Tela Menu (`/menu`): busca, aparência, organização, trocar de perfil e sair | ✅ | `app/(app)/menu/page.tsx` |
| Tema claro, escuro ou automático, por aparelho (cookie `nutra_theme`; sem escolha, claro). As cores de texto, fundo e linha são variáveis; login, TV e páginas legais não mudam | ✅ | `theme-colors.ts`, `components/ui/theme-css.tsx`, `lib/theme.ts` |
| Topos próprios do celular: Início, Pedidos, Rastreamento, Custos e lucro (rosca), Financeiro e painel da vendedora. O restante de cada tela continua abaixo | ✅ | `components/home/mobile-home.tsx`, `components/orders/order-cards.tsx`, `components/reports/forecast.tsx` |

Tela nova no `MENU` precisa entrar também em `TABS`/`GROUPS` de `menu.ts` (o teste acusa). Cor nova: usar a paleta com classe; cor fixa em hexadecimal não acompanha o tema escuro.
Ainda não conferido em aparelho físico nem no app instalado (barra de status do iPhone).

## ZiveChatz: conversas da vendedora no Nutra, só para leitura (28/12/2026) — ✅ código e testes · ✅ conectado à conta real (1.172 conversas desde 14/12, 25 de 25 pedidos ligados)
| Item | Estado | Evidência |
|---|---|---|
| Conexão pela chave manual (o login pela tela deles está pronto, mas a ZiveChatz recusa o endereço do Nutra), escolha do número, da vendedora e da data; acesso no Vault | ✅ | `zivechatz.test.ts`, `/api/oauth/zivechatz` |
| Leitura a cada minuto com limite por rodada, histórico aos poucos, sem repetir mensagem; renova sozinho e avisa quando precisa entrar de novo | ✅ | idem, `lib/zive-core.ts` |
| Conversas em Atendimentos (caixa ZiveChatz), ligadas ao cliente e ao pedido por DDD + 8 últimos números; cada vendedora vê só as dela | ✅ | idem |
| Fotos e áudios | 🟡 só a indicação, sem o arquivo | `parseMessages` |

## Visual Aurora em todo o Nutra (28/12/2026) — ✅ código e testes

| Item | Situação | Onde |
|---|---|---|
| Luzes verdes em degradê que se movem devagar nas faixas escuras, no menu lateral, no fundo das telas e na TV; cartões, botões e abas com degradê discreto | ✅ | `globals.css` (bloco AURORA: `.glow`, `.m-hero`, `.card-dark`) |
| Início no computador ganhou o destaque que só existia no celular (vendido, a caminho, lucro previsto) | ✅ | `components/home/mobile-home.tsx` |
| Linha de vendas que se desenha, números que contam até o valor real | ✅ o valor final é sempre o do servidor | `mobile-home.tsx`, `ui/count-up.tsx` |
| "Venda nova!" quando entra pedido com o Início aberto (atualização de 60 s) | ✅ conferido com pedido em ambiente de teste | `components/home/new-sale.tsx` |
| "Reduzir movimento" do aparelho desliga tudo | ✅ | `globals.css` |
| React #418 intermitente (já existia) | ✅ corrigido em seguida (ver a seção "Erro React #418") | `react-hydration-fix.cjs` |

Conversas da ZiveChatz deixaram de somar em "Conversas iniciadas" e no Tracking: a Meta já conta as mesmas (`20261228000300_zive_not_ad_conversations`, aplicada em produção em 28/12/2026).

## Erro React #418 ao abrir telas (28/12/2026) — ✅ código e testes · ✅ publicado (28/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Causa: defeito do React embutido no Next 15 (também no 15.5.31). Quando um filho de um elemento HTML chega no meio da leitura da tela, o React refaz o elemento sem voltar o ponteiro do HTML; a tela era redesenhada e as animações repetiam | ✅ confirmado: os 42 erros de 374 aberturas tiveram essa repetição; das 299 aberturas sem ela, nenhuma teve erro | `replaySuspendedUnitOfWork` |
| Correção: o trecho oficial do React 19.3 (Next 16) entra no build; versão desconhecida do React para o build | ✅ 6 abas por 50 s, dados de teste: antes 46 erros em 442 aberturas, depois 0 em 523; junto com o Aurora, 0 em 371 | `apps/web/react-hydration-fix.cjs`, `next.config.ts`, `tests/e2e/hydration.spec.ts` |

Ao atualizar para o Next 16, apagar o arquivo da correção, a regra em `next.config.ts` e o teste.

## Vendas confirmadas vão sozinhas ao Facebook (28/12/2026) — ✅ código e testes · ✅ migration `20261228000600_capi_auto_sales` aplicada em produção (28/12/2026, autorizado) · ✅ publicação autorizada (28/12/2026) · 🟡 falta o código de acesso da Meta
| Item | Estado | Evidência |
|---|---|---|
| Causa: só ia sozinha a venda com clique do anúncio pelo WhatsApp oficial; as conversas da ZiveChatz não trazem o clique (0 de 1.300) e nenhum conjunto de dados estava ligado. Nenhuma venda foi enviada até hoje | ✅ | consulta em produção, só leitura |
| Venda confirmada dos últimos 7 dias, com telefone, vai a cada minuto pelo conjunto de dados; uma vez por pedido, com o valor do pedido; falha espera e tenta até 8 vezes; código trocado tenta logo | ✅ | `public.capi_sale_targets`, `sendConfirmedSales`; `order-creative.test.ts` |
| Pedido › cartão "Facebook": mostra que vai sozinha e permite adiantar ou trocar o valor antes | ✅ código | `pedidos/[id]/facebook.tsx` |
| Envio real aceito pela Meta | 🟡 | falta o código de acesso do conjunto de dados da conta TINEN GERACOES |

## Ajustes de visualização no celular (28/12/2026) — ✅ código · ✅ publicado (28/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Editor de fluxo: desenho em cima e painel do bloco embaixo (antes sobravam 18 px para o desenho); Testar e Publicar cabem na tela; biblioteca de blocos começa fechada | ✅ | `components/flows/editor.tsx` |
| Editor de funil: nome inteiro, quadro abre em tamanho de leitura (70%) e acompanha o tema escuro | ✅ | `components/funnels/board-view.tsx`, `editor.tsx` |
| Gráficos Evolução, Investido × faturado e Vendas por hora (TV) desenhados na largura real da tela | ✅ | `components/ui/use-chart-width.ts`, `app/tv/page.tsx` |
| Fileiras que rolam para o lado mostram a opção escolhida; dentro de cartão respeitam a margem | ✅ | `components/ui/scroll-active.tsx`, `globals.css` |
| Mapa: filtros, Globo/Brasil, dica e créditos sem um cobrir o outro | ✅ | `components/map/sales-map-view.tsx` |
| Novo pedido, Editar produto e Fazer contagem: campos inteiros e com nome | ✅ | `pedidos/novo/builder.tsx`, `produtos/page.tsx`, `estoque` |
| Financeiro: menu antes da busca em Frustrados e Conciliação, e presente em Notas fiscais (vale também no computador) | ✅ | `app/(app)/financeiro` |
| Campos sem zoom automático do iPhone, áreas de toque maiores, valores em R$ sem quebrar, um só botão de voltar no detalhe | ✅ | `globals.css` e telas |
| Valores inteiros na Equipe (320 a 768 px) e no Modo TV (320 e 1280 px, onde "Vendido hoje" era cortado) | ✅ | `equipe/page.tsx`, `app/tv/page.tsx` |
| Checagens: lint, tipos, build, 400 testes e 10 testes de navegador (estes rodam sem login e não abrem as telas internas) | ✅ | 28/12/2026 |
| Conferência: 82 telas com dados de teste em 390, 360, 320 e 768 px, claro (todas as larguras) e escuro (390 px); telas mexidas também em 1280 px | ✅ | navegador emulando celular; **não testado em iPhone ou Android de verdade**; mapa sem vendas localizadas nos dados de teste |

## Barra lateral por setores (28/12/2026) — ✅ código e testes · ✅ publicado (28/12/2026, autorizado)
| Item | Estado | Evidência |
|---|---|---|
| Computador: um item por setor (Início, Vendas, Entregas, Marketing, Financeiro, Equipe, Configurações, Notificações); as telas abrem dentro da barra, um setor de cada vez. Formato escolhido pelo usuário | ✅ | `SECTORS` e `desktopNav` em `packages/shared/src/menu.ts`; `sidebar-nav.tsx` |
| Setor com uma tela só vira link direto (vendedor: Início, Vendas, Produtos e kits, Comissões, Notificações) | ✅ | `tests/unit/desktop-menu.test.ts` |
| Nenhum cargo ganha nem perde tela; permissões e menu do celular sem mudança | ✅ | `desktop-menu.test.ts` (todos os cargos), `mobile-menu.test.ts` |
| O setor da tela aberta fica destacado mesmo recolhido; páginas de detalhe acendem a tela de origem; Notificações e o contador ficam fora da parte que rola | ✅ | aberto no navegador como proprietário (40 endereços) e vendedor (8), claro e escuro, com dados de teste |

## Em atendimento, em tempo real (28/12/2026) — ✅ publicado em 28/12/2026

| Item | Situação | Onde |
|---|---|---|
| Marca “Em atendimento”: saiu a última mensagem do funil da ZiveChatz e, depois dela, a atendente escreveu ou mandou áudio | ✅ | `20261228000400_zive_attending`; `zivechatz.test.ts` |
| Sai quando o pedido é confirmado ou após 24 h sem mensagem | ✅ | `packages/domain/src/conversations.ts` (`STAGE`, `attendingNow`) |
| Painel no Tempo real, filtro e selo em Atendimentos | ✅ | `components/journey/attending.tsx` |
| Texto da última mensagem do funil é editável em Integrações › ZiveChatz | ✅ | `components/zive-panel.tsx` |
| A ZiveChatz não diz se quem escreveu foi robô ou pessoa: a regra usa o texto do funil; se ele mudar lá, precisa mudar aqui | 🟡 limite conhecido | `INTEGRATIONS.md` |
| Atraso de até cerca de 1 min (leitura por minuto) | 🟡 limite conhecido | — |

## Computador no estilo do celular e Funil de vendas (28/12/2026) — ✅ código e testes · ✅ publicação autorizada em 28/12/2026

| Item | Situação | Onde |
|---|---|---|
| Início do computador refeito: vendas em destaque, lucro previsto, a caminho, "Precisa de você", funil resumido e quatro números. Visual aprovado pelo usuário na prévia | ✅ | `components/home/desktop-home.tsx`; prévia em `docs/previas/` |
| Tela Funil de vendas: sete etapas do anúncio ao pagamento, maior gargalo com estimativa de pedidos, semanas, onde estão os pedidos e campanhas | ✅ | `/funil`; `packages/shared/src/sales-funnel.ts`; `sales-funnel.test.ts` (unitário e Postgres) |
| Só conta como perda quem já teve resposta; gargalo exige amostra mínima e queda além do acaso; compara com o período anterior de mesmo tamanho | ✅ | `tests/unit/sales-funnel.test.ts` |
| Cargo Marketing vê os totais sem abrir a lista de pedidos; vendedor não acessa | ✅ | `20261228000500_sales_funnel.sql` (só cria uma função de leitura) |
| Cartões sem borda, pílulas e item ativo em verde-lima em todas as telas do computador; Nina no pé da barra lateral | ✅ | `globals.css`, `layout.tsx`, `claudia.tsx` |
| Celular: Funil em Resultados; a aba "Funil" de Vendas passou a se chamar CRM | ✅ | `packages/shared/src/menu.ts` |
| Migration `20261228000500` em produção | ✅ aplicada em 28/12/2026 antes das telas; conferida com os dados reais (28 pedidos de dezembro, soma das situações igual ao total; sem acesso anônimo) | — |
| Os dados de anúncio começam em 15/12/2026: até haver dois períodos completos, a comparação das etapas de anúncio fica limitada | 🟡 limite dos dados | — |
| Etapas de anúncio contam só os anúncios; pedidos contam todas as origens | 🟡 limite conhecido, avisado na tela | — |

## Fluxo ao vivo refeito e espera de quem termina o funil (28/12/2026) — ✅ publicado em 28/12/2026

| Item | Situação | Onde |
|---|---|---|
| Regra da espera: terminou o funil e ninguém atendeu = esperando, tenha a pessoa escrito ou não; o tempo conta da última mensagem do funil. Antes, quem não escrevia ficava fora da conta | ✅ | `20261228000700_live_flow` (`private.zive_stage`, regra única), `zivechatz.test.ts` |
| Visual em células vivas, todas em verde (quanto mais gente, mais aceso): cada etapa é uma célula, cada ponto é uma pessoa ou um pedido (até 400 por célula), e quem muda de etapa viaja pela corrente. Para quando sai da tela e fica imóvel para quem pede menos movimento no aparelho | ✅ | `components/journey/flow-cells.ts`, `flow-cells.test.ts` |
| Fluxo ao vivo no topo do Tempo real, com nove etapas: chamaram, no funil, sem atendimento, em atendimento, compraram, esperando envio, a caminho, entregues, pagos. As conversas da ZiveChatz agora entram na conta | ✅ | `components/journey/live-flow.tsx`, `public.flow_snapshot` |
| Saíram do fluxo: tarefas, clientes novos, negociação, ganhos e rascunhos (sem uso na operação) | ✅ | idem |
| Velocidade do dia: atendidos, espera típica (mediana) e atendidos em até 1 minuto | ✅ | `flow_snapshot.speed` |
| Quem espera aparece também no "Atendimento urgente" do painel da vendedora e na caixa "Sem atendimento" | ✅ | `packages/domain/src/seller-panel.ts`, `/atendimentos?caixa=waiting` |
| Migration `20261228000700` em produção | ✅ aplicada em 28/12/2026 antes das telas; conferida com os totais reais (70 esperando, 122 em atendimento) | — |
| A ZiveChatz é lida de minuto em minuto: a espera pode aparecer com até cerca de 1 min de atraso | 🟡 limite conhecido | — |
| Depois de 24 h sem mensagem a pessoa sai da lista, mesmo sem atendimento | 🟡 regra atual | `private.zive_stage` |

## Visão geral no visual novo — ✅ publicada em 28/12/2026

| Item | Situação | Onde |
|---|---|---|
| Vendas do período em destaque, com barras por dia, semana ou mês e o melhor aceso; em um dia só, os últimos 14 dias | ✅ | `components/home/overview.tsx`, `visao-geral/page.tsx` |
| “Onde está o dinheiro destas vendas”: cada real vendido pela situação do pedido (mesma conta do Funil; aparece para quem vê relatórios) | ✅ | `salesFunnelReport` |
| Entregas em bloquinhos, mais vendidos, quem vendeu e o que está em aberto; links só para o que a pessoa pode abrir | ✅ | `components/home/overview.tsx` |

## Mapa de vendas: Brasil em destaque — ✅ publicado em 28/12/2026

| Item | Situação | Onde |
|---|---|---|
| Brasil mais claro que o resto do mundo, com contorno; de perto a pintura some e ficam as ruas | ✅ | `components/map/sales-map-gl.tsx` |
| Estado que já teve venda (qualquer data) em outra cor, com legenda | ✅ | `20261228000900_sales_states`, `salesStates` |
| País de fora acende sozinho quando uma venda cai nele | ✅ regra e teste · 🟡 o cadastro e a busca de endereço de hoje só atendem o Brasil | `lib/geo-shape.ts` |
| Contornos: Natural Earth (domínio público), 1:50 mi no Brasil e vizinhos, 1:110 mi no resto | ✅ | `components/map/brasil.json`, `paises.json` |

## Tela da atendente: cobrança primeiro e atendimentos — ✅ publicada em 29/12/2026

| Item | Situação | Onde |
|---|---|---|
| “Cobre primeiro” no topo: pedidos dela entregues e não pagos, na ordem de chegada, com valor, conversa e WhatsApp | ✅ | `toCollect` (`packages/domain/src/seller-panel.ts`), `components/home/collect.tsx` |
| Situação do contato tirada da conversa (sem mensagem desde a chegada, última mensagem, cliente escreveu) | ✅ · 🟡 mostra que houve mensagem, não que foi cobrança | idem |
| Sem atendimento e Em atendimento na tela dela, só com as conversas dela | ✅ | `attendingNow(…, of)`, `vendedor/page.tsx` |
| Gestor vê a tela de cada vendedora em “Ver painel de” | ✅ exige `team.read` | idem |

## Avisos no WhatsApp da equipe (29/12/2026) — ✅ código e testes · ✅ publicado em 29/12/2026
| Item | Situação | Onde |
|---|---|---|
| Quem recebe cada aviso, com hora ou espera, e confirmação de que a pessoa concordou | ✅ | `/admin/integracoes/avisos`, `packages/domain/src/wa-alerts.ts` |
| Resumo do dia, cobranças do dia, pedido chegou e cliente sem atendimento, com as permissões de quem recebe | ✅ testado com Meta de imitação | `apps/web/lib/avisos-core.ts`, `/api/cron/avisos-tick` |
| Envio real | ❌ falta: textos aprovados (enviados em 29/12/2026), cartão e escolher quem recebe | — |
| Editar os textos e criar avisos novos; o texto aprovado continua saindo até a Meta aprovar o novo | ✅ código e testes · ❌ não publicado | `wa_alert_texts` (migration `20261229000300`), `avisos/text-editor.tsx` |
| Migration `20261229000200_wa_alerts.sql` | ✅ aplicada em 29/12/2026 | `supabase/migrations` |
