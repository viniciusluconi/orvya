# Atendimento pelo WhatsApp (Super Admin › Atendimento)

Suporte do Orvya pelo número de WhatsApp da plataforma (Meta Cloud API), respondido no Super Admin › **Atendimento**, com a conexão em **Opções do atendimento › Configurar WhatsApp**. Não confundir com os Atendimentos (`consultations`) dos escritórios, nem com o WhatsApp por escritório, que continua fora ([descontinuados](descontinuados.md)). O desenho separa um núcleo sem canal (`Modules/Support`: conversas, contatos, linha do tempo, quem atende, ciclo do atendimento, avisos à equipe) e um módulo por canal (`Modules/WhatsApp`: entrega, formato, janela, modelos, webhook). Hoje o único canal é o WhatsApp.

Fase 1: respostas automáticas (sem IA) e a equipe. Fase 3: as mensagens automáticas (boas-vindas, avisos da conta e da assinatura, cobrança e marketing), na seção [Mensagens automáticas](#mensagens-automáticas-fase-3), desligadas por padrão. O assistente de IA do atendimento (fase 2, Anthropic ou OpenAI), o chat do site (orvya.net) e o chat dentro do app foram removidos em 01/12/2026 ([descontinuados](descontinuados.md)); a migration `2026_12_01_110000_remove_support_assistant_and_site_chat` apagou as conversas dos canais `SITE` e `APP` e as tabelas do assistente.

Desde 12/2026 o WhatsApp é uma das caixas de entrada do Atendimento, ao lado das caixas de website, e o Captain pode responder em qualquer caixa: ver [caixas de website e Captain](atendimento-website-e-captain.md).

Fonte das regras da Meta: a documentação da Meta (Cloud API, webhooks e overrides, BSUID e changelog), conferida em 11/2026, e o que foi aprendido em produção, registrado nesta página.

## Arquivos

| Camada | Arquivos |
| --- | --- |
| Núcleo (backend) | `backend/app/Modules/Support/`: `SupportChannel`, `SupportTemplateChannel` e `SupportChannels` (contrato e registro dos canais), `SupportConversationsService` (receber, assumir, devolver, passar à equipe, encerrar e pedir a nota, responder, arquivo, modelo, lida, contato), `SupportAnsweringService` (respostas automáticas sem IA, com trava por conversa), `SupportRecorder` (gravação idempotente da linha do tempo), `SupportContactsService` (contato por número ou BSUID, nome e agenda), `SupportTimelineService` (lista, contadores, detalhe e itens por `seq`), `SupportNotifier` (aviso por e-mail à equipe), `SupportRetentionService` (retenção e exclusão a pedido do titular), `SupportSettings`, `SupportMedia`, `SupportEvents`, `SupportIntents`, `Schemas`, `SupportController`, `SupportModule` (job `support.answer`, cron `support.prune`), `routes.php` |
| Canal WhatsApp (backend) | `backend/app/Modules/WhatsApp/`: `MetaClient` (Graph API, `appsecret_proof`, destinatário com "+" ou BSUID), `MetaApiException`, `WhatsAppSettings` (credenciais cifradas, `.env` acima do painel, retrato da conta, estado do webhook), `WhatsAppChannel` (entrega, janela de 24 h, formato, modelos, lida e digitando, arquivos), `WhatsAppInbound` (tipos recebidos, BSUID, troca de número, download do arquivo pela fila), `WhatsAppWebhookService` e `WhatsAppWebhookController`, `WhatsAppIntegrationService` e `WhatsAppIntegrationController` (Atendimento › WhatsApp), `WhatsAppTemplatesService`, `TemplateBuilder` e `TemplateSchema` (modelos), `Schemas`, `WhatsAppModule` (job `whatsapp.media.fetch`, cron `whatsapp.sync`), `routes.php` |
| Banco | migration `2026_11_15_100000_create_support_whatsapp`: `SupportContact`, `SupportConversation`, `SupportMessage` (`seq` identity, `wamid` único) e `WhatsAppTemplate`. Tabelas de plataforma, sem `tenantId`: `REVOKE` para `PUBLIC` e `orvya_app` (também em `database/sql/rls.sql`), acesso só pelo `orvya_admin`. Models gerados do `schema.prisma`. A migration `2026_12_01_110000_remove_support_assistant_and_site_chat` tirou o que era do assistente e dos canais do site e do app (ver [Publicação](#publicação)) |
| Frontend | `frontend/apps/web/src/modules/superadmin/pages/support/`: `SupportPage` (lista, conversa, atualização e gavetas), `ConversationList`, `ConversationThread`, `Composer`, `EmojiPicker`, `MessageMedia`, `MessageButtons`, `NewConversation`, `TemplateDrawer`, `QuickRepliesDrawer`, `SettingsDrawer` (horário da equipe), `OutreachDrawer`, `wa.tsx` (texto e prévia no formato do WhatsApp), `types.ts`, `supportCounts.ts`; `pages/integrations/whatsapp/`: `WhatsAppPanel` (abas), `WhatsAppOverview`, `WhatsAppConnection`, `WhatsAppTemplates`, `WhatsAppTemplateDrawer`, `types.ts` |
| Fora dos módulos | `Core/Support/Phone` (`e164`, `whatsapp`, `fromWaId`, `variants`, `formatE164`, `maskE164`), `Core/Support/Crypto::decryptBuffer`, `Core/Support/UserDeletion` (contatos com vínculo `VERIFIED` saem com a conta), `Core/Shared/Permissions` e `packages/shared/src/permissions.ts` (`platform.support.reply`, preset Suporte, área de `support` e de `integrations/whatsapp`), `Core/Services/MailTemplates` (`support.message`), `Core/Modules`, `config/orvya.php` (`whatsapp`), `Modules/Auth/AuthService` (`features.support` e `features.whatsappNotices`), `Modules/Superadmin/IntegrationsOverviewService` (item WhatsApp), `Modules/Superadmin/PlatformConfigService` (`retention.supportDays`), `docker-compose.yml` e `.env.example` (`WHATSAPP_*`), nginx (`default.conf` e `default.hmr.conf`: `webhooks/whatsapp` fora do log de erros, com o teste `nginx-logs`), tokens `chat-wallpaper` e `chat-outgoing` (`packages/tokens`) e `--chat-incoming` (`shadcn.css`), ícones `bolt`, `check-double`, `microphone`, `smile`, `map-marker-alt`, `comment-plus` e `user-headset` (catálogo `icon-paths.ts`, gerado por `scripts/icons.mjs` a partir do pacote Regular), menu e contador (`superAdminNav.tsx`, `SuperAdminShell.tsx`), rota e caminho (`routes.tsx`, `paths.ts`), campo de retenção (`SettingsPage.tsx`) |

## Conexão e passo a passo da Meta

Em **Atendimento › WhatsApp › Conexão** (área Plataforma; alterar exige `platform.write`):

1. Em business.facebook.com › Configurações do negócio › Usuários do sistema: um usuário do sistema administrador, com o app e a conta WhatsApp Business (WABA) em controle total, e um **token sem validade** com `whatsapp_business_management` e `whatsapp_business_messaging`.
2. No WhatsApp Manager › Telefones: o ID do número (não é o número) e o ID da WABA. O número precisa estar registrado na Cloud API (Visão geral › Registrar, com o PIN de 6 dígitos da confirmação em duas etapas). Verificar o número por SMS ou ligação não registra: o registro só existe pela API, e até ele a Meta mostra o número como Pendente, não entrega as mensagens dele ao Orvya e recusa os envios. O botão aparece também no número que envia e no passo 2 dos primeiros passos.
3. No App Dashboard › Configurações › Básico: o ID e o segredo do app (opcionais e recomendados: conferem a assinatura do webhook, protegem as chamadas com `appsecret_proof` e permitem configurar o webhook pela tela).
4. Salvar e **Testar conexão** (conta, números, `debug_token`, inscrição do app e, na primeira vez, os modelos). O resultado e o retrato da conta ficam salvos.
5. Em **Visão geral › Configurar webhook**: na conta (padrão: desvio da WABA, sem mexer no endereço de um app usado por outro sistema), só no número que envia (WABA com números de outros sistemas) ou no endereço do próprio app (app exclusivo). URL `/api/v1/webhooks/whatsapp`; o token de verificação é gerado ao salvar e só sai pelo botão Copiar (auditado, com limite de tentativas), nunca na tela.
6. Em **Modelos**, um modelo de Utilidade aprovado: é com ele que a equipe começa uma conversa ou retoma depois de 24 h.

Cada campo pode vir do servidor (`WHATSAPP_TOKEN`, `WHATSAPP_WABA_ID`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_API_VERSION`), que vale mais que o painel; a tela mostra "Definido no servidor". Segredos ficam cifrados (`Crypto`) e só aparecem mascarados. Desligar a integração (chave "Ativa no painel") para os envios; o webhook continua recebendo.


## Rotas (45)

| Rota | Quem |
| --- | --- |
| `GET superadmin/support/conversations`, `…/conversations/counts`, `…/conversations/{id}` (`before`, `after` e `since`), `…/{id}/files/{item}`, `…/{id}/templates`, `GET superadmin/support/contacts`, `…/quick-replies`, `…/settings` | área Clientes, `platform.read` |
| `POST superadmin/support/conversations` (abrir com um número), `POST …/{id}/messages`, `…/{id}/files` (multipart), `…/{id}/templates`, `…/{id}/take`, `…/{id}/release`, `…/{id}/close`, `…/{id}/typing`, `PUT …/{id}/contact`, `PUT superadmin/support/quick-replies` | área Clientes, `platform.support.reply` (Super Admin e Suporte) |
| `PUT superadmin/support/settings` (horário da equipe), `DELETE superadmin/support/contacts/{id}` (exclusão a pedido do titular) | área Clientes, `platform.write` |
| `GET superadmin/integrations/whatsapp`, `…/overview`, `…/templates` | área Plataforma, `platform.read` |
| `PUT/DELETE superadmin/integrations/whatsapp`, `PUT …/enabled`, `POST …/test`, `…/verify-token`, `…/refresh`, `…/webhook`, `…/numbers/{id}/use`, `…/numbers/{id}/register`, `POST/PUT/DELETE …/templates`, `POST …/templates/sync`, `…/templates/recommended` | área Plataforma, `platform.write` |
| `GET webhooks/whatsapp` (verificação), `POST webhooks/whatsapp` (eventos) | `#[PublicRoute] #[SkipCsrf]`, assinatura `X-Hub-Signature-256` no corpo bruto |
| `GET superadmin/support/outreach` (ajustes, situação, jornadas com o modelo e os números de 30 dias, aceites), `GET …/outreach/sends` (últimos envios) | área Clientes, `platform.read` |
| `PUT superadmin/support/outreach` (auditado em `support.outreach.update`), `POST …/outreach/run` (rodada agora, auditada em `support.outreach.run`) | área Clientes, `platform.write` |
| `GET/PUT me/whatsapp` (aceite das mensagens automáticas no app) | sessão do app, sem escritório e também em só leitura; na impersonação, só leitura |

A tela só aparece com `features.support === true` em `/auth/me` (o servidor publica a chave para quem é da equipe da plataforma): o painel é servido pelo Vite antes de a API nova entrar no ar. O item WhatsApp de Integrações vem da visão geral do servidor, e o campo de retenção só aparece quando o servidor devolve `supportDays`.

## O que cobre

- **Recebidas:** texto, imagem, vídeo, áudio e mensagem de voz, documento, figurinha, localização, contato, reação, botão e lista (com o `id`), mensagem só com BSUID (a conversa é criada pela chave `bsuid:` e ligada ao contato quando o número aparece), troca de número (`user_changed_number`), nome do perfil e contexto (resposta a uma mensagem). Reentrega idempotente pelo `wamid`. Arquivo recebido é baixado pela fila (`whatsapp.media.fetch`), conferido e guardado cifrado no armazenamento (`platform/support/<conversa>/`), porque a Meta só guarda por 7 dias.
- **Quem é a pessoa:** o número nunca prova identidade. O contato ganha o nome do usuário com o mesmo celular, confirmado ou não (sem confirmar a identidade, indicado na conversa; com mais de um usuário no número, vale o que confirmou por SMS e depois o último a entrar), do cadastro em andamento ou do perfil do WhatsApp; a tela mostra os escritórios do usuário e avisa quando a pessoa é só cliente do portal (o atendimento sobre processos é com o escritório).
- **Lista e conversa:** duas colunas a partir de 1024 px (lista de 340 px e conversa); no celular, uma de cada vez com o botão de voltar. Sem título na tela: o chat ocupa toda a área do conteúdo e ficam visíveis só o menu lateral e o cabeçalho do Super Admin. Sem SSE no Super Admin, a tela consulta: a lista a cada 10 s e a conversa aberta a cada 4 s, só com a aba visível (`refetchInterval` com `refetchIntervalInBackground: false`), pedindo só o que é novo (`after`, pelo `seq`) e as mensagens já mostradas que mudaram (`since`: ✓✓ de entrega e leitura, falha, arquivo que terminou de baixar). `?conversation=` abre a conversa (é o link do aviso por e-mail). Busca por nome, celular, e-mail, usuário e escritório; contadores no item do menu (vermelho: as conversas que pedem a equipe e as não lidas).
- **Resposta da equipe:** texto (o `**negrito**` vira `*negrito*` e links Markdown viram "texto: endereço"), emojis (recentes guardados só no navegador), arquivo colado, arrastado ou escolhido (tipo conferido pelo conteúdo no servidor; imagem até 5 MB, vídeo e áudio até 16 MB, documento até 25 MB), prévia com legenda, respostas rápidas com "/" (`{nome}` vira o primeiro nome) e "digitando…" no máximo a cada 20 s. Abrir a conversa marca como lida (✓✓ azuis para a pessoa, depois da resposta). Responder assume a conversa.
- **Janela de 24 h:** texto e arquivo só com a janela aberta; fora dela, e para começar a conversa, só modelo aprovado de Utilidade ou de Marketing, com os campos preenchidos com o que se sabe da pessoa e a prévia como vai chegar. Utilidade vem primeiro e é a escolha inicial. Marketing sai para qualquer conversa, sem aviso, com ou sem o aceite de novidades e ofertas e também depois do pedido para parar (decisão do dono de 19/11/2026, que substitui o bloqueio sem aceite de 18/11/2026). O consentimento continua valendo só para as jornadas automáticas de marketing.
- **Quem atende:** Assumir, Devolver e Encerrar atendimento (com a janela aberta, a pessoa recebe a lista de notas de 1 a 5). Cada passo fica em Atividades (`AuditLog` da `SupportConversation`) e aparece na conversa. Equipe parada por 24 h devolve a conversa ao atendimento automático, e a mensagem que chegou a põe de volta em "Aguardando a equipe", sem ninguém atribuído.
- **Respostas automáticas (sem IA):** resposta ao pedido de falar com uma pessoa (botão ou texto), com o horário da equipe e o e-mail do suporte (no máximo uma a cada 12 h, salvo quando a conversa passa para a equipe), e agradecimento pela nota; no máximo três por hora por conversa e nada enquanto a equipe atende. A mensagem comum não recebe resposta automática e passa a conversa para "Aguardando a equipe", com o motivo na conversa ("Nova mensagem") e o aviso na hora; a conversa fica na fila até alguém assumir, mesmo depois de aberta. Na fila, o pedido de falar com a equipe ainda recebe o horário. A confirmação de recebimento ("Recebemos a sua mensagem…", com o botão "Falar com a equipe") foi retirada em 23/11/2026; o botão continua nos modelos aprovados. A gaveta **Ajustes do atendimento** mostra a prévia da resposta ao pedido de falar com a equipe com o horário informado.
- **Aviso à equipe:** e-mail `support.message` a quem é Super Admin ou Suporte ativo, com `platform.support.reply` e a área Clientes, agrupado (no máximo um a cada 30 min por conversa), com o link da conversa. Sem sino no Super Admin.
- **Nova conversa:** agenda (contatos e conversas, usuários com celular, confirmado ou não, e cadastros em andamento, um por número), número digitado ou novo contato com nome e celular; a primeira mensagem é um modelo. No campo de celular, digite o número brasileiro ou comece com `+` para informar o DDI. Erros de preenchimento aparecem junto ao campo. Se a agenda ou a lista de conversas não carregar, use **Tentar novamente**; a mensagem de lista vazia só aparece após uma consulta bem-sucedida.
- **Retenção e titular:** conversas e arquivos ficam por `retention.supportDays` dias depois da última mensagem (padrão 365, mínimo 30, em Configurações › Segurança › Retenção); o cron `support.prune` (3h40) apaga conversas, mensagens, arquivos e contatos sem conversa. A exclusão a pedido do titular (menu da conversa, `platform.write`) apaga contato, conversas, mensagens e arquivos e fica auditada com o motivo; os eventos de quem atendeu ficam, sem o conteúdo.
- **Atendimento › WhatsApp:** Visão geral (números com situação, qualidade, limite, Usar este e Registrar com PIN, conta com verificação da empresa, saúde e limite, token, webhook com último evento, desvios, falhas recentes e configuração automática), Conexão (credenciais e webhook) e Modelos (filtros por situação, busca, prévia, criar, duplicar, editar, excluir, sincronizar; o cron `whatsapp.sync` traz os modelos a cada hora e o webhook avisa aprovação, recusa, pausa, qualidade e mudança de categoria).
- **Situação das mensagens:** fila, aceita pela Meta, enviada, entregue, lida e falha (com o erro em português); a situação só avança e "lida" preenche "entregue"; o preço (categoria e se é cobrada) fica gravado.
- **Segurança e logs:** token, segredo do app e token de verificação nunca vão para log, tela, auditoria, fila ou URL (a auditoria grava `[REDACTED]`); o texto das mensagens não vai para o log; o webhook confere a assinatura no corpo bruto antes de ler, só processa entradas da WABA configurada e grava as falhas sem texto nem celular (`whatsapp.webhook`, últimas 20); o nginx não grava a rota do webhook no log de erros.

## Mensagens automáticas (fase 3)

Avisos que o próprio Orvya manda pelo WhatsApp da plataforma, organizados em jornadas de **conta e cobrança** (modelos de Utilidade) e de **relacionamento e marketing** (modelos de Marketing). Chegam **desligadas**. A chave geral, o horário, os limites e as jornadas ficam em Super Admin › Atendimento › **Mensagens automáticas**; o item em Opções do atendimento mostra se estão ligadas, não prontas ou desligadas.

### Estratégia (jornadas)

| Jornada | Quando sai | Quem recebe | Modelo | Categoria |
| --- | --- | --- | --- | --- |
| Boas-vindas | a primeira mensagem, logo depois do cadastro (o texto legal da tela de cadastro traz o aceite dos avisos da conta), e também depois do aceite no app (aviso do primeiro acesso ou Meu perfil › Notificações); uma vez por número, e nunca para quem já respondeu PARAR | quem se cadastrou ou ativou os avisos da conta | `orvya_boas_vindas` | Utilidade |
| Fim do teste grátis | 3 e 1 dia antes do fim, sem assinatura | administradores do escritório | `orvya_teste_terminando` | Utilidade |
| Fatura vencendo | 3 dias antes do vencimento, fatura por PIX ou boleto em aberto (no cartão, a cobrança é automática) | administradores | `orvya_fatura_vencendo` | Utilidade |
| Fatura vence hoje | no dia do vencimento, ainda em aberto | administradores | `orvya_fatura_vence_hoje` | Utilidade |
| Fatura em atraso | nos dois primeiros dias de aviso da régua de inadimplência (padrão 1 e 5), junto com o e-mail | administradores | `orvya_fatura_vencida` | Utilidade |
| Aviso de suspensão | no terceiro dia de aviso da régua (padrão 10), com a data a partir da qual o acesso pode ser suspenso; só com a régua ligada | administradores | `orvya_aviso_suspensao` | Utilidade |
| Acesso suspenso | quando a régua suspende o escritório | administradores | `orvya_acesso_suspenso` | Utilidade |
| Pagamento confirmado | quando é paga uma fatura que estava vencida; pagamento em dia não recebe mensagem (o e-mail continua) | administradores | `orvya_pagamento_confirmado` | Utilidade |
| Dicas para começar | 2 dias depois do cadastro, durante o teste grátis; uma vez por pessoa | a equipe do escritório que aceitou novidades | `orvya_dicas_primeiros_passos` | Marketing |
| Teste encerrado | 1 dia depois do fim do teste sem assinatura | administradores que aceitaram novidades | `orvya_teste_encerrado` | Marketing |
| Sentimos sua falta | 21 dias sem entrar (até 60 dias além disso), com o escritório ativo e em dia; no máximo uma vez a cada 60 dias | quem aceitou novidades | `orvya_sentimos_sua_falta` | Marketing |
| Plano anual | 90 dias de assinatura mensal ativa e em dia; uma vez por pessoa | administradores que aceitaram novidades | `orvya_plano_anual` | Marketing |

As jornadas de conta e cobrança vêm ligadas (valem quando a chave geral é ligada) e as de marketing, desligadas. Os dias de cada uma são ajustáveis (até 5). Os do atraso seguem a régua de Financeiro › Inadimplência, e a régua pausada para um escritório pausa também os avisos dele. Gatilho com dia certo que o agendador perdeu (servidor fora do ar) é recuperado em até 2 dias; fora disso, fica só o aviso do estágio atual.

### Regras de envio

- **Consentimento** (`SupportConsent`, por número E.164 e finalidade): ACCOUNT (avisos da conta e da assinatura) e MARKETING (novidades, dicas e ofertas). É dado no cadastro (só ACCOUNT: ao concluir o cadastro, a pessoa aceita o texto legal da tela, que inclui os avisos da conta pelo WhatsApp; origem `SIGNUP`, versão `cadastro-2026-11` em `OutreachConsent::SIGNUP_TEXT`, sem passar por cima de uma decisão anterior do número) ou no app, para o celular da conta da própria pessoa, confirmado ou não (o SMS saiu em 22/11/2026; nunca na impersonação), e guarda a versão do texto aceito (`OutreachConsent::TEXTS`). Recusas ficam guardadas como prova de que a pessoa pediu para parar. Cada mudança vai para a auditoria (`support.consent.grant` e `support.consent.revoke`) com o celular mascarado.
- **Quem pode receber:** pessoa ativa, fora da equipe da plataforma e com celular na conta (confirmado ou não). Nas jornadas do escritório, só os administradores (titular e quem administra). Clientes do portal nunca recebem.
- **Idempotência:** `SupportOutreach.dedupeKey` é único (jornada, pessoa e fatura, dia ou período) e é gravado antes do envio, então duas rodadas ao mesmo tempo não repetem a mensagem.
- **Horário:** das 9h às 20h de Brasília, de segunda a sábado (ajustável). Fora dele, nada é gravado e a próxima rodada tenta de novo. O agendador `support.outreach` roda a cada 10 min; "Rodar agora", na gaveta, faz uma rodada com as mesmas regras.
- **Frequência:** no máximo 2 avisos automáticos por número por dia; o que passar fica como "pulado", com o motivo. Marketing sai no máximo uma vez a cada 7 dias e nunca no mesmo dia de outro aviso: espera a próxima rodada, sem registro.
- **Equipe atendendo:** se a equipe conversou com a pessoa nas últimas 24 h, o aviso espera.
- **Lista do Atendimento:** uma conversa que só tem avisos automáticos não entra na lista até a pessoa responder. A mensagem fica na linha do tempo e em Últimos envios.
- **Modelo não aprovado** pela Meta: a jornada não envia, e a gaveta mostra a situação do modelo.

### Botões e respostas

Os botões de resposta rápida saem com o payload `sup:out:<envio>:<ação>`, e o servidor confere que o envio é da mesma conversa.

- **Receber por e-mail:** reenvia a fatura do aviso aos e-mails de cobrança do escritório, pelo mesmo envio do "Reenviar fatura" do Super Admin, no máximo uma vez a cada 6 h por fatura. Nada da fatura aparece na conversa.
- **Já paguei:** sai o texto com os prazos de confirmação (PIX e cartão em minutos, boleto em até 3 dias úteis) e a equipe recebe o aviso agrupado; com a conversa já com a equipe (inclusive em "Aguardando a equipe"), o toque segue para ela, sem o texto.
- **Falar com a equipe** e **Falar com o suporte:** passam a conversa para a equipe.
- **Quero saber mais:** passa a conversa para a equipe.
- **Parar promoções** tira só as novidades. Por escrito, "PARAR", "SAIR", "STOP", "descadastrar" ou "não quero mais receber essas mensagens" tiram tudo, e "parar promoções" tira só as novidades. A confirmação sai em texto fixo, e o evento `support.optout` fica na conversa.

### Modelos recomendados e editor

- Atendimento › WhatsApp › Modelos › **Recomendados** lista os modelos por grupo (Atendimento, conta e cobrança, marketing, campanhas e ofertas), com o cabeçalho e a prévia, para escolher quais vão para a análise da Meta. Os textos ficam em `WhatsAppTemplatesService::RECOMMENDED`.
- **Revisão dos textos (24/11/2026):** os 21 recomendados ganharam um tom mais acolhedor e convidativo, sempre com um convite para responder à equipe. As boas-vindas, a primeira mensagem depois do cadastro, só acolhem e oferecem ajuda: não falam de fatura, cobrança, plano ou compra. Os avisos citam a tela pelo nome do menu, **Plano de uso** (`/app/plan`). Os links usam os endereços atuais: o app em `https://app.orvya.net/app` (Plano de uso em `/app/plan`, o anual em `/app/plan?cycle=YEARLY`), a central de ajuda em `https://orvya.net/ajuda` e os planos do site em `https://orvya.net/planos`; os modelos que estavam na Meta com o domínio antigo foram editados. A ordem das variáveis de cada modelo não mudou. `orvya_retomar_atendimento`, que a Meta reclassificou como Marketing, ganhou o botão "Parar mensagens".
- Os links dos botões usam o endereço do app (`APP_URL`) e só entram com https. Os modelos de campanha que falam com quem ainda não tem conta levam a Planos e preços do site (`https://orvya.net/planos`), que mostra a campanha vigente.
- O editor cria modelos de Marketing, que exigem um botão de resposta para parar (como "Parar promoções"). Os aprovados aparecem em Enviar modelo da conversa, liberados para qualquer pessoa, e são usados pelas jornadas de marketing, que só enviam para quem aceitou novidades.
- Variáveis novas, preenchidas pelo servidor: `valor`, `vencimento` e `data`.
- **Campanhas (17/11/2026):** sete modelos de Marketing que a equipe envia em qualquer campanha, trocando só os valores em Enviar modelo: `orvya_campanha_abertura`, `_plano` (plano em destaque), `_teste` (quem está no teste grátis), `_anual` (do mensal para o anual), `_volta` (teste encerrado), `_cupom` e `_ultimos_dias`. O nome da campanha vai no cabeçalho; a oferta, o preço "a partir de", o prazo e o cupom são as variáveis `campanha`, `oferta`, `preco`, `prazo` e `cupom`, digitadas pela equipe (`nome`, `escritorio` e `plano` vêm do contato). Todos têm o rodapé "Ofertas do Orvya · condições em orvya.net/planos" e o botão "Parar promoções". Oferta, desconto e cupom são sempre Marketing: pelas regras da Meta, modelo assim enviado como Utilidade é aprovado como Marketing, e insistir pode levar a Meta a passar todos os modelos de Utilidade da conta para Marketing por 7 a 30 dias, o que atingiria os avisos de cobrança.
- **Copiar código:** botão do editor só para Marketing, um por modelo, com o texto fixo da Meta ("Copiar código") e o exemplo do cupom (`BLACK10`) na análise; fica antes das respostas rápidas e, no modelo, como `button.<índice>` => `cupom`. Em Enviar modelo, o cupom que aparece no texto e no botão é digitado uma vez (os campos com a mesma variável aparecem uma vez e repetem o valor) e tem até 20 caracteres, o limite da Meta; o servidor recusa acima disso. No histórico o cupom aparece; só o código de verificação é mascarado. Num modelo vindo da Meta sem a correspondência das variáveis, "código" no Marketing é lido como cupom.

### Telas

- **Super Admin › Atendimento › Mensagens automáticas** (gaveta), com:
  - a chave geral, o horário, os limites e os aceites dados no app;
  - as jornadas por grupo: ligar, dias, situação do modelo, prévia e os números de 30 dias (enviadas, lidas, com resposta, falhas e puladas);
  - os últimos envios: pessoa, escritório, jornada, situação na Meta, resposta e o link para abrir a conversa;
  - o botão "Rodar agora".

  Salvar e rodar pedem `platform.write`.
- **App:** o aviso do primeiro acesso na Área de trabalho ("Receber no WhatsApp", com a caixa de novidades; "Agora não" esconde o aviso por 30 dias neste navegador) e o cartão **WhatsApp do Orvya** em Meu perfil › Notificações. Os dois só aparecem com `features.whatsappNotices` em `/auth/me` (mensagens ligadas e canal pronto) e com celular na conta.

### Banco e arquivos

- Migration `2026_11_18_100000_create_support_outreach`: `SupportConsent` (único por número e finalidade) e `SupportOutreach` (único por `dedupeKey`). As duas ficam fechadas para o `orvya_app` (também em `rls.sql`), e `SupportOutreach` entra na lista `ADMIN_ONLY` do teste de RLS.
- Retenção: os envios seguem `retention.supportDays`; os consentimentos ficam. A exclusão a pedido do titular apaga os dois para o número.
- Backend:
  - `Modules/Support/Outreach/`: `OutreachJourneys`, `OutreachSettings` (`support.outreach`), `OutreachConsent`, `OutreachService`, `OutreachController` e `ConsentController`;
  - `SupportTemplateChannel::namedTemplate` e `sendNamed`, implementados no canal WhatsApp;
  - `TemplateSchema::components` com os payloads dos botões;
  - `SupportIntents::parseOutreach` e `optOutScope`;
  - `SupportAnsweringService`, que trata o pedido para parar e os botões dos avisos;
  - `SupportRecorder::outgoing($touch)`;
  - `AuthService`, que publica `features.whatsappNotices`.
- Frontend: `pages/support/OutreachDrawer.tsx`, `modules/profile/WhatsAppConsent.tsx`, `modules/workspace/WhatsAppOptInBanner.tsx`, `WhatsAppTemplates` (recomendados por grupo) e `WhatsAppTemplateDrawer` (Marketing e Copiar código).


## Regras aprendidas (Meta)

- O destinatário vai com "+" e, para celular brasileiro antigo, sem o 9 (`Phone::whatsapp`); o `wa_id` recebido pode vir sem o 9 e é normalizado (`Phone::fromWaId`, `variants`).
- BSUID (`from_user_id`, `contacts[].user_id`, `recipient_user_id` nos status): envio pelo campo `recipient` quando não há número; `user_changed_number` traz o `previous_user_id`.
- Webhook: desvio por número vale mais que o da WABA, que vale mais que o endereço do app; eventos de modelo e de conta não aceitam desvio e chegam no endereço do app. Os webhooks trazem o idioma com hífen (`pt-BR`); a API e o banco usam sublinhado.
- Na verificação, o PHP converte `hub.mode` em `hub_mode`: a leitura aceita as duas formas.
- Erro 100 (parâmetro inválido) é repetido uma vez só com os campos essenciais; exclusão de modelo vai com `name` e `hsm_id` na query.
- Graph API v27.0 como padrão (v21.0 é a mais antiga aceita).
- Modelos com variável nomeada viram `{{1}}`, `{{2}}`… na Meta, e o Orvya guarda qual informação vai em cada uma; variável no começo ou no fim do texto, duas seguidas ou texto curto demais fazem a Meta recusar.
- Empresa não verificada: o portfólio fala com até 250 pessoas por dia.
- Registro do número: `POST /{número}/register` com `messaging_product` e o `pin` (o da confirmação em duas etapas; sem ela, o PIN informado passa a valer e o Orvya não o guarda). Até 10 registros e 10 descadastros por número a cada 72 h (erro 133016). Antes do registro a Meta devolve `status` PENDING, `platform_type` NOT_APPLICABLE e o erro 141000 na saúde; depois, `platform_type` CLOUD_API. O Orvya decide pelo `platform_type` (sem o campo, pela situação Conectado) e trata banido, excluído e migrado como fora do alcance do registro.

## Testes

- Backend: `SupportChatTest` (recebidas de cada tipo, arquivo pela fila, BSUID, nome do contato, resposta da equipe na janela, arquivos e modelos, botões e a nota, respostas automáticas com limites, a fila "Aguardando a equipe", aviso agrupado, lida e digitando, respostas rápidas, agenda, retenção e permissões), `WhatsAppIntegrationTest` (Atendimento › WhatsApp), `SupportOutreachTest` (mensagens automáticas), `AccountDeletionPrivacyTest` (contato confirmado sai com a conta), `RlsCoberturaTest` (tabelas fechadas para o `orvya_app`) e `PublicSiteApiTest` (o `GET /public/site` sem a chave `chat`).
- Frontend: `SupportPage.test.tsx`, `SettingsDrawer.test.tsx`, `OutreachDrawer.test.tsx`, `TemplateDrawer.test.tsx`, `MessageButtons.test.tsx`, `EmojiPicker.test.tsx` e `WhatsAppPanel.test.tsx`.
- A remoção do assistente e dos chats (01/12/2026) levou junto `SupportAssistantTest`, `SupportAssistantInviteTest`, `SupportSiteChatTest`, `AssistantDrawer.test.tsx`, os casos de avaliação (`tests/Fixtures/support-eval/`) e os auxiliares `OfflineAnthropic`, `ScriptedAssistant`, `ScriptedEval` e `ScriptsModel`. Os testes ajustados não foram rodados na sessão da remoção; o CI roda.

`tests/Feature/WhatsAppMetaFake.php` é a Graph API em memória (`Http::fake` com `preventStrayRequests`): nenhuma chamada sai para a Meta, e não há credencial real no repositório nem nos dados de teste. As telas foram conferidas com Playwright e a API simulada em 1366, 768 e 390 px, nos temas claro e escuro (lista, conversa, nova conversa, modelo, respostas rápidas, anexos, Atendimento › WhatsApp e o editor de modelos), sem rolagem lateral e com o axe sem violações nas telas do Atendimento.

## Publicação

O backend roda da imagem: as rotas, a migration, os jobs e os crons só entram depois do rebuild e de `orvya:setup` (migration `2026_11_15_100000` e `rls.sql`). Até lá, a interface (servida pelo Vite) não mostra o Atendimento, porque `/auth/me` ainda não traz `features.support`, nem o item WhatsApp de Integrações. A regra do log do nginx vale depois de recarregar o nginx. Depois da publicação: conectar a conta (passo a passo acima), configurar o webhook e trocar uma mensagem de ida e volta com um celular real.

Fase 3: o mesmo rebuild e `orvya:setup` aplicam a migration `2026_11_18_100000` (e as tabelas novas em `rls.sql`), e o agendador passa a rodar `support.outreach` a cada 10 min. As mensagens chegam **desligadas**. Antes de ligar:
1. Aprovar os textos dos modelos e enviá-los à Meta pela tela de Recomendados, depois esperar a aprovação.
2. Publicar a Política de Privacidade com o trecho das mensagens automáticas.
3. Conferir a régua de inadimplência, porque os dias do atraso vêm dela.

Depois de ligar, o aviso do primeiro acesso aparece na Área de trabalho para quem tem celular na conta.

Remoção do assistente de IA e dos chats do site e do app (01/12/2026): o rebuild e `orvya:setup` aplicam a migration `2026_12_01_110000_remove_support_assistant_and_site_chat`, que:

- apaga as conversas dos canais `SITE` e `APP` com as mensagens e os contatos que só tinham essas conversas; o contato que também conversa pelo WhatsApp fica, sem o vínculo `APP` (o WhatsApp refaz o vínculo pelo celular na próxima mensagem); os registros de auditoria dessas conversas ficam;
- derruba `SupportVerification`, `SupportAction` e `SupportAiCall` e as colunas `assistantState`, `verifiedUserId`, `verifiedAt`, `nudgedAt`, `typingUntil`, `visitorTokenHash` e `origin` de `SupportConversation`;
- deixa as regras do banco só com o canal `WHATSAPP` e os vínculos `PHONE_MATCH` e `VERIFIED`;
- apaga `support.assistant`, `support.assistant.budgetNotice` e `support.siteChat` de `GlobalSetting`.

O Horizon deixa de subir o supervisor `support` (fila `orvya-support`): a variável `HORIZON_SUPPORT_PROCESSES` no `docker-compose.yml` e no `.env.example` não é mais lida. As rotas `GET/PUT superadmin/support/assistant` e `/public/site/chat*` saíram (404), e `GET /public/site` não traz mais a chave `chat`. As conversas antigas do WhatsApp respondidas pela IA continuam com as mensagens do autor `AI` (rótulo "IA"); os eventos do assistente ficam em Atividades, fora da linha do tempo.

## Pendências

- **Teste com a conta real não executado.** *Comportamento atual:* o contrato foi exercitado com o `WhatsAppMetaFake`. *Risco:* médio no primeiro uso. *Próximo passo:* conectar o número da plataforma, configurar o webhook, mandar uma mensagem de um celular, responder pelo Atendimento e conferir os ✓✓.
- **Modelos recomendados do atendimento: textos aprovados em 13/11/2026.** `orvya_retomar_atendimento` e `orvya_resposta_equipe` (Utilidade, pt_BR) vão para a Meta pelo botão **Recomendados** em Atendimento › WhatsApp › Modelos, com a conta conectada (a versão em produção já envia estes dois).
- **Política de Privacidade.** Publicada em 13/11/2026 (versão 2026-11-13) com os trechos do atendimento pelo WhatsApp (4.7, 7.2 e 8) e das mensagens automáticas (4.7). A versão no site (2026-11-25, revisão 3) ainda descreve o chat "Suporte Orvya" do site e do app (4.7 e 9.3, com `orvya.chat` e `orvya.supportChat.seen`): com a remoção de 01/12/2026, o texto precisa ser revisto no site, fora deste repositório, e o widget do chat precisa sair do site (o endpoint já responde 404).
- **Perguntas da seção 9 do pedido sem resposta:** valem os padrões (retenção de 12 meses, horário "dias úteis, das 9h às 18h", modelos escritos pela sessão e aprovados antes do envio, nenhum código pelo WhatsApp: os códigos vão por e-mail (o SMS saiu em 22/11/2026); os avisos da conta pelo WhatsApp são as mensagens automáticas da fase 3, só com o aceite no app).
- **Fase 3: envio dos modelos à Meta depois da publicação.** Os textos dos 12 modelos das jornadas (8 de Utilidade e 4 de Marketing) foram aprovados pelo responsável em 13/11/2026. A API em produção ainda tem só os 2 recomendados do atendimento: depois do rebuild, enviar em Atendimento › WhatsApp › Modelos › Recomendados e esperar a aprovação da Meta (minutos a algumas horas).
- **Fase 3: custo (conferido em 13/11/2026).** A Meta cobra por mensagem entregue. Brasil: Utilidade e Autenticação a 0,68 centavo de dólar (taxa de referência da Meta desde 1º/7/2026); Marketing perto de US$ 0,0625 (valor de guias de terceiros que citam a tabela da Meta; a tabela oficial está nos arquivos CSV e PDF da página de preços). Contas brasileiras podem ser cobradas em reais pela Facebook Brasil desde julho de 2026 (migração obrigatória até 30/6/2027). Desde 1º/10/2026, as mensagens de atendimento (texto livre, inclusive as respostas da equipe) e os modelos de Utilidade dentro da janela de 24 h também são cobrados, ao preço de Utilidade; as de atendimento têm 1.000 grátis por mês por número. A janela gratuita de 7 dias dos anúncios que levam ao WhatsApp continua isenta. Antes de ligar as jornadas de marketing, conferir os valores na tabela oficial.
- **Fase 3: categoria.** A Meta pode reclassificar um modelo de Utilidade como Marketing; o webhook avisa e a tela mostra. Nesse caso, revise o texto.
- **Campanhas: envio dos modelos à Meta depois da publicação.** Os textos dos 7 modelos de campanha foram aprovados pelo responsável em 17/11/2026 (prévias com os valores da Black November na página de revisão da sessão). Depois do rebuild, enviar em Atendimento › WhatsApp › Modelos › Recomendados › Campanhas e ofertas e esperar a aprovação da Meta. Ainda não há arte no cabeçalho (o editor só cria cabeçalho de texto, e Enviar modelo bloqueia modelo com arquivo) nem envio para um público: cada modelo sai uma conversa por vez.
- **Acessibilidade de componentes compartilhados:** o axe aponta, nas telas de Integrações, a ordem dos títulos (os títulos de `Card` são de nível 3 logo abaixo do `h1`) e o cabeçalho vazio da coluna de ações da `Table`. Vêm do design system, não das telas novas.

## Rascunho para a Política de Privacidade (não publicado)

Proposta para a Política de Privacidade, publicada no site (fora deste repositório desde a saída do site do app). Os trechos do WhatsApp (fase 1) e das mensagens automáticas (fase 3) foram publicados em 13/11/2026, com o 7.2 e o 8 valendo também para os avisos. Os rascunhos do assistente virtual e do chat do site e do app saíram com a remoção de 01/12/2026.

**4.7. Registros técnicos e atendimento** (acrescentar ao fim do parágrafo atual):

> O suporte da Orvya também atende pelo WhatsApp, no número oficial da plataforma. Nesse canal tratamos o número de celular, o nome do perfil do WhatsApp, o identificador que o WhatsApp atribui à conta, as mensagens, os arquivos e a localização enviados, a situação de entrega e leitura das mensagens e a avaliação do atendimento. Quando o celular coincide com o de um usuário cadastrado, a equipe pode ver o nome dele e os escritórios a que pertence, sem que o número sirva de prova de identidade. Pedidos que envolvam dados de processos, clientes ou documentos de um escritório são encaminhados ao próprio escritório. As conversas e os arquivos ficam guardados por 12 meses depois da última mensagem, salvo pedido de exclusão ou necessidade de conservação prevista na seção 11.3.

**7.2. Fornecedores necessários à operação** (acrescentar):

> No atendimento pelo WhatsApp, a Meta Platforms (WhatsApp Business) atua como operadora do canal: recebe as mensagens e os arquivos trocados com o suporte para entregá-los, nos termos da Cloud API do WhatsApp Business. A Orvya não usa as mensagens do atendimento para treinar modelos de inteligência artificial.

**8. Tratamento e transferência internacional** (acrescentar ao primeiro parágrafo):

> As mensagens do atendimento pelo WhatsApp passam pela infraestrutura da Meta, que pode estar fora do Brasil, inclusive nos Estados Unidos.

### Acréscimos da fase 3 (mensagens automáticas)

**4.7. Registros técnicos e atendimento** (acrescentar depois do parágrafo do WhatsApp):

> Ao concluir o cadastro, e também ao ativar no aplicativo, a pessoa passa a receber, pelo WhatsApp oficial da Orvya e no celular informado na conta, os avisos da conta e da assinatura do escritório (boas-vindas, fim do teste, faturas, vencimentos, pagamentos e acesso). Quem também aceitar recebe novidades, dicas de uso e ofertas, no máximo uma vez por semana. O aceite fica registrado com a data e o texto aceito e pode ser retirado a qualquer momento em Meu perfil › Notificações ou respondendo PARAR na conversa. A recusa também fica registrada, para que as mensagens não voltem a ser enviadas. Os avisos usam o nome da pessoa, o nome do escritório e o valor e o vencimento das faturas da assinatura. Os avisos da conta se apoiam na execução do contrato; as novidades e ofertas, no consentimento.
