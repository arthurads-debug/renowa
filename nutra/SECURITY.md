# Segurança — Nutra

## Princípios aplicados
1. **Nenhuma chave no frontend.** Auth via Server Actions; o navegador recebe apenas cookies httpOnly (`SameSite=Lax`, `Secure` em produção, `path=/nutra`). Lint proíbe `process.env` em componentes (`apps/web`), exceto `lib/` e actions de servidor; `lib/env.ts` e `lib/supabase.ts` importam `server-only`.
2. **Sessão revalidada no servidor** com `supabase.auth.getUser()` (consulta o Auth), nunca apenas decodificando o cookie.
3. **Dupla barreira de autorização:** serviço de domínio chama `private.has_permission` e o banco aplica RLS como papel `authenticated` com as claims do usuário. Testes cobrem escrita direta via SQL burlando o domínio.
4. **Anti-escalonamento** no banco (`guard_membership`): rank do cargo, proibição de alterar o próprio vínculo, último proprietário.
5. **Auditoria imutável:** sem políticas de escrita; gatilhos bloqueiam UPDATE/DELETE/TRUNCATE até para service_role; cadeia SHA-256 detecta adulteração por superusuário (`audit_verify_chain`, exibido em Administração › Auditoria).
6. **Outbox / filas** inacessíveis ao papel `authenticated` (sem grants nem políticas).
7. **Segredos de integração** nunca em `integration_connections` (só status e config não sensível). Tokens OAuth (Meta/Google Ads) cifrados no servidor com `NUTRA_SECRETS_KEY` (AES-256-GCM, IV aleatório) e guardados em `private.ad_logins`, sem acesso de usuários; o `state` do OAuth é assinado (HMAC com chave derivada por HKDF), vale 15 min e é amarrado à organização, ao usuário e a um cookie HttpOnly de nonce.
8. **Webhooks** (Fases 3 e 5): verificação de assinatura sobre o corpo bruto com comparação em tempo constante, inbox idempotente, resposta 2xx rápida e processamento assíncrono.
9. **Cabeçalhos:** `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: same-origin`, HSTS, `Permissions-Policy`, `noindex`; sem `x-powered-by` (verificado em E2E).
10. **CSRF:** Server Actions do Next.js validam a origem; cookies `SameSite=Lax`.
11. **Mensagens de erro** ao usuário são genéricas (`lib/actions.ts`); detalhes só no log do servidor.
12. **Dados pessoais:** permissão própria `customers.pii`; cargos Analista e Painel TV não a têm; modo TV não exibirá PII (Fase 9).
13. **Sem `localStorage` como banco** (regra de lint).

## Riscos e decisões em aberto
- `DATABASE_URL` usa o usuário dedicado `nutra_app` (não o `postgres`): só pode assumir `authenticated` e `service_role`; senha gerada localmente, enviada ao banco apenas como verificador SCRAM. Mitigação: só servidor; papel trocado em toda transação de usuário (`withUser`); `withService` restrito a worker/webhooks.
- O Postgres local de testes usa a camada `supabase/local/00_supabase_compat.sql` (nunca aplicar em produção).
- Política de senha mínima: 8 caracteres no formulário; configure também no Supabase (Auth › Policies) e ative confirmação de e-mail.

## Relato de vulnerabilidades
Contato direto com o responsável técnico da Renowa.
