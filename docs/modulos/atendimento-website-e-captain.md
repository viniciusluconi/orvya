# Caixas de entrada de website e Captain

Duas peças do Chatwoot trazidas para o Orvya, com a marca e o código do original (o código enterprise do Captain com licença do dono). O plano aprovado está em [planos/caixa-website-e-captain.md](../planos/caixa-website-e-captain.md).

- **Caixas de entrada** no Super Admin › Atendimento: além do WhatsApp, caixas de **website**, cada uma com um widget que pode ir para vários sites e apps. Todas as conversas caem na mesma lista do Atendimento ([atendimento pelo WhatsApp](atendimento-whatsapp.md)).
- **Captain** (a IA do Orvya):
  - no Atendimento: assistentes que respondem nas caixas pelos Managed Agents da Anthropic, base de conhecimento, ferramentas e Copilot da equipe;
  - no app dos escritórios: o botão Captain nos textos, os resumos de publicações e processos e o chat do Captain ("Perguntar ao Captain"), com a conta de IA que o escritório escolher.

Nada aqui atende os clientes dos escritórios: o Captain no app ajuda só a equipe do escritório.

## Caixas de entrada e widget

| Camada | Arquivos |
| --- | --- |
| Banco | migration `2026_12_04_100000_support_inboxes`: `SupportInbox` (canal `WHATSAPP` ou `WEBSITE`, token público, segredo do HMAC cifrado, domínios permitidos, aparência e textos do widget, horário, pré-chat, ligação a usuários do Orvya), `SupportContactInbox` (o visitante em cada caixa) e `inboxId` em `SupportConversation`. A caixa do WhatsApp existente vira a primeira caixa |
| Backend | `Modules/Support/Inbox/`: `SupportInboxesService` e `InboxesController` (CRUD, troca do segredo do HMAC), `InboxSettings`, `WebsiteChannel` (canal sem provedor: enviar grava e avisa o widget), `WidgetService` e `WidgetController` (API pública `api/v1/widget/*`), `WidgetToken` (token do visitante, assinado), `WidgetEvents` (tempo real) e `WidgetPush` (push da resposta ao app) |
| Frontend | `public/widget/sdk.js` (o SDK, com a API `window.$orvya` do `$chatwoot`); a página do widget em `/widget` (iframe); `pages/support/inboxes/` (lista, nova caixa e edição, com o código para colar no site); filtro por caixa na lista do Atendimento; `lib/supportChat.ts` (o widget dentro do app.orvya.net, identificado) |
| Apps | iOS e Android abrem o widget numa WebView com a identidade do usuário (branch `feat/captain-widget` nos worktrees `orvya_ios-captain` e `orvya_android-captain`) |

**Regras:**

- O visitante só passa a existir quando escreve ou se identifica: abrir o widget não cria contato.
- Uma conversa por visitante em cada caixa (chave `web:<SupportContactInbox>`), reaberta quando ele volta.
- **Identidade:**
  - `setUser` com o identificador do site e `identifierHash` (HMAC-SHA256 com o segredo da caixa) junta a conversa ao contato desse identificador e, na caixa que liga usuários, ao usuário do Orvya;
  - sem o HMAC, o contato só recebe nome, e-mail e atributos, sem juntar com outro.
- **Proteções:**
  - domínios permitidos no `frame-ancestors` da página do widget;
  - limites por IP e por visitante;
  - arquivos conferidos pelo conteúdo.

## Captain no Atendimento (Super Admin › Captain)

Área Clientes; alterar exige `platform.write`. Abas: Visão geral, Assistentes, Documentos, FAQs, Ferramentas, Playground, Motor (Claude) e App dos escritórios.

| Camada | Arquivos |
| --- | --- |
| Banco | migration `2026_12_04_200000_captain`: `CaptainAssistant`, `CaptainDocument`, `CaptainResponse` (FAQs aprovados e pendentes), `CaptainScenario`, `CaptainCustomTool`, `CaptainMcpServer` e `CaptainSession` (sessão do agente por conversa, com o gasto). Tabelas de plataforma, só para o `orvya_admin` |
| Backend | `Modules/Captain/`:<br>• assistentes e agentes: `CaptainAssistantsService` (CRUD e publicação do agente), `CaptainPrompt` (prompt do Captain do Chatwoot);<br>• conhecimento e ferramentas: `CaptainKnowledge` (documentos e FAQs), `CaptainTools` (`faq_lookup`, `handoff`, `resolve_conversation`, `add_private_note`, `add_label_to_conversation` e ferramentas HTTP próprias);<br>• resposta e Copilot: `CaptainReplyService` (job `captain.reply`), `CaptainCopilot` (reescrever, resumo, sugestão, perguntas e FAQs da conversa);<br>• configuração e motor: `CaptainSettings` (chave da Anthropic, tetos), `OutboundUrl` (chamadas só para IPs públicos, sem redirecionamento), `Engine/ManagedAgentsEngine` (SDK `anthropic-ai/sdk`) e `Engine/FakeEngine` (testes) |
| Frontend | `modules/superadmin/pages/captain/` (abas, edição do assistente, cartão do Captain na caixa) e `pages/support/CaptainCopilot.tsx` (Copilot na conversa) |

