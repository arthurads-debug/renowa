# Contratos de API — Nutra

## Convenções
- Interno: Server Actions do Next.js (Fase 1) chamando serviços de `packages/domain`. Rotas REST internas (`/nutra/api/v1/...`) entram quando houver consumidor que não seja a própria UI (Fase 2+), com o mesmo serviço de domínio por trás.
- Entrada sempre validada com Zod (`packages/validation`). Erros de domínio: `forbidden`, `not_found`, `conflict`, `invalid`, `unauthenticated` — mapeados de SQLSTATE (`42501`, `P0002`, `23505`, `23514/22P02`, `28000`).
- Resposta das ações: `{ ok: boolean, message: string }`; mensagens seguras (sem detalhes internos).

## Fase 1 — Server Actions
| Ação | Arquivo | Entrada | Permissão |
|---|---|---|---|
| `signIn` | `app/login/actions.ts` | email, password (≥8) | pública |
| `signUp` | idem | fullName, email, password | pública (confirmação por e-mail) |
| `signOut` | idem | — | sessão |
| `createOrg` | `app/onboarding/actions.ts` | name (2–120), slug | sessão |
| `switchOrg` | `app/(app)/actions.ts` | organizationId (precisa ser membro ativo) | sessão |
| `addMemberAction` | `app/(app)/admin/permissoes/actions.ts` | email, role | `permissions.manage` + rank |
| `changeRoleAction` | idem | membershipId, role | `permissions.manage` + rank |
| `statusAction` | idem | membershipId, status | `permissions.manage` + rank |
| `saveOrg` | `app/(app)/admin/configuracoes/actions.ts` | name, timezone (IANA) | `settings.manage` |
| `addOperation` / `toggleOperation` | idem | name, slug / id, active | `settings.manage` |

## Fase 1 — Funções SQL expostas (RPC)
`create_organization(text,text) → uuid`, `add_member_by_email(uuid,text,text) → uuid`, `my_permissions(uuid) → setof text`, `audit_verify_chain(uuid) → (ok, checked, first_broken_id)`, `monitoring_summary(uuid) → jsonb`. Todas negadas a `anon`.

## Planejado (endpoints públicos de entrada)
| Endpoint | Fase | Autenticação |
|---|---|---|
| `GET/POST /nutra/api/webhooks/whatsapp` | 3 | `hub.verify_token` (GET) · `X-Hub-Signature-256` HMAC do corpo bruto com App Secret (POST) |
| `POST /nutra/api/webhooks/paylog` | 5 | `X-Webhook-Signature: sha256=<hex>` HMAC-SHA256 do corpo bruto com segredo de 40 chars; `X-Webhook-Event` |
| `GET /nutra/api/oauth/meta/callback`, `/google/callback` | 6 | `state` assinado + PKCE quando suportado |
| `POST /nutra/api/v1/orders` etc. | 2+ | sessão (cookie) — mesmo contrato do serviço de domínio |

Webhooks respondem 2xx assim que o evento é persistido no inbox (dedupe por id do provedor); processamento é assíncrono no worker.
