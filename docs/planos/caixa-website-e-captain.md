# Plano: caixa de entrada de website e Captain no Atendimento

Status: **aprovado em 03/12/2026** (Atendimento com caixas de website e Captain no Super Admin; Captain no app dos escritórios). Implementado em 03/12/2026 na branch `feat/captain` (fases 1 a 5 e A1 a A4; apps iOS e Android na branch `feat/captain-widget`), sem deploy. Pendente fora do código: A0 (client ID do Sign in with ChatGPT pela OpenAI) e a chave da Anthropic da plataforma. Comportamento atual em [caixas de website e Captain](../modulos/atendimento-website-e-captain.md). Protótipo navegável: https://claude.ai/artifact/3xq1QFrxnTA2E3nnio4YYn (privado).

## O que muda para quem usa

- **Atendimento › Caixas de entrada** (novo): cada canal vira uma caixa de entrada. O WhatsApp atual vira a primeira. A caixa de **website** gera um widget de chat que serve vários sites e apps com o mesmo token: orvya.net, ajuda.orvya.net, app.orvya.net (com a identidade do usuário logado) e os apps iOS e Android (por WebView).
- A **lista de conversas é uma só**: WhatsApp e website lado a lado, com filtro por caixa de entrada e selo do canal. Responder, atribuir, notas, etiquetas, adiar e resolver funcionam igual em todos.
- **Captain** (novo) no Super Admin, com Visão geral, Assistentes (básico, instruções, proteções, diretrizes de resposta, cenários, caixas de entrada e ferramentas), Documentos, FAQs, Ferramentas (instaladas, personalizadas e servidores MCP), Playground e Motor.
- **Na conversa**: o Captain responde primeiro nas caixas em que está ligado e transfere para a equipe quando precisa. No editor, o botão Captain oferece sugerir resposta, resumir, reescrever e follow-up. O painel **Copilot** responde perguntas sobre a conversa, o cliente e o atendimento.

## Ponto de partida no código