**Funcionamento:**

- **Resposta:** numa caixa com assistente, a mensagem de uma conversa em atendimento automático vai para o job `captain.reply`. Uma sessão do Managed Agents por conversa, com o teto da sessão. A resposta sai pelo canal com o autor "Captain".
- **Ferramentas:**
  - `handoff` passa a conversa para a equipe, com o aviso de sempre;
  - `resolve_conversation` encerra a conversa.
- **Falhas:** sem chave, no teto do mês, com erro ou sem resposta, a conversa vai para a equipe como antes do Captain.
- **Agente:** não recebe o toolset de sandbox (bash, arquivos, web), só as ferramentas do Captain e os servidores MCP cadastrados.
- **Copilot na conversa** (botão Captain no cabeçalho):
  - resumo e perguntas sobre a conversa;
  - "Sugerir resposta", que vai para a caixa de mensagem para revisar;
  - FAQs da conversa, que entram como pendentes no assistente.
- **Caixa de mensagem** (botão Captain):
  - sem texto, sugere a resposta;
  - com texto, as reescritas do Chatwoot: corrigir, melhorar e os tons profissional, amigável, casual, direto e confiante.
- **Aprender com as conversas:** o assistente com essa opção gera FAQs pendentes de cada conversa encerrada (job `captain.faqs`).

## Captain no app dos escritórios

| Camada | Arquivos |
| --- | --- |
| Banco | migration `2026_12_04_300000_captain_office`:<br>• `CaptainAccount`, uma por escritório: provedor `CAPTAIN`, `CHATGPT` ou `CLAUDE`, modelo, funcionalidades, quem usa, teto do mês, chave do Claude e tokens do ChatGPT cifrados, último erro;<br>• `CaptainUsage`: uma linha por pedido, com funcionalidade, tarefa, situação e tokens.<br>RLS por escritório; o `orvya_app` só lê e insere o uso (`database/sql/rls.sql`).<br>migration `2026_12_04_400000_captain_chat`:<br>• `CaptainChat`: conversa de uma pessoa (só ela vê), com título, fixada e data da última mensagem;<br>• `CaptainChatMessage`: mensagens; a da pessoa traz as menções e a habilidade, a do Captain traz as partes (texto e consultas, na ordem), as propostas e a situação (`OK`, `FAILED` ou `STOPPED`).<br>RLS por escritório; o filtro por pessoa fica no serviço |
| Backend | `Modules/Captain/Office/`:<br>• política e conta: `OfficePolicy` (GlobalSetting `captain.office`), `OfficeAccountService` (conta, credenciais, permissões, tetos, franquia e registro do uso), `ChatGptOAuth` (PKCE S256, state e nonce presos ao escritório e à pessoa, renovação);<br>• motor: `OfficeLlm`, `OfficeLlmClient` (Messages API da Anthropic com ciclo de ferramentas; API Responses do ChatGPT por SSE), `OfficeLlmException`, `FakeOfficeLlm` (testes);<br>• tarefas: `OfficeContext` (contexto do processo e da publicação, sem segredo de justiça), `OfficeTasks` (reescrever, publicação e processo), `OfficeCopilot` (ferramentas de leitura, cálculo de prazo e propostas de atividade e minuta);<br>• chat: `OfficeChat` (conversas, menções, habilidades e a resposta em eventos SSE no corpo do POST);<br>• Super Admin: `OfficeAdminService` (escritórios do mês e fatura das extras);<br>• HTTP: `OfficeController`, `OfficeAdminController` e `Schemas` |
| Frontend | `modules/admin/CaptainTab.tsx` (Configurações › Captain); `modules/captain/`: `api.ts`, `ProviderLogo`, `CaptainRewrite` (botão nos textos), `CaptainCards` (publicação e processo, com o atalho "Conversar sobre…") e `CaptainChatButton` ("Perguntar ao Captain" no cabeçalho e no menu do celular); `modules/captain/chat/`: `CaptainChatPage` (página `/app/captain/:chatId?`), `Composer` (caixa com @ e /), `MessageView` (respostas e cartões de proposta) e `markdown` (Markdown seguro e HTML da minuta); `pages/captain/TenantsTab.tsx` (Super Admin) |

