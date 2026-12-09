# Nutra — gestão operacional Pay After

Sistema de gestão para empresas que vendem pelo WhatsApp no modelo **Pay After** (o cliente paga depois de receber): atendimento, funis de automação, pedidos, entrega, financeiro, tráfego e equipe, com várias organizações isoladas no mesmo sistema. No ar em `https://renowa-theta.vercel.app/nutra`.

**Estado atual:** todos os módulos do menu estão implementados, testados e publicados. O que ainda depende de contas de terceiros (WhatsApp Cloud API, AfterPay, Focus NFe) está em [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md). Onde fica cada parte do código: [ARCHITECTURE.md](ARCHITECTURE.md#mapa-por-módulo).

## Começar
```bash
cd nutra
npm ci
npm run check        # lint + typecheck + Vitest (Postgres/Redis efêmeros) + build
npm run test:e2e     # Playwright
cp .env.example .env.local && npm run dev   # http://localhost:5300/nutra
npm run worker       # relay do outbox (requer DATABASE_URL e REDIS_URL)
```
Requisitos locais para os testes de integração: Postgres ≥15 (`initdb`, `pg_ctl`) e `redis-server` no PATH (Homebrew: `brew install postgresql@17 redis`).

## Documentos
[ARCHITECTURE](ARCHITECTURE.md) · [PROJECT_PLAN](PROJECT_PLAN.md) · [IMPLEMENTATION_STATUS](IMPLEMENTATION_STATUS.md) · [DATABASE_SCHEMA](DATABASE_SCHEMA.md) · [API_CONTRACTS](API_CONTRACTS.md) · [EVENT_CATALOG](EVENT_CATALOG.md) · [BUSINESS_RULES](BUSINESS_RULES.md) · [SECURITY](SECURITY.md) · [TEST_PLAN](TEST_PLAN.md) · [DEPLOYMENT](DEPLOYMENT.md) · [INTEGRATIONS](INTEGRATIONS.md) · [.env.example](.env.example)