- **Os dois recursos já existiram e foram removidos em 01/12/2026, "por decisão do dono"** (commit `307817ce`, PR #7; ver `docs/modulos/descontinuados.md`). Reintroduzir reverte essa decisão. O código antigo continua consultável com `git show 307817ce^:<caminho>`:
  - `Support/Site/SiteChatChannel.php` serve de base para o canal de website;
  - `Support/Assistant/*` traz o teto diário, o filtro de saída e o código de identidade por e-mail.
- **Abstração de canal pronta:** a interface `Support/SupportChannel.php` e o registro `SupportChannels`. Falta tirar o `'WHATSAPP'` fixo de `SupportConversationsService::start` (:372).
- **O Super Admin ainda não tem tempo real:** a lista é consultada a cada 10 s e a conversa a cada 4 s. O widget precisa de push (ver Fase 1).
- **Licença do código do Chatwoot:**
  - **Widget e SDK:** `app/javascript/widget`, `app/javascript/sdk` e os controllers `api/v1/widget` são MIT. Podem ser copiados mantendo o aviso de copyright.
  - **Captain:** os modelos, serviços, ferramentas, Copilot e LLM ficam em `enterprise/`, sob a Chatwoot Enterprise License. O dono informou que tem licença. Mesmo assim, o texto da licença proíbe "copy, merge, publish, distribute" fora do uso com o Chatwoot sob assinatura, então **vale ter por escrito, com a Chatwoot, que a licença cobre o uso dentro do Orvya**.
  - **Fora de `enterprise/`:** as tarefas do editor (`lib/captain/*`: reescrever, resumir, sugerir, follow-up) são MIT.
  - **Marca:** "Captain" é nome de produto da Chatwoot. O dono pediu a marca idêntica, e isso está incluído no mesmo acordo a confirmar.

## Arquitetura

### Caixas de entrada (backend Laravel, módulo `Support`)

- **Nova tabela `SupportInbox`**, sem `tenantId`, porque o suporte é da plataforma:
  - campos: `channel` (WHATSAPP|WEBSITE), `name`, `settings` (jsonb), `websiteToken` (único), `hmacSecretEnc`, `allowedDomains[]`, `captainAssistantId?`, horário e mensagens de ausência;
  - a migration cria a caixa do WhatsApp atual e preenche `SupportConversation.inboxId`.
- **Nova tabela `SupportContactInbox`:** `contactId`, `inboxId`, `sourceId` (identificador do visitante), `pubsubToken` e `hmacVerified`. Segue o modelo `contact_inbox` do Chatwoot.
- **Canal `WebsiteChannel implements SupportChannel`,** com capacidades de texto, anexos e mensagens interativas simples, e sem `replyBlocked`, porque não há janela de 24 h.
- **API pública do widget** (`#[PublicRoute]`, por `website_token`, com Origin conferida contra `allowedDomains`), espelhando o contrato `api/v1/widget/*` do Chatwoot para o widget portado funcionar sem reescrita:
  - `GET config` (aparência e o JWT do visitante);
  - `POST/GET conversations`, `POST/GET messages` e `POST contacts/set_user` (identidade com `identifier_hash` = HMAC-SHA256 do identificador);
  - `POST conversations/transcript` (continuidade por e-mail).
  - Tudo sob rate limit por IP e por visitante, e anexos com o mesmo limite do WhatsApp.
- **Tempo real:** o relay SSE existente (`services/realtime`) ganha um canal público autorizado pelo `pubsubToken` do visitante. O conector ActionCable do widget é trocado por `EventSource`. O Super Admin segue com polling na Fase 1; o SSE dele fica para a Fase 5.
- **Identidade no app:** `/auth/me` publica `supportHmac`, e o app injeta `setUser` com nome, e-mail e escritório. A equipe vê o escritório na conversa, como já acontece no WhatsApp.

### Widget e SDK (frontend)

- **`frontend/apps/widget`:** porte do widget Vue 3 do Chatwoot (MIT), com marca, cores e textos do Orvya, como app separado do Vite. Fica isolado do React do app de propósito: mantém o código idêntico ao original e facilita trazer correções do Chatwoot.
- **SDK `sdk.js`:** porte de `app/javascript/sdk` (JS puro), com os globais `window.orvyaSDK` e `window.$orvya`. Ele cria o balão e o iframe e aceita `setUser`, `setLabel`, `toggle` e `reset`.
- **Apps iOS e Android:** uma WebView do widget com `website_token` e a identidade do usuário. A resposta da equipe chega por push, aproveitando o `SupportPush` (APNs) e o FCM pendente do Android.

### Captain (backend + Claude Managed Agents)

- **Tabelas novas** (porte dos modelos de `enterprise/app/models/captain`):
  - `CaptainAssistant`: nome, descrição, produto, mensagens, instruções, proteções, diretrizes, funcionalidades, público, horário, `agentId` e `agentVersion`;
  - `CaptainDocument`: URL ou PDF, conteúdo e status de sincronização;
  - `CaptainResponse`: as FAQs, com status aprovada ou pendente e a origem (documento ou conversa);
  - `CaptainScenario`, `CaptainCustomTool`, `CaptainMcpServer`, `CaptainInbox`;
  - `CaptainSession`: conversa ↔ sessão do Managed Agents.
- **Motor:** Claude Managed Agents (beta). Cada assistente vira um **agente** persistido:
  - o prompt do sistema é montado de instruções, proteções, diretrizes e cenários;
  - "Salvar e publicar" gera uma nova versão do agente;
  - modelo padrão `claude-opus-5-5` (configurável), com o fallback de recusa ligado.
- **Uma sessão por conversa,** criada no primeiro turno do Captain e encerrada ao resolver. A mensagem do cliente entra como `user.message`, e o job `captain.reply` (fila nova `orvya-captain`) acompanha o stream da sessão e publica a resposta pelo canal da conversa.
- **Ferramentas do Orvya como custom tools,** respondidas pelo backend com o escopo da conversa:
  - `faq_lookup`, `handoff`, `resolve_conversation`, `add_private_note`, `add_label`, `update_priority`, `verify_email_code` e `tenant_lookup` (só leitura), espelhando `enterprise/lib/captain/tools`;
  - as ferramentas HTTP personalizadas e os servidores MCP do painel entram como MCP da sessão, com credenciais no **cofre (vault)** da Anthropic.
- **Busca de conhecimento:** full-text do PostgreSQL em português, com trigramas, sobre FAQs e trechos de documentos. Não exige outro provedor. Embeddings ficam como evolução, se a qualidade pedir.
- **Rotinas:**
  - rastreamento e reprocessamento de URLs pelo job `captain.document.sync`, que gera FAQs pendentes;
  - FAQs a partir de conversas resolvidas (`captain.conversation.faq`);
  - resolução por inatividade com revisão.
- **Tarefas do editor** (porte do MIT `lib/captain/*`): chamadas simples à Messages API, sem agente.
- **Copilot:** uma sessão do Managed Agents por atendente e conversa, com ferramentas de leitura (conversas, contato, relatórios) e confirmação antes de qualquer ação.
- **Controles:**
  - chave em `GlobalSetting` cifrada, com `ANTHROPIC_API_KEY` no `.env` valendo mais;
  - teto diário e mensal em US$, com alerta;
  - `FeatureFlag` desligada por padrão;
  - toda resposta do Captain marcada como tal na conversa;
  - auditoria no `AuditLog`.

### Custos e privacidade

- **Custo:** o Managed Agents cobra o tempo de sessão além dos tokens. O prompt do sistema e as ferramentas ficam em cache (os prefixos são estáveis), e o consumo aparece em Captain › Motor.
- **Privacidade:**
  - as conversas vão para a Anthropic e as sessões guardam histórico até serem apagadas. O plano apaga a sessão ao resolver, mais um expurgo diário;
  - o Managed Agents não tem retenção zero (ZDR);
  - é preciso atualizar a política de privacidade e o aviso no widget ("Você está falando com um assistente de IA").

## Captain no app dos escritórios (conta de IA do escritório)

Status: **aprovado em 03/12/2026** (protótipo no modo **App do escritório** do mesmo link). O Captain do Atendimento do Super Admin (seções acima) foi aprovado em 03/12/2026. **Sem assistente para os escritórios** (decisão de 03/12/2026): o Captain no app é ferramenta da equipe do escritório (editor, publicações, processos, Copilot), não atende os clientes deles.

### Como o Chatwoot oferece o Captain às contas (mapeado no código)

| No Chatwoot | Onde | Licença |
| --- | --- | --- |
| Integração OpenAI com a chave da própria conta (`config/integration/apps.yml` › `openai`, hook da conta com `api_key`); `Captain::BaseTaskService#llm_credential` usa a chave da conta antes da chave da instalação | Configurações › Integrações › OpenAI | MIT |
| Tarefas do editor: reescrever, corrigir, resumir, sugerir resposta, follow-up, sugerir etiqueta (`lib/captain/*`) | Editor da conversa | MIT |
| Configurações do Captain: modelo por recurso (Editor, Assistente, Copilot), funcionalidades (transcrição de áudio, busca na central), créditos (`PreferencesController`, `Llm::FeatureRouter`, `config/llm.yml`) | Configurações › Captain | Enterprise/Cloud |
| Copilot na conversa | Painel lateral | Enterprise |

O Chatwoot só tem o provedor OpenAI, por chave de API. No Orvya o escritório escolhe **ChatGPT pela assinatura (OAuth)**, **Claude por chave de API** ou **Captain**, a IA do próprio Orvya: "Captain" é usado como marca do Orvya, sem chave nem conta externa, cobrado na fatura do plano.

### O que o escritório ganha

- **Configurações › Captain** (aba nova):
  - conta de IA, modelo por recurso, funcionalidades (editor, publicações, processos, Copilot, transcrição);
  - teto mensal e quem pode usar;
  - privacidade: segredo de justiça e clientes que não autorizam IA ficam de fora;
  - uso do mês.
- **Processo:** "Resumir processo", "Resumir e sugerir prazo" na publicação (com feriados do escritório e botão para criar o prazo) e o botão Captain no texto ao cliente (linguagem simples, mais formal, mais curto, corrigir, traduzir).
- **"Perguntar ao Captain"** na barra superior: um Copilot sobre prazos, processos, publicações, clientes e financeiro, com as permissões do usuário (RLS e papéis).
- **Super Admin › Captain › App dos escritórios:** o que cada plano libera, quais provedores são permitidos e quantos escritórios usam cada um. O Super Admin não vê tokens nem chaves.
- **Ícones oficiais:**
  - ChatGPT: `openai.png` e `openai-dark.png` do Chatwoot;
  - Claude: marca do pacote simple-icons (`claude.svg`, CC0), na cor #D97757;
  - Captain (IA do Orvya): ícone do Captain (`captain.png` e `captain-dark.png` do Chatwoot).
  - Os botões seguem as regras de marca de cada empresa, como o rótulo "Continuar com ChatGPT".

### ChatGPT pela assinatura (Sign in with ChatGPT)

- **Fluxo:**
  1. O botão "Continuar com ChatGPT" leva a `auth.openai.com`.
  2. A pessoa entra na conta dela e autoriza o Orvya.
  3. O código volta para o callback do Orvya, que troca pelo token.
  - O fluxo é OAuth 2.0 com authorization code, PKCE S256, `state` e `nonce` (OIDC).
  - Escopos: identidade (`openid profile email`) mais o escopo de inferência ("plan usage"), que o usuário autoriza explicitamente.
  - Os modelos e limites são os do plano Plus/Pro do usuário.
- **Requisito antes de construir:** para um app web comercial hospedado, o Sign in with ChatGPT está em **trial limitado para parceiros selecionados**, e o uso do plano exige formulário de interesse e aprovação da OpenAI. O Orvya precisa ser aprovado e receber o client ID (`oaiapp_…`) antes da Fase A1.
  - Fontes: [Sign in with ChatGPT no site](https://developers.openai.com/siwc/website), [Quickstart](https://developers.openai.com/siwc/quickstart), [uso do plano](https://developers.openai.com/siwc/token-sharing-open-source).
- **Tokens:**
  - access e refresh cifrados por escritório, numa tabela com RLS;
  - renovação automática e revogação pelo Orvya ou pela conta OpenAI;
  - o e-mail pode vir ausente ou não verificado, então não é usado como identidade no Orvya.
- **O plano é pessoal:** a conexão fica ligada ao usuário que autorizou. A tela mostra de quem é a conta ("helena@… · Plus") e o administrador decide quem do escritório pode usar.

### Claude por chave de API

- **Por que não há login por assinatura:** a Anthropic não permite que apps de terceiros ofereçam login do Claude.ai nem usem as credenciais dos planos Free/Pro/Max/Ultra em nome dos usuários, nem que guardem tokens de sessão do Claude.ai. Fonte: [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance).
  - Opção avaliada e descartada pelo dono em 03/12/2026: o Orvya como conector MCP dentro do Claude.
  - Resultado: o Claude entra **só por chave de API** do Console da Anthropic.
- **Chave:**
  - validada com `GET /v1/models`, como o `KeyValidator` do Chatwoot;
  - cifrada (`Core/Support/Crypto`) por escritório, com RLS;
  - nunca vai para o frontend nem para os logs.
- **Motor:**
  - o Copilot é um agente do Managed Agents criado na conta da Anthropic do escritório;
  - editor, publicações e processos usam a Messages API;
  - padrão `claude-opus-5-5` com fallback de recusa.

### Captain (IA do Orvya) e motor comum

- **Captain:**
  - a chave da plataforma (Claude), com contador de ações por escritório;
  - franquia do plano e pacotes na fatura;
  - mesmo desenho da Análise com IA removida em 01/12 (`git show 307817ce^:backend/app/Modules/AiAnalysis/`).
- **Interface `CaptainEngine`** com três implementações:
  - **ChatGPT (plano do usuário):** o Orvya conduz o ciclo de ferramentas;
  - **Claude (chave do escritório):** Messages API e Managed Agents;
  - **Captain:** Claude com a chave da plataforma.
- **Ferramentas do Copilot,** sob o RLS do escritório e as permissões do usuário:
  - consultar processos, andamentos, publicações, prazos e agenda, contatos e financeiro (só leitura);
  - criar prazo e enviar pelo Portal, só com confirmação do usuário.
- **Falhas:**
  - token expirado, chave inválida ou limite do plano atingido não derrubam o fluxo;
  - o recurso mostra "Reconecte ou revise a conta de IA" e avisa os administradores;
  - cada chamada roda por job com novas tentativas.

### Fases desta parte (depois da Fase 3 do Atendimento)

| Fase | Entrega |
| --- | --- |
| A0 | Aprovação do Orvya no Sign in with ChatGPT e no uso do plano (OpenAI); client ID e callbacks |
| A1 | Conta de IA do escritório: OAuth do ChatGPT, chave do Claude, Captain; cofre, teto e uso; `CaptainEngine` |
| A2 | Editor (botão Captain nos textos), resumo e prazo de publicações, resumo de processo |
| A3 | Copilot "Perguntar ao Captain" com ferramentas de leitura e ações confirmadas |
| A4 | Política por plano no Super Admin, ações do Captain na fatura, relatórios de uso |

## Fases

| Fase | Entrega | Pronto quando |
| --- | --- | --- |
| 0 | Decisões: reverter a remoção de 01/12, confirmar a licença e a marca com a Chatwoot, conta e chave da Anthropic | Itens respondidos |
| 1 | `SupportInbox`, migração do WhatsApp, canal e API de website, SDK e widget portados, telas Caixas de entrada e Nova caixa, lista unificada com filtro | Visitante do orvya.net conversa com a equipe; testes de API, HMAC e domínio passam |
| 2 | Widget dentro do app.orvya.net com identidade, WebView no iOS e Android, push da resposta | Usuário logado abre o chat no app e no celular, identificado |
| 3 | Captain: assistentes, documentos, FAQs, cenários, proteções, diretrizes, motor no Managed Agents, resposta automática e transferência | O Captain responde nas caixas ligadas e transfere; playground funciona |
| 4 | Tarefas do editor e Copilot | Botão Captain e painel Copilot no Atendimento |
| 5 | Ferramentas personalizadas e MCP, FAQs de conversas, relatórios do Captain, SSE no Super Admin | Visão geral com números reais |

## Verificação

- `scripts/checks.sh all` em cada fase: Pint, Larastan, PHPUnit com PostgreSQL e RLS, tipos, lint, Vitest, build e E2E.
- **Testes do backend:**
  - API do widget: token, domínio, HMAC, rate limit e continuidade;
  - `WebsiteChannel` no fluxo `receive`/`send`;
  - Captain com o Managed Agents simulado: nenhum teste chama a API paga, como já é regra;
  - ferramentas com escopo e recusa.
- **E2E (Playwright):** criar a caixa, conversar pelo widget numa página de teste e responder pelo Super Admin.
- Página `docs/modulos/atendimento-website-e-captain.md`, entrada no `CHANGELOG.md` e atualização de `descontinuados.md`.