**Conta de IA do escritório** (Configurações › Captain, administradores):

- **Captain:** a IA do Orvya, pela chave da plataforma. O plano inclui uma franquia de ações por mês. As extras vão para a fatura do Orvya, ao preço da política; sem preço, o Captain para no fim da franquia.
- **ChatGPT:**
  - pela assinatura de quem conecta, em "Continuar com ChatGPT", com OAuth, PKCE e o código que a OpenAI mostra ou a volta em `/app/config/captain/chatgpt`;
  - os limites são os da conta pessoal de quem conectou;
  - fica "aguardando aprovação" até `CAPTAIN_CHATGPT_CLIENT_ID` existir.
- **Claude:** pela chave de API do Console da Anthropic, conferida em `GET /v1/models` antes de salvar. Só os 4 últimos caracteres voltam para a tela.
- **Mais ajustes:** funcionalidades (textos, publicações, processos, perguntas), quem usa (toda a equipe ou administradores), teto mensal e uso do mês por funcionalidade e por pessoa.
- **Erros:**
  - chave ou token recusado marca a conta com erro e avisa os administradores uma vez;
  - limite do provedor vira 429; os demais erros viram 502.

**Rotas** (`api/v1/captain/*`):

| Rota | Uso |
| --- | --- |
| `GET status` | O que a pessoa pode usar |
| `GET` e `PUT account` | Ver e alterar a conta |
| `PUT` e `DELETE account/claude-key` | Salvar e remover a chave do Claude |
| `POST account/chatgpt/start`, `POST account/chatgpt/finish`, `DELETE account/chatgpt` | Conectar e desconectar o ChatGPT |
| `GET usage` | Uso do mês |
| `POST tasks/rewrite` | Reescrever |
| `POST tasks/publications/{id}` | Tarefa da publicação |
| `POST tasks/matters/{id}` | Tarefa do processo |
| `POST copilot` | Pergunta avulsa (o app usa o chat; fica por compatibilidade) |
| `GET chat/config` | Habilidades e tipos de menção que a pessoa pode usar |
| `GET chat/mentions` | Itens para citar com @ (`q`, `type`), com as permissões e sem segredo de justiça |
| `POST chat/messages` | Envia a mensagem (ou `regenerate`) e devolve a resposta em eventos: `start`, `text`, `tool`, `tool_done`, `proposal`, `done` e `error` |
| `GET chats`, `GET`, `PATCH` e `DELETE chats/{id}` | Conversas da pessoa: busca (título e mensagens), abrir, renomear, fixar e excluir |

**O que o Captain faz no app:**

- **Textos:** linguagem simples, mais formal, mais curto, mais amigável, corrigir e traduzir (inglês e espanhol), com prévia antes de usar.
- **Publicação:**
  - resumo, ato, providência, urgência e audiência;
  - prazo sugerido, calculado no servidor com `Dates::deadline` e os feriados do escritório;
  - as sugestões entram na distribuição.
