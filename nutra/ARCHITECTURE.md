# Arquitetura — Nutra

## Decisão: onde o `/nutra` vive (ADR-001, 2026-12-02)

**Contexto.** O site da Renowa (`/Users/arthurleite/Agency`) é HTML/JS estático na Vercel (plano Hobby, limite de 12 funções, um único `api/router.js`). O Nutra precisa de Next.js, Postgres com RLS, workers BullMQ de longa duração e webhooks.

**Opções avaliadas.**
1. *Pasta isolada servida pelo mesmo projeto Vercel* — exigiria trocar o projeto estático por um build Next.js, arriscando `/cliente`, `/admin` e `/priosafra`, e somaria funções ao limite de 12. Rejeitada.
2. *Projeto Vercel separado* com `basePath: '/nutra'`, código em `nutra/` neste repositório (monorepo npm workspaces) e um rewrite no `vercel.json` do site principal. **Escolhida.**

**Decisão.**
- Código em `Agency/nutra/`. O site principal ignora a pasta via `Agency/.vercelignore` (o código-fonte nunca é servido como estático).
- Projeto Vercel novo (`nutra`, Root Directory `nutra/apps/web`, framework Next.js) com `basePath: '/nutra'`.
- No site principal, quando autorizado: rewrite `{"source": "/nutra/:path*", "destination": "https://<projeto-nutra>.vercel.app/nutra/:path*"}` e `{"source": "/nutra", ...}`. Cookies ficam no mesmo domínio público (path `/nutra`).
- Workers (`apps/worker`) **não rodam na Vercel** (processos longos): rodam num host de containers (Railway/Fly/Render) com `DATABASE_URL` e `REDIS_URL`. Ver DEPLOYMENT.md.
- Nada disso foi publicado: deploy e criação do projeto Vercel aguardam autorização explícita.

**Consequências.** Limite de funções do site principal intacto; deploys independentes; o Nutra pode migrar para domínio próprio sem mudar código (só o rewrite).

## Monólito modular

```
nutra/
├─ apps/web            Next.js 15 (App Router, Server Actions, basePath /nutra)
├─ apps/worker         Relay do outbox → BullMQ, consumidores idempotentes, heartbeat
├─ packages/shared     RBAC (fonte única), menu, dinheiro em centavos, fuso America/Belem
├─ packages/validation Schemas Zod de entrada
├─ packages/database   Pool pg, withUser (RLS) / withService, runner de migrations local
├─ packages/domain     Serviços de domínio (organizações, membros, auditoria, integrações, monitoramento)
├─ packages/events     Outbox, relay, consumeOnce, DLQ, barramento BullMQ
├─ packages/integrations      (Fase 3+) clientes WhatsApp, Paylog, Meta, Google, NF, IA
├─ packages/automation-engine (Fase 4) motor de automações
├─ packages/ui                (reservado) componentes compartilhados
├─ supabase/migrations  SQL versionado (aplicado com `supabase db push`)
├─ supabase/local       camada de compatibilidade Supabase SÓ para Postgres local/testes
└─ tests/{unit,integration,e2e}
```

## Fluxo de uma requisição autenticada

1. `middleware.ts` renova a sessão Supabase (cookies httpOnly, path `/nutra`) e barra quem não está logado.
2. A página/ação chama `appContext()` → `supabase.auth.getUser()` **revalida o JWT no Auth** (nunca confia só no cookie).
3. Dados passam por `withUser(db, userId, fn)`: transação com `set local role authenticated` + `request.jwt.claims` — o mesmo mecanismo do PostgREST. **Toda política RLS vale.**
4. O serviço de domínio valida a entrada (Zod) e a permissão (`private.has_permission`) — **dupla barreira**: backend + RLS.
5. Gatilhos no banco gravam **auditoria** (ator = `auth.uid()`) e **evento no outbox** na mesma transação.
6. O worker publica o outbox no BullMQ (jobId determinístico) e consumidores processam com `processed_events` (exatamente-uma-vez por consumidor).

Não há chave nenhuma no navegador: Auth é feito por Server Actions; o navegador só recebe cookies httpOnly. (Realtime, na Fase 9, usará um token de curta duração emitido pelo servidor com escopo de canal.)

## Por que Postgres direto em vez de supabase-js para dados
- Transações reais (estado + auditoria + outbox atômicos).
- RLS continua valendo (papel `authenticated` por transação).
- Testável contra Postgres local com a mesma semântica (`supabase/local/00_supabase_compat.sql`).

## Decisões de stack já tomadas / adiadas
| Item da especificação | Situação |
|---|---|
| Next.js + React + TS + Tailwind | Em uso |
| Zod | Em uso |
| BullMQ + Redis (filas, DLQ, retries, idempotência) | Em uso no worker (DLQ em tabela `dead_letter_events`) |
| shadcn/ui, TanStack Query/Table, React Hook Form | Adiados para as fases de interface pesada (2+); a Fase 1 usa formulários nativos + Server Actions |
| XYFlow (React Flow) | Fase 4 (construtor de automações) |
| Supabase Storage / Realtime | Fases 3 e 9 |
