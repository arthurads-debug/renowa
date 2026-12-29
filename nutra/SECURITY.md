# Segurança — Nutra

## Princípios aplicados
1. **Nenhuma chave no frontend.** Auth via Server Actions; o navegador recebe apenas cookies httpOnly (`SameSite=Lax`, `Secure` em produção, `path=/nutra`). Lint proíbe `process.env` em componentes (`apps/web`), exceto `lib/` e actions de servidor; `lib/env.ts` e `lib/supabase.ts` importam `server-only`.
2. **Sessão revalidada no servidor** com `supabase.auth.getUser()` (consulta o Auth), nunca apenas decodificando o cookie.
3. **Dupla barreira de autorização:** serviço de domínio chama `private.has_permission` e o banco aplica RLS como papel `authenticated` com as claims do usuário. Testes cobrem escrita direta via SQL burlando o domínio.
4. **Anti-escalonamento** no banco (`guard_membership`): rank do cargo, proibição de alterar o próprio vínculo, último proprietário.
5. **Auditoria imutável:** sem políticas de escrita; gatilhos bloqueiam UPDATE/DELETE/TRUNCATE até para service_role; cadeia SHA-256 detecta adulteração por superusuário (`audit_verify_chain`, exibido em Administração › Auditoria).
6. **Outbox / filas** inacessíveis ao papel `authenticated` (sem grants nem políticas).
7. **Segredos de integração** nunca em `integration_connections` (só status e config não sensível). Tokens OAuth (Meta/Google Ads) no Supabase Vault (cifrados pelo Supabase), lidos só por função que exige `marketing.manage` ou o serviço; o `state` do OAuth é aleatório, de uso único, vale 15 min e fica no banco amarrado à organização, ao usuário e à plataforma.
8. **Webhooks** (Fases 3 e 5): verificação de assinatura sobre o corpo bruto com comparação em tempo constante, inbox idempotente, resposta 2xx rápida e processamento assíncrono.
9. **Cabeçalhos:** `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: same-origin`, HSTS, `Permissions-Policy`, `noindex`; sem `x-powered-by` (verificado em E2E).
10. **CSRF:** Server Actions do Next.js validam a origem; cookies `SameSite=Lax`.
11. **Mensagens de erro** ao usuário são genéricas (`lib/actions.ts`); detalhes só no log do servidor.
12. **Dados pessoais:** permissão própria `customers.pii`; cargos Analista e Painel TV não a têm; modo TV não exibirá PII (Fase 9).
13. **Sem `localStorage` como banco** (regra de lint).

14. **Guias de configuração:** as telas mostram só se cada variável está configurada ou falta, nunca o valor. O token de verificação do webhook do WhatsApp é derivado do App Secret (HMAC) e só aparece para quem administra integrações.
15. **WhatsApp e IA:** o token do WhatsApp e a chave da Anthropic ficam só na Vercel (servidor). A IA só lê a conversa quando uma pessoa com "Usar IA" clica; o resultado vira nota interna. A Anthropic recebe o texto da conversa (sem telefone) — informar o cliente na política de privacidade. **Cláudia:** quando alguém escreve para ela, o pedido e os dados que ela consulta (número, nome do cliente, valores, itens, estoque) vão para a Anthropic; ela consulta qualquer aba que a pessoa já veria na tela (visão geral, financeiro, equipe, comissões, auditoria…) e esses dados também vão para a Anthropic; age como a própria pessoa (mesmas permissões e RLS); só proprietário e administrador recebem as ações de alteração (os demais cargos só consultam, e uma proposta de alteração é barrada também no servidor); só altera dados depois do toque em "Confirmar" e registra "via Cláudia" no histórico do pedido. A conversa fica em `assistant_threads`, visível só para a própria pessoa.
16. **Paylog:** cada evento exige `X-Webhook-Signature` (HMAC-SHA256 com `PAYLOG_WEBHOOK_SECRET`); sem o segredo a rota responde 503; eventos repetidos são ignorados pela chave de idempotência.

17. **App de anúncios da plataforma:** a chave secreta digitada pelo administrador da plataforma vai direto para o servidor, é testada na plataforma e gravada no Supabase Vault; a tela só mostra ID, nome e data. Só quem está em `private.platform_admins` (inclusão só pelo banco) grava/remove; a chave só é lida pelo servidor agindo por uma empresa com permissão de marketing; o token do app nunca é guardado.

## Riscos e decisões em aberto
- `DATABASE_URL` usa o usuário dedicado `nutra_app` (não o `postgres`): só pode assumir `authenticated` e `service_role`; senha gerada localmente, enviada ao banco apenas como verificador SCRAM. Mitigação: só servidor; papel trocado em toda transação de usuário (`withUser`); `withService` restrito a worker/webhooks.
- O Postgres local de testes usa a camada `supabase/local/00_supabase_compat.sql` (nunca aplicar em produção).
- Política de senha mínima: 8 caracteres no formulário; configure também no Supabase (Auth › Policies) e ative confirmação de e-mail.
- Primeira senha (`public.set_first_password`): grava o hash bcrypt em `auth.users` por função do banco, sem service role key. Quem define a senha a conhece; por isso vale só para o proprietário de organização real e só antes do primeiro acesso (sem login, sem sessão, sem senha própria), nunca com a pessoa em outra organização real ou na equipe da plataforma. Se ela entrar depois em uma dessas, a senha é apagada uma vez e as sessões encerradas (exceção: organização que ela mesma abre); um token de acesso já emitido ainda vale na API do Supabase até expirar (padrão 1 hora), embora o site o recuse na hora. Risco aceito: até a pessoa trocar a senha, quem a definiu consegue entrar no lugar dela. Fica na auditoria (`memberships.first_password`) sem a senha.

## Relato de vulnerabilidades
Contato direto com o responsável técnico da Renowa.