- **Processo:** resumo, situação atual, linha do tempo e próximos passos.
- **Chat do Captain** (`/app/captain`, o "Perguntar ao Captain" do cabeçalho):
  - página inteira, com as conversas da pessoa à esquerda (fixadas, hoje, ontem, 7 e 30 dias), busca no título e nas mensagens, renomear, fixar e excluir;
  - na conversa nova, a saudação, as sugestões compactas acima do composer e o composer no centro. Ao enviar, as sugestões se recolhem com transição e o composer (o mesmo elemento, sem perder o foco) desliza para o rodapé; com "reduzir movimento", sem animação. O foco desenha a moldura inteira do composer, na cor do Captain;
  - **@** cita um processo, contato, atividade, documento ou publicação. O item vira selo, vai ao servidor só como id e é relido com as permissões de quem pergunta. Itens sem acesso entram como "indisponível";
  - **/** escolhe uma habilidade: resumir processo, minha semana, triagem de publicações, preparar audiência, panorama do cliente, explicar ao cliente, redigir minuta, escrever e-mail, revisar texto, calcular prazo, transformar em tarefas e resumo financeiro. A habilidade que pede um item abre a busca do @ já filtrada;
  - ferramentas: ler processos, contatos, atividades, documentos (o texto do documento padrão), publicações e financeiro, cada um com a permissão de quem pergunta. Para "quantos processos tenho?" ou "quais são os meus processos?", o `panorama_processos` conta a carteira sem precisar de termo (ativos, encerrados, por tipo, em segredo de justiça e os da pessoa ou da equipe dela) e lista os 15 mais recentes;
  - o prazo é calculado no servidor (`Dates::deadline`, feriados e recesso do escritório), nunca pelo modelo;
  - propostas viram cartões: prazo, tarefa, audiência e evento abrem o formulário de sempre, preenchido. O título vem da tabela de títulos do escritório: o `propor_atividade` lista os cadastrados de cada tipo e recusa um título de fora (devolve os mais parecidos para o Captain tentar de novo); a proposta leva o item, e o formulário já abre com ele escolhido, com a observação padrão do título. Sem título cadastrado no tipo, o sugerido segue e a pessoa escolhe ou cadastra um; a minuta tem prévia, copiar e "Salvar nos documentos" (documento padrão, vinculado ao processo ou contato). Nada é criado sem a pessoa salvar;
  - a resposta chega em tempo real, com as consultas ao Orvya em etapas recolhíveis. Parar guarda a resposta até onde chegou; refazer troca a última; copiar leva o texto sem a marcação;
  - os cartões do processo e da publicação têm "Conversar sobre…", que abre o chat com o item citado (pelo estado da navegação, fora da URL);
  - cada resposta conta uma ação (tarefa `chat` ou `chat:<habilidade>`).
- **Persistência:** as conversas do chat ficam guardadas para a pessoa; os resultados das tarefas (textos, publicação e processo) não.

**Privacidade:**

- Processos em segredo de justiça ficam sempre fora: nas tarefas e nas ferramentas do Copilot. No panorama da carteira entram só na contagem, sem título nem dados.
- Chaves e tokens são cifrados e nunca voltam para a tela.

**Super Admin › Captain › App dos escritórios** (área Clientes):

- política: liga, contas de IA permitidas, modelo do Captain, preço da ação extra, franquia padrão e por plano;
- escritórios do mês: conta de IA, ações por provedor, franquia, extras e fatura;
- "Emitir cobrança": mês fechado, extras de no mínimo R$ 5, área Cobrança e `platform.billing.write`. Usa `InvoicesAdminService::create`, com `operationId` determinístico por escritório e mês, então não cobra duas vezes.

## Configuração

| Variável | Uso |
| --- | --- |
| `ANTHROPIC_API_KEY` | Chave da plataforma (Captain do Atendimento e Captain dos escritórios), quando não está salva no Motor |
| `CAPTAIN_CHATGPT_CLIENT_ID` | Client ID do Sign in with ChatGPT; sem ele, o ChatGPT fica "aguardando aprovação" |
| `CAPTAIN_CHATGPT_AUTHORIZE_URL`, `CAPTAIN_CHATGPT_TOKEN_URL`, `CAPTAIN_CHATGPT_API_URL`, `CAPTAIN_CHATGPT_MODEL`, `CAPTAIN_CHATGPT_SCOPES` | Endereços, modelo e escopos do ChatGPT (padrões no `config/orvya.php`) |

## Testes

- **Backend:** `SupportInboxesTest`, `CaptainTest`, `CaptainOfficeTest` (inclui os clientes do Claude e do ChatGPT por streaming, com transporte falso) e `CaptainChatTest`. Os motores são trocados por `FakeEngine` e `FakeOfficeLlm`, e nenhum teste chama API paga.
- **Frontend:** `InboxesPage.test`, `CaptainTab.test`, `TenantsTab.test`, `CaptainCopilot.test` e, no chat, `CaptainChatPage.test`, `Composer.test` e `markdown.test`.

## Limitações conhecidas

- O ChatGPT depende da aprovação do Orvya pela OpenAI e do client ID.
- Não há revogação remota do token do ChatGPT ao desconectar: o Orvya apaga os tokens.
- Não há opt-out de IA por cliente do escritório (`Contact.aiOptOut` saiu em 01/12/2026). Só o segredo de justiça bloqueia.
- Os resultados das tarefas não ficam salvos.
- O chat não tem anexos nem ditado por voz: o reconhecimento de voz do navegador manda o áudio ao Google. Para usar um arquivo, salve-o nos documentos e cite com @.
- A resposta em tempo real precisa do `location` próprio no nginx (`/api/v1/captain/chat/messages`, com `fastcgi_buffering off`); sem ele, o texto chega todo no fim.
