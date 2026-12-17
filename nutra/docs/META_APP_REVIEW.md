# Análise do app — Renowa Nutra (ID 1551504427026156)

Rascunho para o pedido de **acesso avançado** na Meta (Painel do app › Análise do app › Permissões e recursos).
Motivo: erro 3441107 ao conectar número do app WhatsApp Business (ver INTEGRATIONS.md).
Os textos vão em inglês (a equipe de análise da Meta lê em inglês). Cada permissão pede um vídeo; um vídeo só,
mostrando tudo em ordem, pode ser enviado em todas.

## Antes de enviar (Configurações › Básico)
- Ícone 1024×1024: enviado em 16/12/2026 (docs/renowa-nutra-icon-1024.png).
- Plataforma Website (https://renowa-theta.vercel.app/nutra): adicionada em 16/12/2026.
- Política de privacidade, exclusão de dados, categoria e domínio: já preenchidos.
- Empresa verificada: BM Renowa ✅.

## Permissões e textos

### whatsapp_business_management
Renowa Nutra is a CRM and sales platform for small Brazilian businesses that sell through WhatsApp. A business owner
clicks "Conectar WhatsApp Business" inside Renowa Nutra and completes Embedded Signup. We use
whatsapp_business_management to read the WhatsApp Business Account and phone number they connected (name, display
phone number, quality status), to subscribe our app to that account's webhooks, and — for numbers that stay on the
WhatsApp Business app (coexistence) — to request the one-time contacts and history sync the business owner approved
on their phone. We only access the accounts the business owner explicitly shares with us during Embedded Signup.

### whatsapp_business_messaging
Customers of our clients talk to them on WhatsApp. Renowa Nutra shows those conversations in a shared inbox so the
business's sales team can answer from the web, and records which ad or campaign started each conversation to report
sales results. We use whatsapp_business_messaging to receive incoming messages through webhooks and to send the replies
the sales attendant types in the inbox (and approved message templates when the 24-hour window is closed). We never
send messages that the business did not create, and we do not send bulk or unsolicited messages.

### whatsapp_business_manage_events
Renowa Nutra reports purchases made in WhatsApp conversations back to Meta (Conversions API for Business Messaging)
so our clients' click-to-WhatsApp ads can optimize for real sales. When an attendant marks an order as confirmed in
Renowa Nutra, we send a Purchase event with the order value for that conversation. Only the business owner's own
WhatsApp Business Account and dataset are used.

### ads_read
Business owners connect their own Facebook ad accounts in Renowa Nutra (Marketing › Conexões) and choose which accounts
go into the report. We use ads_read to read daily spend, impressions, clicks and the campaign/ad names of those
accounts, and show them next to the sales recorded in Renowa Nutra (cost per order, return on ad spend). We only read
data; we never create or change ads.

## Roteiro do vídeo (≈ 2–3 min, tela do computador, com legenda ou narração em inglês)
1. Abrir https://renowa-theta.vercel.app/nutra e entrar (mostrar que é o app Renowa Nutra).
2. **WhatsApp:** Integrações › WhatsApp › clicar em "Conectar WhatsApp Business". Mostrar a janela da Meta pedindo as
   permissões, escolher portfólio e número, concluir. Voltar ao Nutra e mostrar o número ligado.
3. **Mensagens:** do celular de teste, mandar "Oi" para o número. Mostrar a conversa chegando na Caixa de entrada do
   Nutra e responder pelo Nutra; mostrar a resposta chegando no celular.
4. **Eventos:** na conversa, criar e confirmar um pedido. Mostrar no Gerenciador de Eventos (dataset do WhatsApp) o
   evento Purchase recebido.
5. **Anúncios:** Marketing › Conexões › "Conectar com o Facebook", marcar uma conta de anúncio, abrir Tráfego e
   mostrar investimento, campanhas e anúncios importados.

Dica: gravar com número e conta de teste; a análise precisa ver cada permissão sendo usada de ponta a ponta.

## Tratamento de dados (respostas a conferir com o usuário)
- Operador/responsável: Renowa (BM 1186849420409355), Brasil.
- Dados guardados: mensagens, nome e telefone dos contatos, dados de anúncios das contas escolhidas; em Postgres
  (Supabase) com acesso por empresa (RLS). Tokens no Supabase Vault.
- Compartilhamento com terceiros: nenhum, além dos provedores de infraestrutura (Supabase, Vercel).
- Pedidos de autoridades nos últimos 12 meses: a responder pelo usuário.
- Exclusão: URL de exclusão de dados já configurada no app.

### Marketing API Access Tier
Renowa Nutra calls the Marketing API on behalf of business owners who connect their own ad accounts: every few minutes
it reads yesterday's and today's insights per campaign and per ad for the accounts each business chose, and it sends
Purchase events through the Conversions API for Business Messaging when an order is confirmed. Advanced access is
needed because these accounts belong to our clients' businesses, and call volume grows with connected accounts.

## Situação do pedido (16/12/2026, rascunho 1551508493692416 — NÃO enviado)
- Retirados do pedido (o Nutra não usa): ads_management, pages_show_list, pages_read_engagement, business_management.
- Ficaram: whatsapp_business_messaging, whatsapp_business_management, whatsapp_business_manage_events, ads_read,
  Marketing API Access Tier, public_profile (automática).
- Textos de uso e "Descrição do negócio" salvos em todas.
- Falta (usuário): ícone; vídeo em cada permissão; marcar "você concorda" em cada uma; Tratamento de dados
  (controlador, país, pedidos de autoridades); Instruções para o analista; enviar.
- Falta (Meta): "0 de 1 chamada de API obrigatória" em whatsapp_business_messaging, whatsapp_business_management e
  ads_read (contagem leva até 24 h). ads_read já é chamado pelo Nutra a cada minuto desde 17:15; as do WhatsApp
  precisam de uma chamada real com o app (ex.: WhatsApp › Etapa 1. Experimente, mensagem de teste para um número seu).
- 16/12/2026 ~18:00: número de teste +1 555 644-3813 (Phone Number ID 1519058427966199, WABA 1176243518110098);
  destinatário de teste do usuário verificado; usuário gerou o token do painel e enviou a mensagem de teste.
  Contagem de chamadas ainda em 0 logo após o envio (Meta diz até 24 h).
- 16/12/2026 noite: Tratamento de dados preenchido (controlador Renowa/CNPJ, Brasil; operadores Supabase e Vercel,
  Brasil + EUA; pedidos de autoridades: Não; políticas: Nenhuma das opções acima). Instruções para o analista escritas
  (Login do Facebook integrado: Sim). Falta: login de teste para o analista (conta só com o sim do usuário, senha
  definida por ele), vídeos, caixas "você concorda" e o envio.
- 17/12/2026 manhã: vídeo docs/renowa-nutra-app-review.mp4 (1min12s, gravado com o Chrome automatizado) anexado em
  whatsapp_business_messaging, whatsapp_business_manage_events, ads_read e whatsapp_business_management (todos ✅).
  Usuário marcou os "você concorda". Único item pendente do Uso permitido: chamada de teste de API de
  whatsapp_business_management — feita às ~09:45 no Explorador da Graph API (GET 1176243518110098/phone_numbers, 200 OK);
  a Meta leva até 24 h para contar. Depois disso: Enviar para análise (pedido continua "Não enviado").
- 17/12/2026 ~10:47: Meta liberou o botão "Enviar para análise". A janela final pede marcar
  "Eu confirmo e aceito que o acesso e uso da Plataforma de Dados... estão sujeitos aos Termos da Plataforma
  da Meta e às Políticas do Desenvolvedor". Ficou aguardando o usuário aceitar e clicar em Enviar.
- 17/12/2026: usuário autorizou ("Sim, aceite e envie"); caixa de aceite marcada e pedido ENVIADO.
  Status na Meta: "Análise em andamento" (prazo informado: até 20 dias). Próximo: quando aprovar,
  publicar o app (Live) e conectar o número do WhatsApp Business (coexistência).
