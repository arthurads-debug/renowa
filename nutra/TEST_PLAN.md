# Plano de testes — Nutra

| Camada | Ferramenta | Onde | Roda sem credenciais? |
|---|---|---|---|
| Unidade | Vitest | `tests/unit` | Sim |
| Integração (banco real, RLS, gatilhos, outbox, BullMQ) | Vitest + Postgres 17 efêmero + redis-server local | `tests/integration` | Sim, se `initdb`/`pg_ctl` e `redis-server` estiverem instalados (senão os blocos são pulados e o relatório mostra "skipped") |
| E2E | Playwright (build de produção) | `tests/e2e` | Sim (cenário sem credenciais) |

Comandos: `npm test`, `npm run test:e2e`, `npm run lint`, `npm run typecheck`, `npm run build`, ou tudo com `npm run check`.

## Cobertura da Fase 1
- RBAC: 10 cargos, matriz consistente, TV sem PII, analista sem `.manage`, anti-escalonamento, semente SQL = código.
- Menu: filtragem por permissão, rotas únicas, só Fase 1 "disponível".
- Dinheiro/tempo: parse BRL, formatação, rateio sem perda, basis points com arredondamento bancário, dia de negócio em Belém.
- Banco (integração): catálogo banco × código; criação de org; isolamento entre orgs; RLS contra escrita direta; permissão no backend; anti-escalonamento; último proprietário (inclusive para o sistema); suspensão corta acesso; auditoria com ator/diff + outbox na mesma transação; imutabilidade; detecção de adulteração; CHECK de integração "conectada"; monitoramento sem PII.
- Eventos: rollback sem evento órfão; relay com falha + backoff; 4 relays concorrentes sem duplicar; consumidor exatamente-uma-vez com chamadas paralelas; falha no handler permite retry; BullMQ com Redis real — mesmo evento publicado 4× e worker reiniciado → efeito único.
- E2E: redirecionamento "Aguardando credenciais", cabeçalhos de segurança, nenhum segredo no HTML, nada fora do basePath.

## Lacunas honestas
- Fluxos logados (login, onboarding, telas administrativas) **não** têm E2E: exigem um Supabase Auth real. Quando houver projeto de staging, adicionar `tests/e2e/auth.spec.ts` com usuários de teste criados por seed apenas em staging.
- Sem teste de carga ainda (Fase 10).

## Fases seguintes
Cada fase adiciona: testes de máquina de estado (transições válidas/invalidas), contratos de webhook com payloads reais da documentação, idempotência sob repetição e reinício, e o E2E de 27 passos na Fase 10.
