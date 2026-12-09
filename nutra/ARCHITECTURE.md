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
- Publicado (autorizado): projeto Vercel `nutra`, no ar em `https://renowa-theta.vercel.app/nutra`; cada push na `main` publica.

**Consequências.** Limite de funções do site principal intacto; deploys independentes; o Nutra pode migrar para domínio próprio sem mudar código (só o rewrite).

## Monólito modular

```
nutra/
├─ apps/web             Next.js 15 (App Router, Server Actions, basePath /nutra)
│  ├─ app/(app)/<módulo>   uma pasta por item do menu (pedidos, atendimentos, financeiro…): page.tsx + actions.ts
│  ├─ app/api              webhooks (whatsapp, afterpay, paylog), cron (outbox, ads-sync), oauth, mídia de funil, notas
│  ├─ app/tv, login…       telas fora do menu (modo TV, autenticação, páginas legais)
│  ├─ components/<área>    componentes por área (funnels, traffic, map, journey, tv, three) + ui/ e brand/
│  └─ lib                  ligação com o mundo de fora: sessão (asCurrentUser), env, WhatsApp, anúncios, IA, push;
│                          arquivos *-core.ts guardam a parte testável (sem Next) de cada integração
├─ apps/worker          Relay do outbox → BullMQ, consumidores idempotentes, heartbeat
├─ packages/shared      RBAC (fonte única), menu, dinheiro em centavos, fuso America/Belem
├─ packages/validation  Schemas Zod de entrada, um arquivo por módulo (common.ts = ajudantes internos)
├─ packages/database    Pool pg, withUser (RLS) / withService, runner de migrations local
├─ packages/domain      Serviços de domínio, um arquivo por módulo (recebem Tx e chamam requirePermission)
├─ packages/events      Outbox, relay, consumeOnce, DLQ, barramento BullMQ, catálogo de eventos
├─ packages/integrations      Clientes HTTP de terceiros: WhatsApp Cloud API, Meta Ads, Google Ads, Meta CAPI, geocodificação
├─ packages/automation-engine Motor dos funis do WhatsApp (passos, esperas, respostas)
├─ packages/ui                (reservado) componentes compartilhados
├─ supabase/migrations  SQL versionado (aplicado com `supabase db push`; nunca editar uma já aplicada)
├─ supabase/local       camada de compatibilidade Supabase SÓ para Postgres local/testes
├─ scripts              gen-rbac (semente de permissões), migrate, papel do banco
└─ tests/{unit,integration,e2e}   Vitest (Postgres e Redis efêmeros) e Playwright
```

### Mapa por módulo
Onde mexer em cada parte do sistema. A tela fica em `apps/web/app/(app)/<rota>`; a regra, em `packages/domain/src/<arquivo>`; a validação, em `packages/validation/src/<arquivo>`.

| Módulo (menu) | Rotas | Domínio | Validação |
|---|---|---|---|
| Painel, visão geral, tempo real, relatórios | `/`, `/visao-geral`, `/tempo-real`, `/relatorios`, `/tv` | `dashboards.ts`, `executive.ts`, `journey.ts` | `commercial.ts` (períodos, relatórios) |
| Mapa de vendas | `/mapa` | `sales-map.ts` | — |
| Meu painel (vendedor) | `/vendedor` | `seller-panel.ts` | `commercial.ts` |
| Atendimentos | `/atendimentos` | `conversations.ts`, `whatsapp.ts` | `conversations.ts`, `whatsapp.ts` |
| Pedidos, clientes, produtos, CRM | `/pedidos`, `/clientes`, `/produtos`, `/crm` | `commercial.ts` | `commercial.ts` |
| Automações e funis do WhatsApp | `/automacoes` | `automations.ts`, `funnels.ts` + `packages/automation-engine` | `automations.ts`, `funnel.ts` |
| Tarefas e notificações | `/tarefas`, `/notificacoes` | `team.ts`, `push.ts` | `commercial.ts`, `notifications.ts` |
| Rastreamento, ocorrências, devoluções | `/rastreamento`, `/ocorrencias`, `/devolucoes` | `logistics.ts`, `afterpay.ts` | `logistics.ts` |
| Estoque | `/estoque` | `inventory.ts` | `inventory.ts` |
| Tráfego, contas de anúncio, tracking | `/trafego`, `/tracking` | `marketing.ts`, `ads.ts` | `marketing.ts` |
| Financeiro e DRE | `/financeiro` | `finance.ts` | `finance.ts` |
| Notas fiscais | `/financeiro/notas` | `invoices.ts`, `nfe.ts` | `invoices.ts` |
| Equipe, metas, comissões, premiações | `/equipe` | `commercial.ts`, `seller-panel.ts`, `team.ts` | `commercial.ts` |
| Assistente de IA (Nina) | `/claudia` | `claudia.ts`, `claudia-areas.ts`, `ai.ts` | `claudia.ts` |
| Configurações, permissões, auditoria, monitoramento, integrações | `/admin/*` | `organizations.ts`, `access.ts`, `audit.ts`, `monitoring.ts`, `integrations.ts` | `organizations.ts` |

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
| shadcn/ui, TanStack Query/Table, React Hook Form | Não usados: formulários nativos + Server Actions e componentes próprios em `components/ui` |
| XYFlow (React Flow) | Não usado: o editor de funis tem canvas próprio (`components/funnels/board-view.tsx`) |
| Supabase Storage / Realtime | Não usados: mídia dos funis fica no banco (`private.funnel_media_data`, até 4 MB); painéis ao vivo consultam `/api/ao-vivo` periodicamente |
