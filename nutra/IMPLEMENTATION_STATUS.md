# Status de implementação — Nutra

Atualizado em 2026-12-02. Legenda: ✅ feito e testado · 🟡 feito, falta validar com credenciais reais · ⏳ não iniciado.

## Fase 1 · Fundação — ✅ código e testes / 🟡 sem ambiente real
| Item | Estado | Evidência |
|---|---|---|
| Decisão de arquitetura (projeto Vercel separado, basePath `/nutra`) | ✅ | ARCHITECTURE.md (ADR-001) |
| Monorepo (apps/web, apps/worker, packages/*) | ✅ | `npm run build` |
| Migrations (fundação, semente RBAC gerada, monitoramento) | ✅ local · 🟡 Supabase | aplicadas em Postgres 17 efêmero a cada `npm test` |
| Auth (Supabase, Server Actions, cookies httpOnly, revalidação `getUser`) | 🟡 | build ok; **não testado contra um Supabase real** (sem credenciais) |
| Organizações, operações, troca de organização | ✅ domínio · 🟡 UI | testes de integração |
| 10 cargos, RBAC no backend + RLS, anti-escalonamento, último proprietário | ✅ | `tests/integration/foundation.test.ts` |
| Menu por permissão (módulos futuros desabilitados com a fase) | ✅ | `tests/unit/rbac.test.ts` |
| Auditoria imutável com cadeia de hash e verificação | ✅ | testes de imutabilidade e de adulteração |
| Outbox transacional, relay concorrente, consumidores idempotentes, DLQ | ✅ | `tests/integration/outbox.test.ts` (com Redis real local) |
| Worker com heartbeat | 🟡 | roda localmente; sem host de produção |
| Telas: Início, Permissões, Auditoria, Integrações, Configurações, Monitoramento | 🟡 | renderização autenticada depende de Supabase |
| E2E Playwright | ✅ parcial | fluxo "Aguardando credenciais", cabeçalhos, basePath. **Fluxos logados aguardam Supabase.** |
| Deploy | ⏳ | aguardando autorização e credenciais |

## Integrações
| Provedor | Estado |
|---|---|
| Supabase (Auth + Postgres) | Aguardando credenciais |
| Redis (BullMQ) | Aguardando credenciais (o Upstash do site é REST/KV; BullMQ precisa de TCP `rediss://`) |
| WhatsApp Cloud API | Aguardando credenciais · Fase 3 |
| Paylog | Aguardando credenciais · Fase 5 · documentação oficial lida (INTEGRATIONS.md) |
| Meta Ads / Google Ads | Aguardando credenciais · Fase 6 |
| Emissor de NF | Provedor não definido · Fase 7 |
| IA | Aguardando credenciais · Fase 10 |

## Fases 2–10
⏳ Não iniciadas. Escopo em PROJECT_PLAN.md; tabelas previstas em DATABASE_SCHEMA.md; regras em BUSINESS_RULES.md.

## Pendências conhecidas da Fase 1
- Convite por e-mail de quem ainda não tem conta (hoje: a pessoa cria a conta e o admin adiciona pelo e-mail). Requer service role key no servidor — decidir na Fase 2.
- Restrição de membro por operação existe no banco (`membership_operations`) mas ainda não tem tela.
- Recuperação de senha (Supabase envia o e-mail; falta a página de redefinição).
