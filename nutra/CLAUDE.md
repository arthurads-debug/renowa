# CLAUDE.md — Nutra

Instruções para agentes trabalhando em `Agency/nutra`. O usuário fala português do Brasil.

## Regras invioláveis
- Nada de botões/páginas que simulam funcionalidade. Módulo não implementado = item de menu desabilitado com a fase (`packages/shared/src/menu.ts`, `status: 'planned'`).
- Nada de dados fictícios fora de dev/teste identificado (testes usam `@teste.local` e Postgres efêmero). Única exceção, pedida pelo usuário: a organização de demonstração (`organizations.is_demo`, `private.seed_demo`), separada das reais, com faixa "Dados de demonstração" e botão para apagá-la. Desde 21/12/2026 o site não cria mais demonstrações (botão retirado a pedido do usuário). Nunca povoar organização real.
- Nada de `localStorage`/`sessionStorage` como banco (lint bloqueia). Nenhuma chave no frontend. Nenhum cálculo financeiro só no frontend (dinheiro em centavos, `packages/shared/src/money.ts`).
- Integração só "conectada" após teste real; sem credenciais = "Aguardando credenciais".
- **Sem deploy nem alteração em contas reais sem autorização explícita do usuário.** Push na `main` do repositório publica o site principal.
- Não ler APIs de terceiros de memória: ler a documentação oficial e registrar em INTEGRATIONS.md.

## Como trabalhar
- Node em `/opt/homebrew/bin` (`export PATH=/opt/homebrew/bin:$PATH`). Comandos na pasta `nutra/`.
- Antes de concluir: `npm run check` e `npm run test:e2e` verdes; atualizar `IMPLEMENTATION_STATUS.md` com honestidade.
- Permissões: editar `packages/shared/src/rbac.ts` e rodar `npx tsx scripts/gen-rbac.ts` (regenera a migration de semente; o teste compara).
- Mudança de banco = nova migration em `supabase/migrations` (nunca editar migration já aplicada em produção). Toda tabela de negócio: `organization_id`, RLS habilitado, política por permissão, gatilho de auditoria quando relevante.
- Serviços de domínio recebem `Tx` e chamam `requirePermission` antes de escrever; a UI usa `asCurrentUser` (RLS) e nunca `withService`.
- Efeitos entre módulos via eventos do outbox + consumidores idempotentes (`consumeOnce`), nunca chamada direta entre módulos.
- Timestamps em UTC; exibição com `formatDateTime` (America/Belem).
- Commits: `git -c user.name=arthurads-debug -c user.email=arthurads-debug@users.noreply.github.com commit ...`.
