# Perfil de cada usuário

**Aprovado pelo usuário em 29/12/2026** com a prévia no computador e no celular.

## Por quê
Pessoas entram no Nutra sem nome nem foto (ex.: proprietário convidado aparece como "—" nas listas). Cada um deve cuidar dos próprios dados.

## O que é
Tela **Meu perfil** (`/perfil`), aberta pela foto no rodapé do menu lateral; no celular, em Menu.
- **Foto:** o navegador corta em quadrado (384 px, JPEG) e isso descarta localização e outros dados do arquivo. Sem foto, iniciais.
- **Nome completo** e **WhatsApp** (o mesmo de Colaboradores: `memberships.whatsapp`).
- **Acesso:** e-mail e cargo só para leitura; trocar senha pedindo a atual e desconectando os outros aparelhos.
- A foto também aparece em Colaboradores e Permissões.

## Regras
- Cada um edita só o próprio perfil. Nome e foto: a equipe vê. WhatsApp: a própria pessoa e quem tem `team.manage`.
- Fora do escopo: aniversário, endereço, outros dados pessoais, trocar e-mail, editar o perfil de outra pessoa.

## Caminhos considerados
- **Foto no banco (escolhido):** tabela própria com RLS, servida por rota com login. Fotos pequenas, equipe pequena, nada a configurar.
- Supabase Storage: outro serviço, regras e endereços assinados à parte; só compensa com arquivos grandes.
- Foto por endereço externo ou Gravatar: expõe a pessoa a terceiros e não atende "definir foto".

## Decisões de construção
- `public.profiles` não aceita escrita de usuário logado (migration `invite_confirmed_email`): nome e foto passam por `set_my_name` e `set_my_photo` (security definer), com auditoria sem o conteúdo da foto.
- `profiles.photo_version` identifica a foto; a rota usa `?v=` e o navegador guarda em cache privado.
