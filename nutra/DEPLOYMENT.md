# Deploy — Nutra

> **Publicado em 2026-12-02** com autorização do usuário. Produção: `https://renowa-theta.vercel.app/nutra` (rewrite do site principal) → projeto Vercel `nutra` (`https://nutra-ashen.vercel.app/nutra`, time ads, região gru1). Um push para `main` publica **os dois** projetos: o site principal (que ignora `nutra/` pelo `.vercelignore` da raiz) e o Nutra (que usa o próprio `apps/web/.vercelignore`, por isso o da raiz não se aplica a ele). O worker **não** está publicado (passo 4).

## 1. Supabase
1. Criar projeto (região São Paulo). Auth › Providers: e-mail com confirmação; Auth › URL Configuration: Site URL `https://renowa-theta.vercel.app/nutra`.
2. Aplicar migrations: `supabase link --project-ref <ref>` e `supabase db push` (pasta `nutra/supabase/migrations`). **Não** aplicar `supabase/local/*`.
3. Copiar URL e chave publicável para as variáveis do passo 2.
4. Conexão do backend **sem usar a senha do `postgres`**: usuário dedicado `nutra_app` (LOGIN, NOINHERIT, membro de `authenticated` e `service_role`, para o `set role` por transação).
   `python3 scripts/app-db-role.py gen` gera a senha localmente e imprime só o verificador SCRAM-SHA-256; o `create role nutra_app ... password '<verificador>'` é executado no SQL do projeto;
   `python3 scripts/app-db-role.py test` testa os poolers de São Paulo e grava `DATABASE_URL` em `apps/web/.env.local` (a senha nunca é exibida). Em produção, copie essa `DATABASE_URL` para a Vercel.
   Estado em 2026-12-02: projeto `jxbcnwozlquawgiprsvs` (Nutra, org ads, sa-east-1) com migrations aplicadas e `nutra_app` criado.
   Auth › URL Configuration (2026-12-02, autorizado): Site URL `https://renowa-theta.vercel.app/nutra`; Redirect URLs `https://renowa-theta.vercel.app/nutra/**` e `http://localhost:5300/nutra/**` (dev).

## 2. Projeto Vercel separado
- Projeto `nutra` (`prj_kUqngtMLDTVpwEiqB3gYRCwyKrmO`) ligado a `arthurads-debug/renowa`, Root Directory `nutra/apps/web`, framework Next.js, Node 22, Install Command `cd ../.. && npm ci`, Build Command `next build`, "source files outside root directory" ligado, funções em `gru1`.
- `apps/web/.vercelignore` é obrigatório: sem ele a Vercel usa o `.vercelignore` da raiz, que remove `nutra/` e quebra o `npm ci` (erro `missing_lock_file`).
- Variáveis: `NUTRA_SUPABASE_URL` e `NUTRA_SUPABASE_ANON_KEY` (públicas), `DATABASE_URL` (tipo Sensitive, colada pelo usuário no painel; nunca passa pelo agente).
- Ignored Build Step: `git diff --quiet HEAD^ HEAD -- ../..` (a partir de `nutra/apps/web`; só builda quando `nutra/` muda).

## 3. Rewrite no site principal (`Agency/vercel.json`)
```json
{ "source": "/nutra", "destination": "https://nutra-ashen.vercel.app/nutra" },
{ "source": "/nutra/:path*", "destination": "https://nutra-ashen.vercel.app/nutra/:path*" }
```
Conferir depois que `/cliente`, `/admin` e `/priosafra` continuam respondendo.

## 4. Worker
Host de containers (Railway, Fly.io ou Render), comando `npm ci && npm run worker` na pasta `nutra`, variáveis `DATABASE_URL` e `REDIS_URL` (Redis TCP; Upstash Redis com `rediss://`). Mínimo 1 instância; o relay é seguro com várias.

## 5. Verificação pós-deploy
Criar conta → confirmar e-mail → criar organização → Administração › Auditoria mostra "cadeia verificada" → Monitoramento mostra o worker ativo e outbox zerando.

## Desenvolvimento local
```bash
cd nutra && npm ci
cp .env.example .env.local   # preencher com um projeto Supabase de desenvolvimento
npm run dev                  # http://localhost:5300/nutra
npm run check                # lint + typecheck + testes + build
```
