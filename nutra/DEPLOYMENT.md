# Deploy — Nutra

> **Nada foi publicado.** Todos os passos abaixo exigem autorização explícita do usuário. Um push para `main` publica o **site principal** em produção (não o Nutra, que é ignorado via `.vercelignore`).

## 1. Supabase
1. Criar projeto (região São Paulo). Auth › Providers: e-mail com confirmação; Auth › URL Configuration: Site URL `https://renowa-theta.vercel.app/nutra`.
2. Aplicar migrations: `supabase link --project-ref <ref>` e `supabase db push` (pasta `nutra/supabase/migrations`). **Não** aplicar `supabase/local/*`.
3. Copiar URL, anon key e connection string (pooler, transaction, 6543) para as variáveis do passo 2.

## 2. Projeto Vercel separado
- New Project → mesmo repositório → Root Directory `nutra/apps/web`, framework Next.js, Install Command `cd ../.. && npm ci`, Build Command `npm run build`.
- Variáveis: `NUTRA_SUPABASE_URL`, `NUTRA_SUPABASE_ANON_KEY`, `DATABASE_URL` (ver `.env.example`).
- Ignored Build Step: `git diff --quiet HEAD^ HEAD -- ../../nutra` (só builda quando o Nutra muda).

## 3. Rewrite no site principal (`Agency/vercel.json`)
```json
{ "source": "/nutra", "destination": "https://<projeto-nutra>.vercel.app/nutra" },
{ "source": "/nutra/:path*", "destination": "https://<projeto-nutra>.vercel.app/nutra/:path*" }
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
