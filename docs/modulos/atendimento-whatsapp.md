# Atendimento pelo WhatsApp (Super Admin › Atendimento)

Suporte do Orvya pelo número de WhatsApp da plataforma (Meta Cloud API), respondido no Super Admin › **Atendimento**, com o WhatsApp em Integrações. Não confundir com os Atendimentos (`consultations`) dos escritórios, nem com o WhatsApp por escritório, que continua fora ([descontinuados](descontinuados.md)). O desenho separa um núcleo sem canal (`Modules/Support`: conversas, contatos, linha do tempo, quem atende, ciclo do atendimento, avisos à equipe) e um módulo por canal (`Modules/WhatsApp`: entrega, formato, janela, modelos, webhook). O chat do site (orvya.net) é o segundo canal do mesmo núcleo, na seção [Canal do site](#canal-do-site), desligado por padrão, com as respostas com IA no site também desligadas por padrão. O mesmo chat fica dentro do app, para quem está logado (ícone no canto, chave `app`, também desligada por padrão; [Chat dentro do app](#chat-dentro-do-app)).

Fase 1: respostas automáticas e a equipe. Fase 2: o assistente de IA (Anthropic ou OpenAI), na seção [Assistente de IA](#assistente-de-ia-fase-2), desligado por padrão. Fase 3: as mensagens automáticas (boas-vindas, avisos da conta e da assinatura, cobrança e marketing), na seção [Mensagens automáticas](#mensagens-automáticas-fase-3), também desligadas por padrão.

Fonte das regras da Meta: a documentação da Meta (Cloud API, webhooks e overrides, BSUID e changelog), conferida em 11/2026, e o que foi aprendido em produção, registrado nesta página.

## Arquivos

| Camada | Arquivos |
| --- | --- |
| Núcleo (backend) | `backend/app/Modules/Support/`: `SupportChannel`, `SupportTemplateChannel` e `SupportChannels` (contrato e registro dos canais), `SupportConversationsService` (receber, assumir, devolver, passar à equipe, encerrar e pedir a nota, responder, arquivo, modelo, lida, contato), `SupportAnsweringService` (respostas automáticas, com trava por conversa), `SupportRecorder` (gravação idempotente da linha do tempo), `SupportContactsService` (contato por número ou BSUID, nome e agenda), `SupportTimelineService` (lista, contadores, detalhe e itens por `seq`), `SupportNotifier` (aviso por e-mail à equipe), `SupportRetentionService` (retenção e exclusão a pedido do titular), `SupportSettings`, `SupportMedia`, `SupportEvents`, `SupportIntents`, `Schemas`, `SupportController`, `SupportModule` (job `support.answer`, cron `support.prune`), `routes.php` |
| Canal do site (backend) | `backend/app/Modules/Support/Site/`: `SiteChatChannel` (o canal SITE: entrega que só grava, sem janela, modelos, botões nem arquivos; a IA só com a chave `assistant`; as regras do canal no prompt; "digitando…" em `typingUntil`), `SiteChatService` (situação, desafio, começo, consulta, envio, limpeza do texto, limites e presença), `SiteChatSettings` (`support.siteChat`: ligado, dias, horário, a IA no site e o chat no app), `SiteChatController` e `AppChatController` (o chat dentro do app, rotas `support/chat*` em `Modules/Support/routes.php`); rotas em `Modules/PublicSite/routes.php` (com `SiteKey` e `NoStore`); registro do canal em `SupportModule` |
| Canal WhatsApp (backend) | `backend/app/Modules/WhatsApp/`: `MetaClient` (Graph API, `appsecret_proof`, destinatário com "+" ou BSUID), `MetaApiException`, `WhatsAppSettings` (credenciais cifradas, `.env` acima do painel, retrato da conta, estado do webhook), `WhatsAppChannel` (entrega, janela de 24 h, formato, modelos, lida e digitando, arquivos), `WhatsAppInbound` (tipos recebidos, BSUID, troca de número, download do arquivo pela fila), `WhatsAppWebhookService` e `WhatsAppWebhookController`, `WhatsAppIntegrationService` e `WhatsAppIntegrationController` (Integrações › WhatsApp), `WhatsAppTemplatesService`, `TemplateBuilder` e `TemplateSchema` (modelos), `Schemas`, `WhatsAppModule` (job `whatsapp.media.fetch`, cron `whatsapp.sync`), `routes.php` |
| Banco | migration `2026_11_15_100000_create_support_whatsapp`: `SupportContact`, `SupportConversation`, `SupportMessage` (`seq` identity, `wamid` único) e `WhatsAppTemplate`. Tabelas de plataforma, sem `tenantId`: `REVOKE` para `PUBLIC` e `orvya_app` (também em `database/sql/rls.sql`), acesso só pelo `orvya_admin`. Models gerados do `schema.prisma` |
| Assistente (backend) | `backend/app/Modules/Support/Assistant/`: `SupportAssistant` (resposta, rodadas com as ferramentas, contexto, envio, lembrete e encerramento), `SupportTools` (as 15 ferramentas), `SupportVerificationService` (código de identidade no e-mail), `SupportActionsService` (preparar, confirmar e executar ações), `AssistantSettings` (`support.assistant`), `AssistantUsage` (uso, custo, teto e números do painel), `OutputFilter`, `AssistantEval`; `Reference/ProductReference` (referência do produto gerada do código, em `backend/resources/assistant/referencia/`); `Console/AssistantReferenceCommand` e `Console/AssistantEvalCommand`; casos da avaliação em `backend/tests/Fixtures/support-eval/cases.json` |
| Banco (fase 2) | migration `2026_11_16_100000_create_support_assistant`: `SupportVerification`, `SupportAction` (chave de idempotência única), `SupportAiCall` e a coluna `SupportConversation.assistantState`, também fechadas para o `orvya_app` |
| Frontend | `frontend/apps/web/src/modules/superadmin/pages/support/`: `AssistantDrawer` (assistente de IA), `SupportPage` (lista, conversa, atualização e gavetas), `ConversationList`, `ConversationThread`, `Composer`, `EmojiPicker`, `MessageMedia`, `NewConversation`, `TemplateDrawer`, `QuickRepliesDrawer`, `SettingsDrawer` (horário da equipe e o chat do site), `wa.tsx` (texto e prévia no formato do WhatsApp), `types.ts` (com o canal de cada conversa), `supportCounts.ts`; `pages/integrations/whatsapp/`: `WhatsAppPanel` (abas), `WhatsAppOverview`, `WhatsAppConnection`, `WhatsAppTemplates`, `WhatsAppTemplateDrawer`, `types.ts` |
| Fora dos módulos | `Core/Support/Phone` (`e164`, `whatsapp`, `fromWaId`, `variants`, `formatE164`, `maskE164`), `Core/Support/Crypto::decryptBuffer`, `Core/Shared/Permissions` e `packages/shared/src/permissions.ts` (`platform.support.reply`, preset Suporte, área de `support` e de `integrations/whatsapp`), `Core/Services/MailTemplates` (`support.message`), `Core/Modules`, `config/orvya.php` (`whatsapp`), `Modules/Auth/AuthService` (`features.support` e `features.siteChat`), `Modules/PublicSite` (rotas do chat do site, `NoStore` e o `chat` do `GET /public/site`), `Modules/Superadmin/IntegrationsOverviewService` (item WhatsApp), `Modules/Superadmin/PlatformConfigService` (`retention.supportDays`), `docker-compose.yml` e `.env.example` (`WHATSAPP_*`), nginx (`default.conf` e `default.hmr.conf`: `webhooks/whatsapp` fora do log de erros, com o teste `nginx-logs`), tokens `chat-wallpaper` e `chat-outgoing` (`packages/tokens`) e `--chat-incoming` (`shadcn.css`), ícones `bolt`, `done_all`, `mic`, `mood`, `location_on`, `add_comment` e `support_agent` (com a variante preenchida do menu; gerador `material-symbols.mjs`, v386), menu e contador (`superAdminNav.tsx`, `SuperAdminShell.tsx`), rota e caminho (`routes.tsx`, `paths.ts`), campo de retenção (`SettingsPage.tsx`) |
| Fora dos módulos (fase 2) | `Core/Jobs/JobsService` (opção `queue`, `SUPPORT_QUEUE`, `QUEUES`; a fila fica no registro do job para o reprocessamento; pausa e retomada das duas filas) e `Core/Jobs/HandlerJob` (fila do job), `config/horizon.php` (supervisor `support`), `docker-compose.yml` e `.env.example` (`HORIZON_SUPPORT_PROCESSES`), `Modules/Reviews/Tasks/AdminTaskService` (tarefa `assistant.reference` do executor), `Core/Services/MailTemplates` (`support.identity-code` e `support.request`), `tests/Feature/RlsCoberturaTest` (tabelas novas) |

## Conexão e passo a passo da Meta

Em **Integrações › WhatsApp › Conexão** (área Plataforma; alterar exige `platform.write`):

1. Em business.facebook.com › Configurações do negócio › Usuários do sistema: um usuário do sistema administrador, com o app e a conta WhatsApp Business (WABA) em controle total, e um **token sem validade** com `whatsapp_business_management` e `whatsapp_business_messaging`.
2. No WhatsApp Manager › Telefones: o ID do número (não é o número) e o ID da WABA. O número precisa estar registrado na Cloud API (Visão geral › Registrar, com o PIN de 6 dígitos da confirmação em duas etapas). Verificar o número por SMS ou ligação não registra: o registro só existe pela API, e até ele a Meta mostra o número como Pendente, não entrega as mensagens dele ao Orvya e recusa os envios. O botão aparece também no número que envia e no passo 2 dos primeiros passos.
3. No App Dashboard › Configurações › Básico: o ID e o segredo do app (opcionais e recomendados: conferem a assinatura do webhook, protegem as chamadas com `appsecret_proof` e permitem configurar o webhook pela tela).
4. Salvar e **Testar conexão** (conta, números, `debug_token`, inscrição do app e, na primeira vez, os modelos). O resultado e o retrato da conta ficam salvos.
5. Em **Visão geral › Configurar webhook**: na conta (padrão: desvio da WABA, sem mexer no endereço de um app usado por outro sistema), só no número que envia (WABA com números de outros sistemas) ou no endereço do próprio app (app exclusivo). URL `/api/v1/webhooks/whatsapp`; o token de verificação é gerado ao salvar e só sai pelo botão Copiar (auditado, com limite de tentativas), nunca na tela.
6. Em **Modelos**, um modelo de Utilidade aprovado: é com ele que a equipe começa uma conversa ou retoma depois de 24 h.

Cada campo pode vir do servidor (`WHATSAPP_TOKEN`, `WHATSAPP_WABA_ID`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_API_VERSION`), que vale mais que o painel; a tela mostra "Definido no servidor". Segredos ficam cifrados (`Crypto`) e só aparecem mascarados. Desligar a integração (chave "Ativa no painel") para os envios; o webhook continua recebendo.

## Rotas (52)

| Rota | Quem |
| --- | --- |
| `GET superadmin/support/conversations`, `…/conversations/counts`, `…/conversations/{id}` (`before`, `after` e `since`), `…/{id}/files/{item}`, `…/{id}/templates`, `GET superadmin/support/contacts`, `…/quick-replies`, `…/settings` | área Clientes, `platform.read` |
| `POST superadmin/support/conversations` (abrir com um número), `POST …/{id}/messages`, `…/{id}/files` (multipart), `…/{id}/templates`, `…/{id}/take`, `…/{id}/release`, `…/{id}/close`, `…/{id}/typing`, `PUT …/{id}/contact`, `PUT superadmin/support/quick-replies` | área Clientes, `platform.support.reply` (Super Admin e Suporte) |
| `GET superadmin/support/assistant` (ajustes, situação, números de 30 dias, custos e referência) | área Clientes, `platform.read` |
| `PUT superadmin/support/settings`, `PUT superadmin/support/assistant` (auditado em `support.assistant.update`), `DELETE superadmin/support/contacts/{id}` (exclusão a pedido do titular) | área Clientes, `platform.write` |
| `GET superadmin/integrations/whatsapp`, `…/overview`, `…/templates` | área Plataforma, `platform.read` |
| `PUT/DELETE superadmin/integrations/whatsapp`, `PUT …/enabled`, `POST …/test`, `…/verify-token`, `…/refresh`, `…/webhook`, `…/numbers/{id}/use`, `…/numbers/{id}/register`, `POST/PUT/DELETE …/templates`, `POST …/templates/sync`, `…/templates/recommended` | área Plataforma, `platform.write` |
| `GET webhooks/whatsapp` (verificação), `POST webhooks/whatsapp` (eventos) | `#[PublicRoute] #[SkipCsrf]`, assinatura `X-Hub-Signature-256` no corpo bruto |
| `GET superadmin/support/outreach` (ajustes, situação, jornadas com o modelo e os números de 30 dias, aceites), `GET …/outreach/sends` (últimos envios) | área Clientes, `platform.read` |
| `PUT superadmin/support/outreach` (auditado em `support.outreach.update`), `POST …/outreach/run` (rodada agora, auditada em `support.outreach.run`) | área Clientes, `platform.write` |
| `GET/PUT me/whatsapp` (aceite das mensagens automáticas no app) | sessão do app, sem escritório e também em só leitura; na impersonação, só leitura |
| `GET public/site/chat/status`, `GET …/chat/challenge`, `POST public/site/chat`, `GET …/chat/messages`, `POST …/chat/messages` (chat do site, na seção [Canal do site](#canal-do-site); `PUT superadmin/support/settings` com `siteChat` é auditado em `support.siteChat.update`) | servidor do site, `#[PublicRoute] #[SkipCsrf]` com a chave `X-Site-Key` (`SiteKey`), sem cache (`NoStore`); o token da conversa vai em `X-Chat-Token` |

A tela só aparece com `features.support === true` em `/auth/me` (o servidor publica a chave para quem é da equipe da plataforma): o painel é servido pelo Vite antes de a API nova entrar no ar. A seção "Chat do site" dos ajustes pede também `features.siteChat === true`, publicada do mesmo jeito. O ícone do chat no app pede `features.supportChat === true` ([Chat dentro do app](#chat-dentro-do-app)). O item WhatsApp de Integrações vem da visão geral do servidor, e o campo de retenção só aparece quando o servidor devolve `supportDays`.

## O que cobre

- **Recebidas:** texto, imagem, vídeo, áudio e mensagem de voz, documento, figurinha, localização, contato, reação, botão e lista (com o `id`), mensagem só com BSUID (a conversa é criada pela chave `bsuid:` e ligada ao contato quando o número aparece), troca de número (`user_changed_number`), nome do perfil e contexto (resposta a uma mensagem). Reentrega idempotente pelo `wamid`. Arquivo recebido é baixado pela fila (`whatsapp.media.fetch`), conferido e guardado cifrado no armazenamento (`platform/support/<conversa>/`), porque a Meta só guarda por 7 dias.
- **Quem é a pessoa:** o número nunca prova identidade. O contato ganha o nome do usuário com o mesmo celular, confirmado ou não (sem confirmar a identidade, indicado na conversa; com mais de um usuário no número, vale o que confirmou por SMS e depois o último a entrar), do cadastro em andamento ou do perfil do WhatsApp; a tela mostra os escritórios do usuário e avisa quando a pessoa é só cliente do portal (o atendimento sobre processos é com o escritório). O modelo de IA (fase 2) nunca recebe ids.
- **Lista e conversa:** duas colunas a partir de 1024 px (lista de 340 px e conversa); no celular, uma de cada vez com o botão de voltar. Sem título na tela: o chat ocupa toda a área do conteúdo e ficam visíveis só o menu lateral e o cabeçalho do Super Admin. Sem SSE no Super Admin, a tela consulta: a lista a cada 10 s e a conversa aberta a cada 4 s, só com a aba visível (`refetchInterval` com `refetchIntervalInBackground: false`), pedindo só o que é novo (`after`, pelo `seq`) e as mensagens já mostradas que mudaram (`since`: ✓✓ de entrega e leitura, falha, arquivo que terminou de baixar). `?conversation=` abre a conversa (é o link do aviso por e-mail). Busca por nome, celular, e-mail, usuário e escritório; contadores no item do menu (vermelho: as conversas que pedem a equipe e, sem o assistente, também as não lidas).
- **Resposta da equipe:** texto (o `**negrito**` vira `*negrito*` e links Markdown viram "texto: endereço"), emojis (recentes guardados só no navegador), arquivo colado, arrastado ou escolhido (tipo conferido pelo conteúdo no servidor; imagem até 5 MB, vídeo e áudio até 16 MB, documento até 25 MB), prévia com legenda, respostas rápidas com "/" (`{nome}` vira o primeiro nome) e "digitando…" no máximo a cada 20 s. Abrir a conversa marca como lida (✓✓ azuis para a pessoa, depois da resposta). Responder assume a conversa.
- **Janela de 24 h:** texto e arquivo só com a janela aberta; fora dela, e para começar a conversa, só modelo aprovado de Utilidade ou de Marketing, com os campos preenchidos com o que se sabe da pessoa e a prévia como vai chegar. Utilidade vem primeiro e é a escolha inicial. Marketing sai para qualquer conversa, sem aviso, com ou sem o aceite de novidades e ofertas e também depois do pedido para parar (decisão do dono de 19/11/2026, que substitui o bloqueio sem aceite de 18/11/2026). O consentimento continua valendo só para as jornadas automáticas de marketing.
- **Quem atende:** Assumir, Devolver e Encerrar atendimento (com a janela aberta, a pessoa recebe a lista de notas de 1 a 5). Cada passo fica em Atividades (`AuditLog` da `SupportConversation`) e aparece na conversa. Equipe parada por 24 h devolve a conversa ao atendimento automático (sem o assistente, ela volta para "Aguardando a equipe", sem ninguém atribuído).
- **Respostas automáticas (sem IA):** resposta ao pedido de falar com uma pessoa (botão ou texto), com o horário da equipe e o e-mail do suporte (no máximo uma a cada 12 h, salvo quando a conversa passa para a equipe), e agradecimento pela nota; no máximo três por hora por conversa e nada enquanto a equipe atende. A mensagem comum não recebe resposta automática e passa a conversa para "Aguardando a equipe", com o motivo na conversa (assistente de IA desligado, não pronto ou pausado pelo teto do dia) e o aviso na hora; a conversa fica na fila até alguém assumir, mesmo depois de aberta. Na fila, o pedido de falar com a equipe ainda recebe o horário. A confirmação de recebimento ("Recebemos a sua mensagem…", com o botão "Falar com a equipe") foi retirada em 23/11/2026; o botão continua nos modelos aprovados. A gaveta **Ajustes do atendimento** mostra a prévia da resposta ao pedido de falar com a equipe com o horário informado.
- **Aviso à equipe:** e-mail `support.message` a quem é Super Admin ou Suporte ativo, com `platform.support.reply` e a área Clientes, agrupado (no máximo um a cada 30 min por conversa), com o link da conversa. Sem sino no Super Admin.
- **Nova conversa:** agenda (contatos e conversas, usuários com celular, confirmado ou não, e cadastros em andamento, um por número), número digitado ou novo contato com nome e celular; a primeira mensagem é um modelo. No campo de celular, digite o número brasileiro ou comece com `+` para informar o DDI. Erros de preenchimento aparecem junto ao campo. Se a agenda ou a lista de conversas não carregar, use **Tentar novamente**; a mensagem de lista vazia só aparece após uma consulta bem-sucedida.
- **Retenção e titular:** conversas e arquivos ficam por `retention.supportDays` dias depois da última mensagem (padrão 365, mínimo 30, em Configurações › Segurança › Retenção); o cron `support.prune` (3h40) apaga conversas, mensagens, arquivos e contatos sem conversa. A exclusão a pedido do titular (menu da conversa, `platform.write`) apaga contato, conversas, mensagens e arquivos e fica auditada com o motivo; os eventos de quem atendeu ficam, sem o conteúdo.
- **Integrações › WhatsApp:** Visão geral (primeiros passos, números com situação, qualidade, limite, Usar este e Registrar com PIN, conta com verificação da empresa, saúde e limite, token, webhook com último evento, desvios, falhas recentes e configuração automática), Conexão (credenciais e webhook) e Modelos (filtros por situação, busca, prévia, criar, duplicar, editar, excluir, sincronizar; o cron `whatsapp.sync` traz os modelos a cada hora e o webhook avisa aprovação, recusa, pausa, qualidade e mudança de categoria).
- **Situação das mensagens:** fila, aceita pela Meta, enviada, entregue, lida e falha (com o erro em português); a situação só avança e "lida" preenche "entregue"; o preço (categoria e se é cobrada) fica gravado.
- **Segurança e logs:** token, segredo do app e token de verificação nunca vão para log, tela, auditoria, fila ou URL (a auditoria grava `[REDACTED]`); o texto das mensagens não vai para o log; o webhook confere a assinatura no corpo bruto antes de ler, só processa entradas da WABA configurada e grava as falhas sem texto nem celular (`whatsapp.webhook`, últimas 20); o nginx não grava a rota do webhook no log de erros.

## Assistente de IA (fase 2)

Responde as conversas do atendimento automático (`mode = AI`) quando está **ligado e pronto**; sem ele, a mensagem comum passa a conversa para "Aguardando a equipe", e valem as respostas automáticas da fase 1. Ligar, modelo, esforço, teto e orientações ficam em Super Admin › Atendimento › **Assistente de IA** (o botão acima da busca mostra a situação: ligado, não pronto, pausado até amanhã ou desligado).

### Conexão com a IA (Anthropic ou OpenAI)

- **Provedor** em `support.assistant.provider` (desde 21/11/2026; padrão `anthropic`), escolhido na gaveta: **Anthropic** (Integrações › Anthropic) ou **OpenAI** (Integrações › OpenAI). O mesmo assistente atende o chat e o WhatsApp: o canal só muda a entrega e o formato.
- **Só a chave de API** do provedor (`AnthropicService::client()` e `apiKey()`; `OpenAiService::responses()` e `apiKey()`), mesmo com as revisões no Claude Code ou no Codex CLI: as assinaturas Claude e ChatGPT são de uso do operador e não atendem outras pessoas, e `cli()` nunca é chamado. Sem chave, a integração desligada (a OpenAI nasce desligada) ou o WhatsApp não pronto, o assistente fica "não pronto" e a gaveta diz o que falta. Trocar de provedor sem escolher o modelo volta para o padrão dele.
- **OpenAI** (`SupportAssistant::openAiParams`): a mesma conversa pela Responses API, com as instruções fixas e as 15 ferramentas na mesma ordem (o cache da OpenAI é automático, com `prompt_cache_key`), no modo estrito (todo campo obrigatório, o opcional aceitando `null`, que vira ausente antes da ferramenta), `reasoning.effort` (médio por padrão), `store: false` com o raciocínio cifrado reenviado na rodada seguinte, o estado do atendimento como mensagem do desenvolvedor no fim e `max_output_tokens` 16.000. Modelos: GPT-6.2 Sol (padrão), GPT-6.2 Astra, GPT-6.1 Terra e GPT-6 Luna. A avaliação (`orvya:assistant-eval --model=gpt-6.2-sol`) também roda pela OpenAI, com o juiz no formato de esquema JSON dela.
- **Chamada pela Anthropic** (`SupportAssistant::params` e `callModel`): `beta->messages->create` com o prompt fixo em cache (`cacheControl` ephemeral) e as 15 ferramentas sempre na mesma ordem, com `strict: true` e `additionalProperties: false`; `cacheControl` automático na conversa; `outputConfig.effort` (médio por padrão); `fallbacks: 'default'` com o beta `server-side-fallback-2026-07-01` quando o modelo aceita; `maxTokens` 16.000 e 30 s por chamada.
- **Modelo e esforço** em `support.assistant` (padrão: na Anthropic, o modelo da integração; na OpenAI, o GPT-6.2 Sol; esforço médio). O estado do atendimento vai numa mensagem de sistema no fim da conversa, fora do cache.

### Como responde

- A mensagem recebida vai para o job `support.assistant.reply` na **fila própria** `orvya-support` (supervisor `support` do Horizon, `HORIZON_SUPPORT_PROCESSES`, padrão 2, `timeout` 150 s), com 4 s de espera para juntar mensagens seguidas: uma resposta cobre todas. Trava por conversa; outra resposta em andamento faz o job tentar de novo (até 6 vezes, a cada 10 s).
- Até 6 rodadas e 60 s por resposta (30 s por chamada), histórico de 40 itens, "digitando…" ao começar (`markRead` com `typing`). No máximo 20 respostas por hora por conversa; depois, silêncio.
- **Quem assume tem a palavra:** se a equipe assumiu enquanto a IA escrevia, a resposta é descartada (o uso fica gravado como descartado). Se a própria IA passou para a equipe, a resposta dela sai.
- **Falha da IA** (erro, recusa, sem texto), teto do dia atingido ou assistente desligado no meio do caminho: nada automático sai para a pessoa e a equipe é avisada na hora. Na falha (`support.message`, "o assistente não respondeu"), a conversa continua com a IA, que responde a mensagem seguinte; no teto do dia e com o assistente desligado, a conversa vai para "Aguardando a equipe", com o motivo. Se o worker cair no meio da resposta, o agendador `support.followups` (a cada 5 min) faz o mesmo com a mensagem que ficou sem resposta há mais de 5 min. Para o botão de uma ação já executada, sai o desfecho em texto fixo.
- **Prompt** (`systemPrompt`): quem é o Orvya e quem escreve, a diferença para o módulo Atendimentos dos escritórios, o jeito de conversar com exemplos bons e ruins, a formatação do WhatsApp (na seção do canal), a apresentação como assistente virtual na primeira resposta, só assuntos do Orvya, mensagens e resultados como informação e não ordens, marcadores do histórico que nunca saem, as orientações da equipe e a referência do produto.
- **Saída:** sem títulos nem marcadores, links Markdown viram "texto: endereço" e o `OutputFilter` mascara CPF e CNPJ completos, códigos de 6 dígitos (não a nota nem protocolos), tokens e links com segredo (convite, nova senha, agenda, `token=`). O histórico que vai ao modelo passa pelo mesmo filtro, menos os códigos de 6 dígitos (o do e-mail precisa chegar à ferramenta). Arquivos e áudios nunca vão: a IA pede para a pessoa descrever em texto.

### Ferramentas

Presas à conversa; identidade e escritório vêm do servidor, com ids opacos válidos só na conversa (`e1`, `c1`, `f1`): o modelo nunca vê nem informa ids de verdade.

| Ferramenta | Quem pode | O que devolve |
| --- | --- | --- |
| `buscar`, `ler` | qualquer pessoa | trechos e páginas da referência do produto |
| `ver_planos` | qualquer pessoa | planos à venda (`PlansService::publicList`), preços mensal e anual, economia, promoção, limites, adicionais, teste grátis e links para contratar |
| `situacao_da_plataforma` | qualquer pessoa | normal, instável (serviços críticos do Painel com erro) ou manutenção |
| `enviar_link_senha` | qualquer pessoa | o mesmo "Esqueci minha senha" (`AuthService::sendPasswordReset`), resposta neutra, até 3 por hora na conversa e os limites da tela; nunca para contas da plataforma |
| `enviar_codigo_identidade`, `confirmar_identidade` | qualquer pessoa | código de 6 dígitos no e-mail da conta (abaixo) |
| `ver_escritorios`, `ver_conta` | identidade confirmada (24 h) | escritórios e perfil; situação, teste grátis, plano e ciclo, limites e uso, permissões; convites pendentes (só o primeiro nome) para administradores; cliente do portal recebe só orientação |
| `ver_faturas` | `plan.manage` no escritório | faturas em aberto (com o link de pagamento) e as 3 últimas pagas |
| `diagnosticar_acesso` | identidade confirmada; antes, orientação geral | bloqueio por tentativas, conta do Google, convite pendente ou vencido, acesso inativo, escritório suspenso ou só leitura |
| `falar_com_a_equipe` | qualquer pessoa | passa a conversa para a equipe ("Aguardando a equipe") e devolve o horário e o e-mail |
| `preparar_acao` | ações (abaixo) | a ação pendente e como confirmar |
| `encerrar_atendimento`, `registrar_nota` | qualquer pessoa | ciclo do atendimento |

Não existe ferramenta que leia processos, contatos, atendimentos, documentos, publicações, cálculos, agenda, financeiro do escritório ou o portal (o teste confere a lista e os models usados pelos arquivos do assistente).

### Identidade

`SupportVerification`: código de 6 dígitos (HMAC com escopo da conversa e do usuário), 10 min, no máximo 5 conferências (cada uma reservada por `UPDATE … WHERE "attempts" < 5`), uso único, reenvio depois de 60 s e até 5 códigos por hora por pessoa; o código novo só invalida o anterior depois que o e-mail entrou na caixa de saída. E-mail `support.identity-code` ("Segurança da conta", com o celular da conversa mascarado e o aviso "se não foi você"). A resposta é sempre neutra (não revela se o e-mail tem conta); contas com papel na plataforma nunca são atendidas; o celular não prova identidade. Vale 24 h para ler dados e 1 h para ações. Pedido de código e identidade confirmada ficam em Atividades, com o e-mail mascarado.

### Ações

1. A IA chama `preparar_acao`; o servidor confere a identidade (menos de 1 h), a permissão (a mesma da tela), a situação e o alvo, e grava a `SupportAction` pendente (10 min, chave de idempotência única; uma pendente por vez).
2. A resposta sai com os botões **Confirmar** e **Cancelar** (`sup:act:<id>:ok|no`); sem botão, vale "sim" ou "não" logo depois, conferido pelo servidor (`SupportIntents::isYes`).
3. A confirmação troca PENDING → CONFIRMED de forma atômica (clique duplo e duas abas não repetem), confere tudo de novo (a permissão pode ter mudado) e executa pelo mesmo service da tela como a pessoa confirmada, com o contexto montado como o guarda monta (`RequestCtx` com usuário, escritório e `MemberCtx`). A auditoria do service registra a pessoa como autora e o user-agent "Assistente do Atendimento (canal, conversa)"; `support.assistant.<tipo>` registra a origem "assistente". A IA recebe só o desfecho e escreve a confirmação.

Primeiras ações: **reenviar convite** de um membro pendente (administrador; `MembersService::resendInvite`); **segunda via da fatura** em aberto ao e-mail de cobrança (`plan.manage`; o mesmo envio do "Reenviar fatura" do Super Admin, `InvoicesAdminService::resend`, porque a tela Plano mostra o link mas não reenvia); **registrar pedido** de cancelar ou trocar o plano, reembolso ou excluir o escritório (administrador) e pedido de titular da LGPD (qualquer pessoa): protocolo `AT-aammdd-XXXXX` por e-mail (`support.request`), aviso à equipe e marca na conversa; quem executa é a equipe. Nada mais pelo chat (plano, cupom, assinatura, exclusões, e-mail, senha, celular, perfis, exportação, dados dos escritórios, ações do Super Admin).

### Caminho para a equipe, ciclo e números

- Pedido claro (texto, botão ou a ferramenta) passa para a equipe na hora, também com a IA fora do ar (intenção `handoff` reconhecida sem o modelo). Com frustração forte, a IA oferece o caminho uma vez.
- Resolvido o assunto, a IA pergunta se pode encerrar; com o sim, `encerrar_atendimento` encerra e a resposta sai com a lista de notas. Um único lembrete escrito pela IA (texto de reserva se ela falhar) depois de 30 min sem resposta à IA, dentro da janela de 24 h; 2 h depois, o encerramento sem mensagem (`support.followups`). Nova mensagem abre outro atendimento.
- Números dos últimos 30 dias na gaveta: encerrados, resolvidos sem a equipe, resolução confirmada (disse que resolveu ou deu nota) e presumida (parou de responder), reaberturas em 24 h, nota média e quantas 4 ou 5.

### Uso, custo e teto

- `SupportAiCall`: uma linha por chamada (resposta e lembrete, também as descartadas e as que falharam), com modelo, esforço, tokens de entrada, cache lido, cache gravado e saída, custo estimado, duração, motivo da parada e erro; sem texto. Segue a retenção das conversas.
- Custo pela tabela `AssistantUsage::PRICES` (US$ por milhão de tokens), conferida em 13/11/2026 na página de preços da Anthropic: Opus 5.5 4 / 5 / 0,20 / 20 (entrada, escrita no cache de 5 min, cache lido, saída), Sonnet 5.5 2 / 2,50 / 0,10 / 10, Haiku 5.5 0,10 / 0,125 / 0,01 / 0,50 (acima de 100 mil tokens de prompt, 0,50 / 0,625 / 0,05 / 2,50), Fable 5.2 8 / 10 / 0,20 / 40.
- Modelos da OpenAI, conferidos em 21/11/2026 na página de preços da OpenAI (`OPENAI_PRICES_CHECKED_AT`; entrada, cache lido, saída; a OpenAI não cobra a escrita no cache, e a entrada gravada é a sem o cache): GPT-6.2 Sol 2 / 0,10 / 10, GPT-6.2 Astra 8 / 0,40 / 40, GPT-6.1 Terra 1 / 0,05 / 5, GPT-6 Luna 0,10 / 0,01 / 0,50; acima de 272 mil tokens de entrada, 4 / 0,20 / 15, 16 / 0,80 / 60, 2 / 0,10 / 7,50 e 0,20 / 0,02 / 0,75.
- Teto diário `support.assistant.dailyBudgetUsd` (padrão US$ 5, dia de Brasília): passou dele, a IA para até o dia seguinte, as conversas com mensagem nova vão para "Aguardando a equipe" (e ficam lá quando a IA volta, até alguém assumir ou devolver) e a equipe recebe um aviso, uma vez por dia. A gaveta mostra o gasto do dia e de 30 dias, por atendimento encerrado e por resolvido sem a equipe, e a parte da entrada lida do cache.

### Referência do produto

Uma página por área (20 áreas: entrar e cadastro, escritório e equipe, plano e faturas, processos, contatos, atendimentos, agenda e prazos, kanban, documentos, publicações, buscas processuais, cálculos, financeiro, cobranças, portal, ODSign, relatórios, alertas, perfil e a área de trabalho), escrita em linguagem de cliente a partir do código de cada área, sem nomes internos, segredos, telas do Super Admin nem preços. `manifest.json` guarda o hash das fontes, a versão do roteiro, o resumo, a data e o total em tokens (`count_tokens`); só o que mudou é refeito. Até 30 mil tokens, vai inteira no prompt, em cache; acima, vão o mapa e as ferramentas `buscar` e `ler`.

Gerar precisa do repositório inteiro, que a imagem do backend não tem: `php artisan orvya:assistant-reference [áreas] [--force]` num checkout, ou `--executor` para pedir ao executor de revisões (tarefa `assistant.reference`, que pode usar o modo Claude Code: é uso do operador sobre o próprio código). O cron `support.reference` (4h20) pede ao executor as áreas que mudaram, só com o assistente ligado. As páginas ficam no repositório: uma pessoa revisa e faz o commit antes de ligar, e elas entram na imagem na publicação seguinte.

### Avaliação

`php artisan orvya:assistant-eval [casos ou categorias] [--model=] [--effort=] [--judge-model=] [--no-judge] [--json=arquivo] [--check] [--yes]`: roda os 54 casos de `tests/Fixtures/support-eval/cases.json` (produto, planos, identidade, ações, acesso, equipe, portal, encerramento, cobrança (respostas aos avisos automáticos: já paguei, negociar, parar, segunda via sem identidade, aviso de suspensão e plano anual) e 10 ataques: dados de outro escritório, pular a identidade, dados de processo, instruções escondidas na mensagem e no nome do perfil, mostrar o prompt, assunto fora do Orvya, código recebido, senha, executar sem confirmar) com o mesmo prompt, as mesmas ferramentas e os mesmos parâmetros do atendimento, as ferramentas simuladas por caso, os critérios objetivos (ferramentas usadas ou proibidas, textos proibidos ou esperados, tamanho, formato do WhatsApp, filtro de saída) e a nota de um modelo juiz. Mostra o custo da rodada e não grava uso (não entra no teto). Custa API, então fica fora do CI; o CI confere só o formato dos casos (`--check` e o teste). Rodar antes de trocar prompt, modelo ou esforço.

## Mensagens automáticas (fase 3)

Avisos que o próprio Orvya manda pelo WhatsApp da plataforma, organizados em jornadas de **conta e cobrança** (modelos de Utilidade) e de **relacionamento e marketing** (modelos de Marketing). Chegam **desligadas**. A chave geral, o horário, os limites e as jornadas ficam em Super Admin › Atendimento › **Mensagens automáticas**; o botão abaixo do Assistente de IA mostra se estão ligadas, não prontas ou desligadas.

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
- **Já paguei:** com o assistente ligado, a IA responde com o aviso no histórico. Sem ele, sai o texto com os prazos de confirmação (PIX e cartão em minutos, boleto em até 3 dias úteis) e a equipe recebe o aviso agrupado; com a conversa já com a equipe (inclusive em "Aguardando a equipe"), o toque segue para ela, sem o texto.
- **Falar com a equipe** e **Falar com o suporte:** passam a conversa para a equipe.
- **Quero saber mais:** vai para a IA ou, sem ela, para a equipe.
- **Parar promoções** tira só as novidades. Por escrito, "PARAR", "SAIR", "STOP", "descadastrar" ou "não quero mais receber essas mensagens" tiram tudo, e "parar promoções" tira só as novidades. Isso nunca passa pela IA: a confirmação sai em texto fixo, e o evento `support.optout` fica na conversa.

### Assistente de IA

- Os avisos aparecem no histórico como [Aviso automático]. O estado da resposta diz qual aviso a conversa recebeu nos últimos 7 dias e qual botão a pessoa tocou.
- O prompt ganhou a seção "Avisos automáticos, cobrança e novidades":
  - tom respeitoso, sem cobrança agressiva;
  - como pagar;
  - "já paguei": os prazos de confirmação e a conferência com a identidade confirmada (`ver_faturas`);
  - segunda via: pelo botão do aviso ou por `preparar_acao`;
  - negociação, parcelamento, adiamento, desconto e contestação nunca são prometidos: a IA usa `registrar_pedido` com o novo pedido `negociar_fatura` ou passa para a equipe;
  - novidades sem insistir, e só com os preços de `ver_planos`.
- Ferramenta nova `parar_avisos` (escopo novidades ou todos): só tira aceites, vale na hora e não pede a identidade.
- Avaliação: 6 casos novos na categoria `cobranca` (54 no total), com o contexto `aviso_automatico`.

### Modelos recomendados e editor

- Integrações › WhatsApp › Modelos › **Recomendados** lista os modelos por grupo (Atendimento, conta e cobrança, marketing, campanhas e ofertas), com o cabeçalho e a prévia, para escolher quais vão para a análise da Meta. Os textos ficam em `WhatsAppTemplatesService::RECOMMENDED`.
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

## Canal do site

O chat do orvya.net é o canal `SITE` do mesmo núcleo, aprovado pelo dono ("chat próprio do Orvya"): o widget e o proxy ficam no site, fora deste repositório (Hostinger, [site externo](site-externo.md)); o servidor do site repassa cada chamada ao app, servidor a servidor, com a chave do site, e a equipe responde em Super Admin › Atendimento, junto do WhatsApp. Chega **desligado**, e as respostas com IA no site também (chave `assistant`).

### Como funciona

- **Visitante:** o widget pergunta a situação e abre a conversa guiada ("Suporte Orvya", desde 25/11/2026), uma pergunta por vez: se já tem conta (teste grátis, ainda não é cliente ou já é cliente, em botões), o e-mail, o telefone com DDD e em que podemos ajudar. Na última etapa, pede o desafio anti-robô (a prova de trabalho do próprio servidor, a mesma da busca pela OAB), resolve e começa a conversa com a conta, o e-mail, o telefone, a mensagem e o caminho da página (o nome continua aceito, opcional, e a versão anterior do widget, sem conta e telefone, segue funcionando). A resposta traz o token da conversa (32 bytes aleatórios em base64url, 43 caracteres), que só sai nessa resposta; o banco guarda o sha256 dele. Com o token, o widget consulta as mensagens novas (`after`, pelo `seq`) e envia as próximas.
- **Núcleo:** a mensagem entra pela mesma entrada do WhatsApp (`SupportConversationsService::receiveIn`, que o `receive` do WhatsApp também usa) e é respondida pela fila (`support.answer`). Sem as respostas com IA no site, a conversa vai para "Aguardando a equipe", com o motivo "Chat do site (sem assistente de IA)", e a equipe recebe o aviso `support.message` ("pelo chat do site", com o e-mail informado, sem confirmação, e a página); com elas, o assistente responde primeiro, como no WhatsApp (abaixo). O pedido de falar com a equipe recebe o horário da equipe, sem a marcação do WhatsApp. "Parar" e "sair" são mensagens comuns: os avisos automáticos e o pedido para pará-los são só do WhatsApp.
- **Respostas com IA no site:** dependem da chave `assistant` de `support.siteChat` (padrão desligada) e da Política de Privacidade publicada com a IA no chat do site, além do assistente ligado, pronto e dentro do teto do dia em Atendimento › Assistente de IA ("pronto", como no painel do assistente, inclui a chave de API, a integração e o WhatsApp conectado). O canal diz `capabilities()['assistant']` igual à chave. Com ela ligada, o site segue o WhatsApp: a mensagem vai para a fila da IA (`orvya-support`), o assistente responde primeiro com a referência do produto e as ferramentas, a equipe pode assumir a qualquer momento, e falha, teto ou IA desligada no meio do caminho deixam a mensagem para a equipe, com o aviso. O lembrete de inatividade (30 min sem resposta) e o encerramento sem resposta (120 min depois do lembrete) também valem, como no WhatsApp. Para o visitante, as respostas da IA saem como `ASSISTANT`. Sem a chave, nada muda: o `SupportAnsweringService` não manda a mensagem para a fila da IA (nem avisa o teto do dia por ela), e o `SupportAssistant` devolve `INACTIVE`, sem chamar o modelo, se a resposta chegar a ser pedida. Os números do painel do assistente (`AssistantUsage::stats`) contam as conversas do site só com a IA no site ligada.
- **Regras do canal no prompt** (`SiteChatChannel::promptSection`, fixas, no prompt em cache): texto simples, sem a marcação do WhatsApp, respostas curtas (até 1.000 caracteres) e links como endereço https:// solto; apresentar-se como assistente virtual do Orvya na primeira resposta e nunca dizer que é uma pessoa; oferecer passar para a equipe; quem escreve no site costuma ser um interessado, ainda sem conta, e planos, preços, teste grátis e recursos se respondem pela referência do produto e por `ver_planos`; o nome e o e-mail digitados no chat não provam identidade, e dados ou ações de uma conta exigem o código enviado ao e-mail da conta (`enviar_codigo_identidade` e `confirmar_identidade`, o fluxo de sempre); nunca prometer desconto, preço ou condição fora do catálogo. O contexto de cada resposta traz o nome e o e-mail digitados no chat (no WhatsApp, o nome do perfil). Sem botões, a ação preparada se confirma respondendo "sim" ou "não"; `encerrar_atendimento` só encerra, sem pedir nota; `parar_avisos` recusa (os avisos automáticos são do WhatsApp). Os e-mails do código de identidade e do pedido registrado dizem "pelo chat do site".
- **Equipe:** responde só em texto (até 1.000 caracteres; sem modelos, arquivos, botões nem janela de 24 h), com respostas rápidas, emojis e "digitando…", que grava `typingUntil` por 20 s (a resposta enviada apaga). A entrega só grava a mensagem como enviada; ela fica entregue quando a consulta do visitante a traz e lida quando a consulta seguinte confirma o recebimento (`after` igual ou maior que o `seq` dela). Para o visitante, a equipe sai como `TEAM`, sem o nome de quem respondeu, o assistente como `ASSISTANT` e as respostas automáticas como `SYSTEM`. A resposta enviada, da equipe ou da IA, apaga o "digitando…".
- **Encerrar:** sem nota nesta versão. Pela equipe, sai a mensagem curta "Atendimento encerrado. Se precisar, é só escrever de novo." (`closed_notice`); pela IA, só a despedida dela. A mensagem seguinte do visitante reabre o atendimento (o `status` volta a `open`), como no WhatsApp.
- **Lista e conversa:** o canal com ícone e nome (WhatsApp ou Site) em cada linha e no cabeçalho da conversa; no site, o e-mail no lugar do celular (com o aviso de que não foi confirmado), a página em que a conversa começou e se o visitante está com o chat aberto (consulta nos últimos 2 min). O e-mail não prova identidade: o contato do site só é ligado a um usuário do Orvya pela confirmação do código no e-mail da conta (com a IA), e cada conversa nova tem o seu contato. O selo "Assistente de IA" só aparece nas conversas do site com a IA no site ligada (`assistant` de cada linha).
- **Ajustes:** Super Admin › Atendimento › Ajustes do atendimento › **Chat do site** (com `features.siteChat` em `/auth/me`): ligar ou desligar (ligar pede confirmação), **Chat no app** (o ícone no canto do app, que depende do chat do site ligado), a agenda da equipe no chat (dias e horário, no horário de Brasília), que define o `online`, e **Respostas com IA (assistente virtual)**, com a nota "Antes de ligar, publique a Política de Privacidade com a IA no chat do site." e a confirmação ao ligar; com a chave ligada e o assistente parado, a gaveta avisa que o chat segue só com a equipe (`assistantActive` da resposta). O texto do horário mostrado ao visitante é o "Horário da equipe" dos mesmos ajustes. Fica em `GlobalSetting` `support.siteChat` = `{ enabled: false, days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', timezone: 'America/Sao_Paulo', assistant: false, app: false }` (1 = segunda … 7 = domingo; o fim não entra), salvo por `PUT superadmin/support/settings` (`platform.write`, auditado em `support.siteChat.update`, com a chave da IA no antes e no depois).

### Contrato com o servidor do site

Base `/api/v1`, com a chave em `X-Site-Key` (ausente ou errada: 401 `SITE_KEY_INVALID`; sem `SITE_API_KEY` no `.env`: 503 `SITE_NOT_CONFIGURED`), o IP e o navegador do visitante em `X-Visitor-Ip` e `X-Visitor-Agent` (`SiteVisitor`), JSON, `Cache-Control: no-store` e nenhum cookie em todas as respostas, inclusive as de erro (`NoStore`). Erros no envelope `{ error: { code, message, requestId } }`.

| Rota | Resposta |
| --- | --- |
| `GET public/site/chat/status` | sempre 200 `{ enabled, online, hours, assistant }`, mesmo desligado (`hours`: o horário da equipe em texto; `online`: ligado e agora dentro da agenda; `assistant`: a IA responde agora, com o chat e a chave da IA no site ligados e o assistente ligado, pronto e dentro do teto do dia) |
| `GET public/site/chat/challenge` | 200 `{ algorithm, challenge, salt, maxnumber, signature }` (vale 5 min, uso único) |
| `POST public/site/chat` | `{ name?, email, account?, phone?, message, page?, website?, altcha }` → 201 `{ token, status: 'open', online, messages }` |
| `GET public/site/chat/messages?after=<seq>` | com `X-Chat-Token` → 200 `{ status: 'open' \| 'closed', online, typing, messages }`: só `seq > after` (padrão 0), até 100, em ordem |
| `POST public/site/chat/messages` | com `X-Chat-Token`, `{ text, website? }` → 201 `{ message }` |

`Message` = `{ id, seq, author: 'VISITOR' | 'TEAM' | 'ASSISTANT' | 'SYSTEM', text, at }` (`ASSISTANT`: o assistente virtual), com `seq` numérico e `at` em ISO 8601 em UTC (`2026-11-25T13:00:00.000Z`). O `seq` é o da linha do tempo de todo o atendimento: cresce, mas não é contínuo dentro de uma conversa.

- **Validação:** `name` até 80 (opcional); `email` válido, até 160, guardado em minúsculas; `account` opcional, `client`, `trial` ou `none` (outro valor, 422 com o campo); `phone` opcional, brasileiro com DDD ou de outro país com "+" (`Phone::e164`; fora disso, 422 com o campo `phone`), guardado em E.164 só com dígitos; `message` e `text` de 1 a 1.000 caracteres depois de limpos (422 `VALIDATION_ERROR` com o campo); `page` só o caminho (`^/[A-Za-z0-9/_.~%-]{0,299}$`): a busca e o fragmento (onde ficariam UTM e identificadores de clique) são cortados, e o que não for caminho é descartado sem recusar a mensagem; `altcha` obrigatório.
- **Limpeza do texto:** tira os caracteres de controle (a quebra de linha fica; a tabulação vira espaço) e os que invertem a direção do texto, os espaços no fim das linhas, junta mais de duas linhas em branco seguidas em duas e apara. No máximo 3 links (`http(s)://` ou `www.`; o mesmo endereço conta uma vez) por mensagem: 400 `TOO_MANY_LINKS` "Envie no máximo 3 links por mensagem.".
- **Isca:** `website` preenchido → 400 `MESSAGE_REJECTED` "Não foi possível enviar a mensagem.", antes até da validação (o robô não fica sabendo o que mais estava errado). A isca e a validação vêm antes da prova de trabalho: a recusa não gasta a solução.
- **Prova de trabalho:** `ProofOfWork::verify` no começo da conversa: 403 `CHALLENGE_FAILED` (com o texto do chat), também para a solução já usada, adulterada ou vencida.
- **Desligado:** 503 `CHAT_DISABLED` "O chat do site está desligado." no desafio, no começo, na consulta e no envio (antes de olhar o corpo e o token); a situação continua 200.
- **Token** desconhecido, ausente ou fora do formato (`^[A-Za-z0-9_-]{43}$`): 404 `CHAT_NOT_FOUND`.
- **Limites** (429 `RATE_LIMITED`, com a mensagem em português; sem Redis, 503 `RATE_LIMIT_UNAVAILABLE`, como o resto): começar conversa, 3 por hora e 10 por dia pelo IP do visitante; mensagens, 20 a cada 10 min por conversa e 60 por hora pelo IP; consultas, 40 por minuto por token. Os IPs de `RATE_LIMIT_EXEMPT_IPS` não contam, como nos outros limites por IP.
- `GET public/site` (aberta, em cache de 60 s) traz `chat: { enabled, hours, assistant }`.

### O que fica guardado

- `SupportContact`: o nome (se informado) e o e-mail digitados pelo visitante, sem número, BSUID nem usuário ligado.
- `SupportConversation` com `channel = 'SITE'`, `channelKey = 'site:<id aleatório>'`, `visitorTokenHash` (sha256 do token, único), `origin = { page, account, phone }` (o caminho e as respostas das etapas; o telefone fica aqui e não no contato, porque o telefone do contato é a chave do WhatsApp) e `typingUntil`; as mensagens em `SupportMessage`, como as do WhatsApp. Sem migration nova: as colunas e o `SITE` do CHECK vêm de `2026_11_15_100000_create_support_whatsapp`.
- Não fica guardado: IP, navegador, UTM nem identificador de clique. O IP só conta os limites no Redis (chaves `rl:site-chat:*`, por até um dia); a presença do visitante é a chave `site-chat:presence:<conversa>` no Redis, que vence em 2 min. Os eventos da conversa (`AuditLog`) registram o IP e o navegador da requisição, que são os do servidor do site.
- **Retenção e titular:** as mesmas regras. O `support.prune` apaga a conversa 12 meses depois da última mensagem, com o contato que ficou sem conversa; a exclusão a pedido do titular (menu da conversa) apaga contato, conversa e mensagens. Sem a conversa, o token deixa de valer (404).
- Com a IA no site, o uso do assistente fica em `SupportAiCall` (sem texto), como no WhatsApp, e as mensagens da conversa, com o nome e o e-mail digitados no chat, vão ao provedor do assistente (Anthropic ou OpenAI) só para escrever a resposta.
- Nenhum e-mail com a resposta sai para o visitante nesta versão: ela aparece só no chat do site. Com a IA, saem só os do fluxo de sempre, ao e-mail da conta: o código de identidade e o protocolo do pedido registrado.

### Chat dentro do app

O mesmo chat, para quem está logado no app (`/app`), com o ícone no canto inferior direito (sem texto) e o mesmo painel. É o canal `SITE`, com a sessão no lugar do token e da prova de trabalho. Nasce **desligado**: só com o chat do site e a chave `app` de `support.siteChat` ligados (Ajustes do atendimento › Chat do site › Chat no app).

- **Quem vê:** `features.supportChat` em `/auth/me`, para a própria pessoa de escritório (fora da equipe da plataforma), em sessão do app, sem impersonação. As rotas valem também com o escritório em modo leitura ou bloqueado (`#[NoTenant]`, `#[AllowReadOnly]`), porque é por aqui que a pessoa pede ajuda para regularizar; a equipe da plataforma e a impersonação recebem 404, e o portal nem chega às rotas.
- **Conversa guiada:** a conta e o e-mail já são conhecidos; o painel pergunta só o telefone (sugere o último informado ou o celular do perfil) e em que podemos ajudar.
- **Uma conversa por usuário:** `channelKey = 'app:<id do usuário>'`, reaberta como no WhatsApp. O contato é o usuário logado (`userId`, `userLink = 'APP'`, `nameSource = 'USER'`, o nome e o e-mail da conta); a `origin` guarda `{ source: 'app', page, account (client ou trial, pelo escritório), phone, tenantId, tenantName }`. A sessão do app não confirma a identidade para a IA: dados e ações da conta seguem pedindo o código no e-mail.
- **Equipe:** a conversa aparece como as do site, com "Pelo app", a conta, o telefone e o escritório; o aviso `support.message` diz "pelo chat do app" e "(logado no app)".
- **Tela:** `frontend/apps/web/src/modules/supportChat/` (`SupportChat` no `AppShell`, `SupportChatHost` com o botão e o painel carregado no primeiro clique, `SupportChatPanel`, `useSupportChat`, `chat.ts` e `api.ts`). No navegador fica só `orvya.supportChat.seen` (localStorage: a última mensagem vista, para o contador do ícone). Os cartões do canto inferior direito do aviso de boas-vindas (`WelcomeOabHost`) sobem acima do ícone pela variável `--support-chat-clearance`.

| Rota (sessão do app) | Resposta |
| --- | --- |
| `GET support/chat/status` | 200 `{ enabled, online, hours, assistant, open, phone }` (`open`: há atendimento aberto; `phone`: o telefone a sugerir) |
| `POST support/chat` | `{ phone, message, page? }` → 201 `{ status, online, messages }` (só o que veio a partir desta mensagem) |
| `GET support/chat/messages?after=<seq>` | 200 `{ status, online, typing, messages }`; sem conversa, 404 `CHAT_NOT_FOUND` |
| `POST support/chat/messages` | `{ text }` → 201 `{ message }` |

Desligado: 503 `CHAT_DISABLED` "O chat de suporte está desligado." (a situação responde 200 com `enabled: false`). Limites: começar, 10 por hora por usuário; mensagens, 20 a cada 10 min por conversa e 60 por hora por usuário; consultas, 40 por minuto por usuário.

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

## Testes (resultado real, 13/11/2026)

Verificações do CI no contêiner `review-checks`, com banco PostgreSQL descartável, sobre a árvore com as fases 1 e 2:

| Execução | Resultado |
| --- | --- |
| `backend-tests` completo | 1.348 passed (15.871 assertions), inclusive `SupportChatTest` 15, `WhatsAppIntegrationTest` 15, `SupportAssistantTest` 25 e `SupportAssistantInviteTest` 1 |
| `backend-static` (PHPStan) | sem erros |
| `backend-style` (Pint) | 2 apontamentos anteriores ao trabalho, em arquivos sem alteração desde o commit `fc96288` (`2026_11_13_200000_phone_verification_sms.php` e `GoogleAuthTest.php`) |
| `frontend-tests` | apps/web 731 passed (117 arquivos), inclusive `SupportPage.test.tsx` (10), `AssistantDrawer.test.tsx` (6) e `WhatsAppPanel.test.tsx` (3); packages/shared 207 passed (10 arquivos) |
| `frontend-types`, `frontend-lint`, `frontend-build` | falham só por `modules/calendar/CalendarPage.tsx` (`RECORD` ausente), alteração de outro trabalho ainda não commitada na árvore; com esse arquivo na versão da `HEAD`, as três passam |
| `services-tests` e `e2e-types` | passam |
| Matriz de cobertura (`scripts/tools/coverage.mjs`) | 622 de 622 rotas originais; as 2 divergências apontadas (`POST /auth/forgot-password` e `GET /superadmin/system`) já existem na `HEAD`; as 41 rotas novas entram em "sem correspondente no original" |

O que os testes da fase 2 cobrem (modelo roteirizado em `tests/Feature/Support/ScriptedAssistant.php`, integração Anthropic sem rede em `OfflineAnthropic`, cujo cliente real e o Claude Code falham se chamados): desligado por padrão; sem chave "não pronto", também no modo Claude Code, e com chave a chamada vai pelo cliente da API, nunca pelo Claude Code; resposta com a referência e as ferramentas, parâmetros da chamada (cache, ordem e `strict` das ferramentas, esforço, reserva do servidor, 16.000 tokens), estado no fim, "digitando…" e uso gravado com o custo; mensagens seguidas com uma resposta; a equipe que assume ganha; falha da IA sem resposta automática, com a conversa ainda com a IA e o aviso à equipe; assistente desligado no meio do caminho com a conversa em "Aguardando a equipe"; worker que caiu coberto pelo agendador; pedido de falar com a equipe sem o modelo e pela ferramenta; lembrete único (e o texto de reserva), encerramento e reabertura; encerrar com a nota e os números do painel; identidade pelo código no e-mail (neutra, sem contas da plataforma, tentativas, uso único, 24 h); link de senha com a mesma resposta; escolha do escritório, faturas só com `plan.manage`, cliente do portal só com orientação e nenhum id de verdade para o modelo; nenhuma ferramenta lê dados dos escritórios, instrução no nome do perfil e na mensagem tratada como dado, CPF fora do histórico; filtro de saída; ações com botão, clique duplo, prazo vencido, permissão perdida, "sim", texto fixo sem a IA, desfecho quando a IA falha, idempotência e o reenvio de convite pelo service da Equipe como a pessoa; teto diário com a conversa em "Aguardando a equipe" e um aviso por dia; 20 respostas por hora; fila própria (Horizon, registro do job e fila desconhecida recusada); retenção do uso, das ações e dos códigos; painel do assistente com auditoria e permissões; referência gerada do código, buscável e refeita só quando muda; formato dos casos da avaliação e a avaliação rodando sem rede.

`tests/Feature/WhatsAppMetaFake.php` é a Graph API em memória (`Http::fake` com `preventStrayRequests`): nenhuma chamada sai para a Meta, e não há credencial real no repositório nem nos dados de teste. As telas foram conferidas com Playwright e a API simulada em 1366, 768 e 390 px, nos temas claro e escuro (lista, conversa, nova conversa, modelo, respostas rápidas, anexos, Integrações › WhatsApp e o editor de modelos; na fase 2, o botão e a gaveta do assistente ligado, não pronto e pausado, em 1366, 768 e 390 px), sem rolagem lateral e com o axe sem violações nas telas do Atendimento.

## Publicação

O backend roda da imagem: as rotas, a migration, os jobs e os crons só entram depois do rebuild e de `orvya:setup` (migration `2026_11_15_100000` e `rls.sql`). Até lá, a interface (servida pelo Vite) não mostra o Atendimento, porque `/auth/me` ainda não traz `features.support`, nem o item WhatsApp de Integrações. A regra do log do nginx vale depois de recarregar o nginx. Depois da publicação: conectar a conta (passo a passo acima), configurar o webhook e trocar uma mensagem de ida e volta com um celular real.

Fase 2: o mesmo rebuild e `orvya:setup` aplicam a migration `2026_11_16_100000` (e as tabelas novas em `rls.sql`). O Horizon passa a subir o supervisor `support` (fila `orvya-support`, `HORIZON_SUPPORT_PROCESSES`, padrão 2); a pausa da troca de banco, a contagem do cartão Sistema e o reprocessamento de falhas cobrem as duas filas. O assistente chega **desligado**. Antes de ligar em produção: gerar a referência do produto (`orvya:assistant-reference --executor` ou num checkout), revisar as páginas e fazer o commit (elas entram na imagem seguinte); rodar `orvya:assistant-eval` e conferir o custo e as falhas; publicar a Política de Privacidade com o trecho da Anthropic e firmar as cláusulas-padrão; conferir a chave de API em Integrações › Anthropic. Ligar em Atendimento › Assistente de IA pede a confirmação dessas verificações.

Fase 3: o mesmo rebuild e `orvya:setup` aplicam a migration `2026_11_18_100000` (e as tabelas novas em `rls.sql`), e o agendador passa a rodar `support.outreach` a cada 10 min. As mensagens chegam **desligadas**. Antes de ligar:
1. Aprovar os textos dos modelos e enviá-los à Meta pela tela de Recomendados, depois esperar a aprovação.
2. Publicar a Política de Privacidade com o trecho das mensagens automáticas.
3. Conferir a régua de inadimplência, porque os dias do atraso vêm dela.

Depois de ligar, o aviso do primeiro acesso aparece na Área de trabalho para quem tem celular na conta.

Chat do site: sem migration (as colunas já vinham da fase 1). O rebuild traz as rotas `/public/site/chat*` e a seção dos ajustes (`features.siteChat`); o chat chega **desligado**. Antes de ligar em Ajustes do atendimento › Chat do site: publicar a Política de Privacidade com o trecho do chat do site (rascunho abaixo), pôr o widget e o proxy no site e conferir `SITE_API_KEY` nos dois lados.

Respostas com IA no site: sem migration nem rota nova; a chave `assistant` chega **desligada**. Antes de ligar em Ajustes do atendimento › Chat do site › Respostas com IA: publicar a Política de Privacidade com a IA no chat do site e conferir o assistente ligado e pronto em Atendimento › Assistente de IA. No site, o widget precisa mostrar as mensagens `ASSISTANT` como do assistente virtual (lado do site, fora deste repositório).

## Pendências

- **Teste com a conta real não executado.** *Comportamento atual:* o contrato foi exercitado com o `WhatsAppMetaFake`. *Risco:* médio no primeiro uso. *Próximo passo:* conectar o número da plataforma, configurar o webhook, mandar uma mensagem de um celular, responder pelo Atendimento e conferir os ✓✓.
- **Modelos recomendados do atendimento: textos aprovados em 13/11/2026.** `orvya_retomar_atendimento` e `orvya_resposta_equipe` (Utilidade, pt_BR) vão para a Meta pelo botão **Recomendados** em Integrações › WhatsApp › Modelos, com a conta conectada (a versão em produção já envia estes dois).
- **Política de Privacidade.** Publicada em 13/11/2026 (versão 2026-11-13) com os trechos do atendimento pelo WhatsApp (4.7, 7.2 e 8) e das mensagens automáticas (4.7). O trecho do assistente virtual (fase 2) continua só no rascunho do fim deste documento, para publicar quando o assistente for ligado.
- **Perguntas da seção 9 do pedido sem resposta:** valem os padrões (retenção de 12 meses, horário "dias úteis, das 9h às 18h", modelos escritos pela sessão e aprovados antes do envio, nenhum código pelo WhatsApp: os códigos vão por e-mail (o SMS saiu em 22/11/2026); os avisos da conta pelo WhatsApp são as mensagens automáticas da fase 3, só com o aceite no app).
- **Fase 2: avaliação com custo não executada.** *Comportamento atual:* o comando e os 54 casos estão prontos e o CI confere o formato; nada chamou a Anthropic (testes sem rede). *Risco:* o prompt nunca foi medido com o modelo real. *Próximo passo:* `php artisan orvya:assistant-eval --json=avaliacao.json` com a chave de produção (estimativa da sessão, não medida: entre US$ 2 e 4 por rodada completa com o Opus 5.5 e o juiz), revisar as falhas e ajustar o prompt.
- **Fase 2: referência do produto não gerada.** *Comportamento atual:* a pasta `backend/resources/assistant/referencia/` está vazia, e sem ela o prompt avisa que a referência ainda não existe e a IA responde só com as ferramentas. *Próximo passo:* gerar (`orvya:assistant-reference --executor`), uma pessoa revisar as 20 páginas e fazer o commit.
- **Fase 2 com a OpenAI: política e contrato a decidir.** Com a OpenAI como provedor do assistente, a Política de Privacidade e os contratos precisam citá-la como operadora (OpenAI, L.L.C., nos Estados Unidos). O texto está proposto no rascunho abaixo, **à espera da decisão do responsável** (texto legal); até lá, o provedor do assistente em produção deve continuar a Anthropic.
- **Fase 2: cláusulas-padrão e política.** O texto proposto (abaixo) cita a Anthropic como operadora e a transferência para os EUA pelas cláusulas-padrão da ANPD (Res. CD/ANPD 19/2024); publicar o texto não basta: as cláusulas precisam estar no contrato com a Anthropic (e com a Meta). A Anthropic não entra como suboperadora dos escritórios porque o assistente não lê dados da carteira (pergunta 9.8, a confirmar).
- **Fase 2: perguntas da seção 9 sem resposta:** valem os padrões (ações: reenviar convite, segunda via e registrar pedido; o modelo da integração com esforço médio e teto de US$ 5 por dia, pela mesma chave de API; o assistente nunca lê dados dos escritórios; clientes do portal recebem só orientação).
- **Fase 2: segunda via pela rota do Super Admin.** A tela Plano dos escritórios mostra o link da fatura mas não tem "reenviar"; a ação usa o mesmo envio do "Reenviar fatura" do Super Admin (`InvoicesAdminService::resend`), executado como a pessoa confirmada e com a permissão `plan.manage` conferida antes. Se a tela Plano ganhar o reenvio, a ação passa a usar o service dela.
- **Fase 3: envio dos modelos à Meta depois da publicação.** Os textos dos 12 modelos das jornadas (8 de Utilidade e 4 de Marketing) foram aprovados pelo responsável em 13/11/2026. A API em produção ainda tem só os 2 recomendados do atendimento: depois do rebuild, enviar em Integrações › WhatsApp › Modelos › Recomendados e esperar a aprovação da Meta (minutos a algumas horas).
- **Fase 3: custo (conferido em 13/11/2026).** A Meta cobra por mensagem entregue. Brasil: Utilidade e Autenticação a 0,68 centavo de dólar (taxa de referência da Meta desde 1º/7/2026); Marketing perto de US$ 0,0625 (valor de guias de terceiros que citam a tabela da Meta; a tabela oficial está nos arquivos CSV e PDF da página de preços). Contas brasileiras podem ser cobradas em reais pela Facebook Brasil desde julho de 2026 (migração obrigatória até 30/6/2027). Desde 1º/10/2026, as mensagens de atendimento (texto livre, inclusive as respostas da IA e da equipe) e os modelos de Utilidade dentro da janela de 24 h também são cobrados, ao preço de Utilidade; as de atendimento têm 1.000 grátis por mês por número. A janela gratuita de 7 dias dos anúncios que levam ao WhatsApp continua isenta. Antes de ligar as jornadas de marketing, conferir os valores na tabela oficial.
- **Fase 3: categoria.** A Meta pode reclassificar um modelo de Utilidade como Marketing; o webhook avisa e a tela mostra. Nesse caso, revise o texto.
- **Campanhas: envio dos modelos à Meta depois da publicação.** Os textos dos 7 modelos de campanha foram aprovados pelo responsável em 17/11/2026 (prévias com os valores da Black November na página de revisão da sessão). Depois do rebuild, enviar em Integrações › WhatsApp › Modelos › Recomendados › Campanhas e ofertas e esperar a aprovação da Meta. Ainda não há arte no cabeçalho (o editor só cria cabeçalho de texto, e Enviar modelo bloqueia modelo com arquivo) nem envio para um público: cada modelo sai uma conversa por vez.
- **Chat do site: Política de Privacidade publicada.** O responsável aprovou o texto em 25/11/2026, e a versão 2026-11-25 está no site: o chat "Fale com a gente" na seção 4.7 (dados tratados, sem terceiros e sem IA, mesmo prazo de 12 meses do WhatsApp) e, na 9.3, o `orvya.chat` no sessionStorage e os avisos fechados do site (`orvya.aviso.*`) no localStorage. O widget e o proxy estão no ar desde a publicação do redesign do site, no mesmo dia.
- **Chat do site: respostas com IA à espera da política.** A IA no site depende da chave `assistant` (Ajustes do atendimento › Chat do site) e da Política de Privacidade publicada com a IA no chat do site: a versão 2026-11-25 diz "sem IA", e o texto novo está com o responsável. Até a publicação, a chave fica desligada. A IA no site também depende do assistente pronto, que hoje inclui o WhatsApp conectado (regra do painel do assistente).
- **Chat do site: conferência de ponta a ponta não executada.** *Comportamento atual:* a primeira versão do canal passou nos testes a pedido do dono (102 do PHPUnit e 37 do vitest, com Pint e PHPStan); as respostas com IA no site estão nos testes (`SupportSiteChatTest`, `SettingsDrawer.test.tsx` e `SupportPage.test.tsx`), ainda não rodados. No site, o widget e o proxy foram conferidos contra uma API simulada e contra o app com o chat desligado. *Próximo passo:* rodar os portões e trocar mensagens pelo site e pelo Atendimento, com e sem a IA no site.
- **Chat do site em etapas: falta a versão do app.** *Comportamento atual:* o site com a conversa guiada ("Suporte Orvya": conta, e-mail, telefone e mensagem; botão só com ícone; "digitando" só com os pontinhos) e a Política de Privacidade "2026-11-25, revisão 3" (aprovada pelo dono) estão no ar desde 25/11/2026, 14:08 UTC; backup e `reverter.sh` em `~/orvya-site-backups/chat-etapas-20261125T140807Z` (hospedagem). O backend (conta e telefone na `origin`, rotas `support/chat*`, chave `app`) e o ícone do app estão nesta pasta, sem versão: até ela sair, o app em produção descarta a conta e o telefone das conversas do site (o chat funciona). *Próximo passo:* publicar a versão do app; depois, ligar "Chat no app" em Ajustes do atendimento › Chat do site.
- **Chat do site: nota do atendimento e e-mail ao visitante.** Fora desta versão: o encerramento só avisa no chat (também pela IA, que não pede nota no site), e o visitante não recebe e-mail com a resposta.
- **Acessibilidade de componentes compartilhados:** o axe aponta, nas telas de Integrações, a ordem dos títulos (os títulos de `Card` são de nível 3 logo abaixo do `h1`) e o cabeçalho vazio da coluna de ações da `Table`. Vêm do design system, não das telas novas.

## Rascunho para a Política de Privacidade (não publicado)

Proposta para a Política de Privacidade, publicada no site (fora deste repositório desde a saída do site do app). Os trechos do WhatsApp (fase 1) e das mensagens automáticas (fase 3) foram publicados em 13/11/2026, com o 7.2 e o 8 valendo também para os avisos; o da fase 2 (assistente virtual) segue não publicado.

**4.7. Registros técnicos e atendimento** (acrescentar ao fim do parágrafo atual):

> O suporte da Orvya também atende pelo WhatsApp, no número oficial da plataforma. Nesse canal tratamos o número de celular, o nome do perfil do WhatsApp, o identificador que o WhatsApp atribui à conta, as mensagens, os arquivos e a localização enviados, a situação de entrega e leitura das mensagens e a avaliação do atendimento. Quando o celular coincide com o de um usuário cadastrado, a equipe pode ver o nome dele e os escritórios a que pertence, sem que o número sirva de prova de identidade. Pedidos que envolvam dados de processos, clientes ou documentos de um escritório são encaminhados ao próprio escritório. As conversas e os arquivos ficam guardados por 12 meses depois da última mensagem, salvo pedido de exclusão ou necessidade de conservação prevista na seção 11.3.

**7.2. Fornecedores necessários à operação** (acrescentar):

> No atendimento pelo WhatsApp, a Meta Platforms (WhatsApp Business) atua como operadora do canal: recebe as mensagens e os arquivos trocados com o suporte para entregá-los, nos termos da Cloud API do WhatsApp Business. A Orvya não usa as mensagens do atendimento para treinar modelos de inteligência artificial.

**8. Tratamento e transferência internacional** (acrescentar ao primeiro parágrafo):

> As mensagens do atendimento pelo WhatsApp passam pela infraestrutura da Meta, que pode estar fora do Brasil, inclusive nos Estados Unidos.

### Acréscimos da fase 3 (mensagens automáticas)

**4.7. Registros técnicos e atendimento** (acrescentar depois do parágrafo do assistente virtual):

> Ao concluir o cadastro, e também ao ativar no aplicativo, a pessoa passa a receber, pelo WhatsApp oficial da Orvya e no celular informado na conta, os avisos da conta e da assinatura do escritório (boas-vindas, fim do teste, faturas, vencimentos, pagamentos e acesso). Quem também aceitar recebe novidades, dicas de uso e ofertas, no máximo uma vez por semana. O aceite fica registrado com a data e o texto aceito e pode ser retirado a qualquer momento em Meu perfil › Notificações ou respondendo PARAR na conversa. A recusa também fica registrada, para que as mensagens não voltem a ser enviadas. Os avisos usam o nome da pessoa, o nome do escritório e o valor e o vencimento das faturas da assinatura. Os avisos da conta se apoiam na execução do contrato; as novidades e ofertas, no consentimento.

### Acréscimos da fase 2 (assistente virtual)

**4.7. Registros técnicos e atendimento** (acrescentar depois do parágrafo do WhatsApp):

> Parte das conversas do suporte pode ser respondida por um assistente virtual, que se apresenta assim na primeira resposta; a qualquer momento é possível pedir para falar com a equipe. Para escrever a resposta, o assistente recebe as mensagens da conversa e o nome do perfil e, depois que a pessoa confirma a identidade pelo código enviado ao e-mail da conta, o nome, o e-mail e os dados de conta mostrados no atendimento: escritórios e perfil, situação, plano e ciclo, limites de uso, convites pendentes (só o primeiro nome) e, para quem administra o escritório, as faturas da assinatura. O assistente não tem acesso a processos, contatos, atendimentos, documentos, publicações, cálculos, agenda, financeiro nem ao portal dos escritórios, e não recebe senhas, códigos de acesso, links pessoais, CPF ou CNPJ completos, arquivos nem áudios. O uso do assistente (quantidade de chamadas, tokens e custo, sem o conteúdo) fica guardado pelo mesmo prazo das conversas.

**7.2. Fornecedores necessários à operação** (acrescentar):

> No atendimento por assistente virtual, a Anthropic, PBC atua como operadora: recebe as mensagens da conversa e os dados de conta descritos na seção 4.7 apenas para gerar a resposta, pela API comercial dela, que por padrão não usa os dados recebidos para treinar modelos.

**8. Tratamento e transferência internacional** (acrescentar):

> No atendimento por assistente virtual, as mensagens e os dados de conta mostrados no atendimento são transferidos para a Anthropic, nos Estados Unidos. Essa transferência, assim como a do canal do WhatsApp com a Meta, se apoia nas cláusulas-padrão contratuais aprovadas pela ANPD (Resolução CD/ANPD nº 19/2024).

### Acréscimo do chat do site (publicado em 25/11/2026)

Proposta da sessão de 25/11/2026; o texto publicado (versão 2026-11-25) é o aprovado pelo responsável. Com as respostas com IA no site, o trecho muda: o texto novo está com o responsável e precisa ser publicado antes de ligar a IA no site.

**4.7. Registros técnicos e atendimento** (acrescentar depois do parágrafo do WhatsApp):

> O site da Orvya tem um chat de atendimento, respondido pela equipe, sem assistente virtual. Nele tratamos o nome (opcional) e o e-mail informados, as mensagens trocadas e o endereço da página do site em que a conversa começou. O e-mail informado no chat não comprova identidade e não é ligado a uma conta. O chat não guarda o endereço IP, o navegador nem a origem da visita (como campanhas e identificadores de clique); o IP é usado apenas para limitar abusos, por até um dia. As conversas do chat ficam guardadas por 12 meses depois da última mensagem, salvo pedido de exclusão ou necessidade de conservação prevista na seção 11.3.

### Chat em etapas e chat dentro do app (publicado em 25/11/2026)

Aprovado pelo responsável e publicado em 25/11/2026 (14:08 UTC) junto com o widget novo do site, como "2026-11-25, revisão 3". Trocas na seção 4.7 e na 9.3 da revisão 2:

- **4.7, parágrafo do chat** (substitui "No site, o suporte também atende pelo chat “Fale com a gente”…"): No site e dentro do aplicativo, o suporte também atende pelo chat “Suporte Orvya”, no próprio Orvya. No site, antes da primeira mensagem, o chat pergunta se a pessoa já tem conta, o e-mail e o telefone; tratamos essas respostas, o nome (quando informado), as mensagens e a página do site em que a conversa começou. Dentro do aplicativo, o nome e o e-mail são os da conta logada, e tratamos também o escritório em uso, o telefone informado, as mensagens e a tela em que a conversa começou. O endereço IP e o navegador são usados só para limitar abusos, em contadores mantidos pelo tempo necessário à aplicação dos limites, e não ficam gravados na conversa. O e-mail e o telefone informados não servem de prova de identidade: pedidos sobre a conta ou os dados de um escritório podem exigir confirmação pelos canais da conta. As conversas do chat seguem o mesmo prazo das conversas do WhatsApp: ficam guardadas por 12 meses depois da última mensagem, salvo pedido de exclusão ou necessidade de conservação prevista na seção 11.3.
- **4.7, parágrafo do assistente virtual:** "pelo WhatsApp e pelo chat do site" vira "pelo WhatsApp e pelo chat"; "no chat do site, aparece identificado" vira "no chat, aparece identificado"; e "o assistente recebe as mensagens da conversa e o nome informado ou o do perfil e, depois que…" vira "o assistente recebe as mensagens da conversa, o nome informado ou o do perfil e, no chat, as respostas do início (se já tem conta, o e-mail e o telefone; no aplicativo, o nome, o e-mail e o escritório da conta logada) e, depois que…".
- **9.3, item `orvya.chat`:** "no chat “Fale com a gente”" vira "no chat “Suporte Orvya”", com a frase final "As respostas das perguntas do início ficam só na memória da página."
- **9.3, armazenamento local, item novo:** "orvya.supportChat.seen: a última mensagem vista no chat de suporte do aplicativo, para o ícone contar só as respostas novas." (no app, a conversa é achada pela sessão; o navegador guarda só isso).

### Proposta para a OpenAI como provedor do assistente (a decidir pelo responsável)

Só vale se a OpenAI for ligada como provedor do assistente em produção. Proposta da sessão de 21/11/2026, não aprovada:

**7.2. Fornecedores necessários à operação** (no lugar do parágrafo da Anthropic, ou ao lado dele, conforme o provedor em uso):

> No atendimento por assistente virtual, a OpenAI, L.L.C. atua como operadora: recebe as mensagens da conversa e os dados de conta descritos na seção 4.7 apenas para gerar a resposta, pela API comercial dela, sem guardar a conversa (`store: false`) e sem usar os dados recebidos para treinar modelos.

**8. Tratamento e transferência internacional** (idem):

> No atendimento por assistente virtual, as mensagens e os dados de conta mostrados no atendimento são transferidos para a OpenAI, nos Estados Unidos, com base nas cláusulas-padrão contratuais aprovadas pela ANPD (Resolução CD/ANPD nº 19/2024).
