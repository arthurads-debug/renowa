# Status de implementação — Nutra

Atualizado em 2026-12-03. Legenda: ✅ feito e testado · 🟡 feito, falta validar com credenciais reais · ⏳ não iniciado.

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
| Deploy worker + Redis | ⏳ | sem host nem Redis TCP: eventos do outbox ficam pendentes em produção até isso existir |

## Integrações
| Provedor | Estado |
|---|---|
| Supabase (Auth + Postgres) | Projeto "Nutra" criado (org ads, sa-east-1, ref jxbcnwozlquawgiprsvs) com as 4 migrations aplicadas e advisors revisados; app local conectado pelo usuário de banco `nutra_app` (pooler de transação, São Paulo) |
| Redis (BullMQ) | Aguardando credenciais (o Upstash do site é REST/KV; BullMQ precisa de TCP `rediss://`) |
| WhatsApp Cloud API | Aguardando credenciais · Fase 3 |
| Paylog | Aguardando credenciais · Fase 5 · documentação oficial lida (INTEGRATIONS.md) |
| Meta Ads / Google Ads | Aguardando credenciais · Fase 6 |
| Emissor de NF | Provedor não definido · Fase 7 |
| IA | Aguardando credenciais · Fase 10 |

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
| Visão geral, Tempo real (atualiza a cada 15 s), modo TV (sem nomes de clientes; sem ranking para quem só tem `realtime.tv`), Relatórios por dia/vendedor/produto com exportação CSV | ✅ | idem; painéis são calculados ao vivo por funções do banco (não há tabela de snapshots) |
| Endurecimento: funções do schema `private` deixam de ser chamáveis por usuários (exceto as usadas pelas políticas) | ✅ | teste "funções internas não podem ser chamadas" |
| Telas de todos os itens acima, ligadas ao menu | ✅ build/typecheck · 🟡 não abertas logado no navegador | `pages-smoke.test.ts`: para cada um dos 10 cargos, cada item de menu visível executa as mesmas consultas da página sem erro. A área logada não foi aberta no navegador do agente (login é do usuário) |

## Fases 3–7 e 10
⏳ Não iniciadas — dependem de credenciais externas (WhatsApp, Paylog, Ads, emissor de NF, IA). Itens aparecem desabilitados no menu com a fase.

## Pendências da Fase 1
| Item | Estado | Evidência |
|---|---|---|
| Convite de quem ainda não tem conta | ✅ código, testes e migration `20261203000400_invitations` aplicada em produção (03/12/2026) | `invitations.test.ts`: convite pendente vira vínculo no primeiro login com o cargo do convite; quem já tem conta entra na hora; anti-escalonamento; convite cancelado não dá acesso; ninguém cria vínculo para si sem convite. O Nutra **não envia e-mail de convite** (exigiria service role key ou SMTP próprio): o administrador avisa a pessoa |
| Recuperação de senha | ✅ código · 🟡 envio real não testado pelo agente (mandaria e-mail a uma pessoa real) | `/recuperar-senha` → e-mail do Supabase → `/auth/callback` (PKCE ou token) → `/redefinir-senha`. Resposta igual exista ou não a conta; `next` só aceita caminho interno. O cadastro também passa a voltar logado pelo `/auth/callback`. Limitação do PKCE: o link deve ser aberto no mesmo navegador em que foi pedido |
| Restrição de membro por operação | ⏳ | a tabela `membership_operations` existe, mas pedidos, clientes e negócios ainda não têm operação; uma tela agora não teria efeito real. Decisão pendente com o usuário |
