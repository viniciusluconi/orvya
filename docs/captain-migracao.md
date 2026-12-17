# Assistente e Copilot no Orvya — migração do Assistente

Documento da Etapa 1 (inventário e plano). Escrito em 08/12/2026. Referência de leitura:
`/root/ref/chatwoot` (Chatwoot v4.20.3, clone raso oficial). Instalação alvo: `/root/orvya`
(desenvolvimento, Docker, watcher que recompila e recarrega).

---

## 0. O que o enunciado presume e o que o repositório mostra

Seis pontos do pedido não correspondem ao estado do `/root/orvya` nem ao do Chatwoot. Em todos eles vale a regra do
próprio pedido ("quando o Chatwoot depender de algo que não existe no Orvya, use o equivalente da
stack atual"), e a escolha fica registrada aqui.

| Pedido                                                                                                              | Realidade do repositório                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Decisão                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Portar "para TypeScript/Next.js/React", com "o SDK oficial da Anthropic em TypeScript"                              | O backend é **PHP 8.3 / Laravel** (`backend/app/Modules/<Modulo>`), com o **SDK oficial da Anthropic em PHP** já no `composer.json` (`anthropic-ai/sdk ^1.0`) e já em uso em `OfficeLlmClient`. Não há Next.js: o front é **React 19 + Vite + TanStack Query + react-router**, em `frontend/apps/web`                                                                                                                                                                                                                                                      | O núcleo é portado para **PHP/Laravel**, com o SDK PHP da Anthropic. Criar um serviço TypeScript paralelo só para o Assistente duplicaria autenticação, RLS multi‑tenant, permissões, fila e armazenamento. A cobertura exigida (mensagens, tool use, streaming, contagem de tokens) o SDK PHP já dá                                                   |
| "O plano geral está em `/root/orvya/docs/plano.md`"                                                                 | Não existe `docs/` no repositório, nem `plano.md` em lugar nenhum                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Este documento passa a ser a referência da migração. `docs/plano.md` foi criado na Etapa 2 com o acompanhamento das etapas                                                                                                                                                                                                                          |
| "Confirme que `https://app.orvya.net/` abre com o Assistente e o Copilot funcionando"                                  | `app.orvya.net` resolve para **179.198.98.94**, e este servidor é **187.77.254.73**: é outra máquina, a instalação de **produção**. O nginx deste host não serve esse domínio. A instalação de testes em `/root/orvya` responde em **`http://127.0.0.1:8088`**, com o nginx em modo HMR encaminhando para o Vite (`web-dev:5173`)                                                                                                                                                                                                                          | A conferência de cada etapa é feita em **`http://127.0.0.1:8088`**, que é a instalação de testes que o pedido manda editar. Publicar em produção é outra operação, fora do que foi pedido aqui, e não foi feita                                                                                                                                     |
| "A página atual Assistente é substituída pela página Assistente"; "o módulo se chama Assistente"; pastas/tabelas `captain_*` | **Já está assim no código**: o módulo é `backend/app/Modules/Captain`, o front é `frontend/apps/web/src/modules/captain`, as tabelas são `Assistente*`, as rotas são `/api/v1/captain` e `/api/v1/superadmin/captain`. O que sobrou de "Assistente" é **texto de interface, prompts e comentários** (72 arquivos)                                                                                                                                                                                                                                                | A renomeação de código está feita. A Etapa 5 passa a ser **limpeza de texto** ("Assistente" → "Assistente" na interface, nos prompts e nos comentários) e **remoção da camada de motores**, não renomeação de pastas                                                                                                                                      |
| "Pipeline de ingestão de documentos: upload/URL → extração de texto → **chunking** → embeddings → busca semântica"  | O Captain do Chatwoot **não tem tabela de trechos**. O `CrawlJob` grava o texto em `Document.content` (teto de 200 000 caracteres), o `ResponseBuilderJob` chama o `FaqGeneratorService`, que devolve `{"faqs":[{question,answer}]}`, e cada par vira uma linha de `AssistantResponse` com o `embedding` de `"#{question}: #{answer}"`. A busca é `nearest_neighbors(:embedding, …, distance: 'cosine').limit(5)` sobre essas FAQs. O `PaginatedFaqGeneratorService` (10 páginas por vez, 20 voltas) parte **a entrada do gerador**, não vetores guardados | Seguimos o Chatwoot: **não existe `CaptainChunk`**. O que é indexado e comparado é a FAQ. Isso corrige a seção 5.1 deste documento, escrita na Etapa 1 a partir do enunciado. É também o que faz a base ser revisável: a equipe aprova perguntas e respostas legíveis, não trechos cortados de um PDF                                               |
| Design: Plus Jakarta Sans (peso ≤ 500), primária índigo, Material Symbols (600/200/48), grade de 12 colunas         | O app usa **Inter**, **azul** (`--identity-deep`, `#3D8EF7`; escala `--identity-primary-50…950`), **ícones Lucide** (traço, grade 24) e preset **shadcn**, com componentes no estilo do Chatwoot. Já existe identidade visual própria do Captain em `frontend/apps/web/src/styles/captain.css` (`--identity-captain-*` aponta para o azul primário, com degradê até o laranja `captain-orange`; ver `docs/identidade-visual/assistente-cores.md`). O `frontend/.design-sync/conventions.md` descreve Roboto/SF Symbols e está desatualizado em relação ao app                                                                                            | As telas novas usam o **design system real do app** (Inter, azul, Lucide, `captain.css`), que é o que "vestir com o design system do Orvya" significa na prática. Adotar Plus Jakarta Sans/índigo/Material Symbols faria as telas do Captain parecerem de outro produto dentro do próprio Orvya e quebraria a regra de não usar hex fora dos tokens |

Nada disso muda o escopo funcional pedido: Assistente e Copilot com os mesmos conceitos, fluxos e
nomes do Chatwoot, um único motor Anthropic com chave global, embeddings locais e remoção da camada
de motores antiga.

---

## 1. Inventário do Assistente atual no Orvya (o "Assistente")

### 1.1 Backend — `backend/app/Modules/Captain` (4.885 linhas)

| Arquivo                                                                                                  | O que faz                                                                                                            | Destino                                                                  |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `CaptainModule.php`                                                                                      | Service provider; liga `OfficeLlm` a `OfficeLlmClient`                                                               | Fica, reescrito                                                          |
| `routes.php`                                                                                             | 36 rotas (ver 1.3)                                                                                                   | Reescrito                                                                |
| `CaptainController.php`                                                                                  | Super Admin › Motor: contas de IA da plataforma (Claude e ChatGPT)                                                   | **Reescrito** como Assistente › Configurações (só chave Anthropic + modelo) |
| `CaptainSettings.php`                                                                                    | `GlobalSetting['captain']`: chave Anthropic cifrada, `auth.json` do Codex cifrado, `officeProvider`                  | **Reduzido** a chave + modelo + ligado/desligado                         |
| `Schemas.php`                                                                                            | Validação do motor                                                                                                   | Reescrito                                                                |
| `AnthropicClient.php`                                                                                    | Cliente do SDK Anthropic: chave de API (`x-api-key`) **ou** token de assinatura (`Bearer` + `anthropic-beta: oauth`) | **Reduzido** a chave de API                                              |
| `ClaudeCodeRunner.php`                                                                                   | Roda o Claude Code CLI pelo serviço `ai-login`, com servidor MCP por resposta                                        | **Removido**                                                             |
| `CliLogin.php`                                                                                           | Cliente do serviço `ai-login` (`claude setup-token`, `codex login`)                                                  | **Removido**                                                             |
| `Office/OfficeController.php`                                                                            | Endpoints do app do escritório                                                                                       | Reescrito                                                                |
| `Office/OfficeAccountService.php`                                                                        | Conta de IA por escritório, tetos, credencial, `run()` com registro de uso                                           | **Reescrito** sem provedores: só tetos, permissão, uso                   |
| `Office/OfficePolicy.php`                                                                                | `GlobalSetting['captain.office']`: ligado, provedores, planos, franquia, preço extra, modelo, effort                 | **Reescrito** sem `providers`                                            |
| `Office/OfficeAdminController.php` / `OfficeAdminService.php`                                            | Super Admin › App dos escritórios: política, escritórios por conta, fatura das ações extras                          | Mantidos, sem a dimensão "provedor"                                      |
| `Office/OfficeLlm.php` (interface), `OfficeLlmClient.php`, `FakeOfficeLlm.php`, `OfficeLlmException.php` | Motor: Messages API da Anthropic (streaming, tool loop, uso) **e** API Responses do ChatGPT                          | **Reescrito**: só Anthropic. O `FakeOfficeLlm` continua para os testes   |
| `Office/ChatGptOAuth.php`                                                                                | OAuth PKCE do ChatGPT + renovação do token do Codex                                                                  | **Removido**                                                             |
| `Office/OfficeChat.php` (648 linhas)                                                                     | Página "Perguntar ao Assistente": conversas por pessoa, menções `@`, habilidades `/`, SSE, cancelamento                 | **Base do Copilot** (threads e mensagens)                                |
| `Office/OfficeChatAttachments.php`                                                                       | Anexos da mensagem                                                                                                   | Fica                                                                     |
| `Office/OfficeContext.php` (195 linhas)                                                                  | Contexto de publicações e processos, com segredo de justiça                                                          | Fica                                                                     |
| `Office/OfficeCopilot.php`                                                                               | Prompt de sistema + **15 ferramentas somente leitura** + propostas que exigem confirmação                            | **Base das ferramentas do Assistente**                                      |
| `Office/OfficeTasks.php`                                                                                 | Botão nos textos (corrigir, melhorar, formal…), análise de publicação e de processo                                  | Fica                                                                     |
| `Office/Schemas.php`                                                                                     | Validação do app e da política                                                                                       | Reescrito                                                                |

Ferramentas já existentes em `OfficeCopilot` (cobrem quase tudo que a Etapa 2 pede):
`buscar_processos`, `panorama_processos`, `ver_processo`, `listar_prazos`, `buscar_contatos`,
`ver_contato`, `buscar_atividades`, `ver_atividade`, `buscar_documentos`, `ver_documento`,
`calcular_prazo`, `listar_publicacoes`, `ver_publicacao`, `resumo_financeiro`, e as propostas
`propor_atividade` e `propor_documento` (não gravam: a pessoa confirma no formulário).
**Falta** ferramenta sobre o módulo **Cálculos** (`backend/app/Modules/Calculations`) e sobre
**Andamentos** em si (hoje só vêm dentro de `ver_processo`).

### 1.2 Banco

Tabelas vivas: **`CaptainAccount`**, **`CaptainUsage`**, **`CaptainChat`**, **`CaptainChatMessage`**
(todas com RLS por `tenantId`, também em `rls.sql`; o Super Admin lê pelo papel `orvya_admin`).

Migrations: `2026_12_04_200000_captain.php` (Assistente de plataforma, **já derrubado**),
`2026_12_04_300000_captain_office.php`, `2026_12_04_400000_captain_chat.php`,
`2026_12_04_500000_captain_office_effort.php`,
`2026_12_08_190000_remove_support_and_whatsapp.php` (derrubou `CaptainAssistant`,
`CaptainDocument`, `CaptainResponse`, `CaptainScenario`, `CaptainCustomTool`, `CaptainMcpServer`,
`CaptainSession` junto com o Atendimento).

Consequência: **a base de conhecimento, os assistentes, as FAQs, os cenários e as ferramentas
customizadas não existem hoje no Orvya.** Existiram por quatro dias, no escopo de plataforma e
ligados a caixas de entrada, e saíram com o Atendimento. É esse o buraco principal da migração — e
agora elas voltam **por escritório**, não por plataforma.

Postgres em uso: `postgres:16-alpine` — **sem pgvector**.

### 1.3 Rotas (`/api/v1`)

- `superadmin/captain/settings` (GET, PUT), `settings/chatgpt` (PUT, DELETE),
  `settings/cli-login` (POST, GET, POST code, DELETE) — **as de ChatGPT e CLI saem**
- `superadmin/captain/offices/policy` (GET, PUT), `offices` (GET), `offices/{tenantId}/invoice` (POST)
- `captain/status`, `captain/account` (GET, PUT), `account/claude-key` (PUT, DELETE),
  `account/chatgpt/*` (5 rotas), `account/cli-login/*` (4 rotas) — **todas as de credencial saem**
- `captain/usage`, `captain/tasks/rewrite`, `captain/tasks/publications/{id}`, `captain/tasks/matters/{id}`
- `captain/copilot`
- `captain/chat/config`, `chat/mentions`, `chat/messages` (SSE), `chats` (GET),
  `chats/{id}` (GET, PATCH, DELETE)

### 1.4 Frontend — `frontend/apps/web/src` (≈ 4.700 linhas)

- `modules/captain/`: `api.ts`, `CaptainCards.tsx`, `CaptainChatButton.tsx`, `CaptainRewrite.tsx`,
  `CliLoginModal.tsx` (**sai**), `ConnectAiButton.tsx` (**sai**), `ProviderLogo.tsx` (**sai**),
  `icons.tsx`, `chat/{CaptainChatPage,Composer,MessageView,api,attachments,markdown,routes}`
- `modules/admin/CaptainTab.tsx` (415 linhas) + `AdminTabs.tsx`: Configurações › Assistente do escritório
- `modules/superadmin/pages/captain/`: `CaptainPage.tsx`, `EngineTab.tsx` (**reescrito**),
  `TenantsTab.tsx`, `types.ts`
- `layouts/superAdminNav.tsx` (rótulo "Assistente" → "Assistente"), `layouts/AppShell.tsx`,
  `components/NavigationBreadcrumb.tsx`
- `styles/captain.css`: identidade visual do Assistente (marca, nome em degradê, faixa quadriculada,
  cartão, chip) — **já pronta e reaproveitada**
- Pontos de integração: `modules/matters/MatterOverview.tsx`,
  `modules/publications/AssignModal.tsx`, `modules/activities/ActivityTitleSelect.tsx`,
  `app/quickAdd.tsx`
- Permissões: `frontend/packages/shared/src/permissions.ts` (área `captain` → `CLIENTS`)

### 1.5 Serviços, `.env` e testes

- `services/ai-login` (Node, imagem `orvya-php/ai-login:2.0.0`, container no ar): logins pelas CLIs
  oficiais e execução do Claude Code com MCP por resposta. **Sai inteiro** (código, imagem,
  serviço no compose, volume tmpfs `/sessions`, segredo).
- `.env` / `.env.example`: `ANTHROPIC_API_KEY` **(fica)**, `CAPTAIN_CLAUDE_CODE_TOKEN`,
  `CAPTAIN_CHATGPT_CODEX`, `CAPTAIN_CODEX_CLIENT_ID`, `CAPTAIN_CHATGPT_CLIENT_ID`,
  `CAPTAIN_AI_LOGIN_SECRET`, `CAPTAIN_CHATGPT_AUTHORIZE_URL`, `CAPTAIN_CHATGPT_TOKEN_URL`,
  `CAPTAIN_CHATGPT_API_URL`, `CAPTAIN_CHATGPT_MODEL`, `CAPTAIN_CHATGPT_SCOPES` **(saem)**.
  Entram as do serviço de embeddings. Hoje nenhuma delas está preenchida no `.env` da instalação.
- Testes: `backend/tests/Feature/CaptainOfficeTest.php`, `CaptainChatTest.php`,
  `tests/Unit/SchemasPrismaTest.php`; no front, especificações de `CaptainChatPage`, `Composer`,
  `markdown`, `CaptainTab`, `EngineTab`, `TenantsTab`, `superAdminNav`, `icons.coverage`,
  `platform-permissions`; e2e `tests/e2e/tests/35-superadmin-review.spec.ts` e `40-superadmin-panel.spec.ts`.
- Limites por plano: `OfficePolicy` guarda, por `planId`, `enabled` e `includedActions`; o modelo
  `Plan` tem `features` (JSONB) e colunas próprias (`maxUsers`, `monitoredLawsuits`,
  `publicationNames`). Hoje **nenhum recurso "Assistente" está nos planos** — a franquia vive só na
  política do Assistente.
- Apps iOS/Android: **não estão neste repositório** (só o `scripts/fcm-credencial.sh` indica que
  existem). Eles consomem a mesma API `/api/v1`. Toda rota removida ou alterada está listada na
  seção 5.3 para o aviso aos apps.

---

## 2. Inventário do Captain/Copilot no Chatwoot v4.20.3

Tamanho do original, para dimensionar: **≈ 52.900 linhas** de backend
(`enterprise/app/{models,services,jobs,controllers,policies,builders,listeners,finders,validators}/captain|copilot`
e `enterprise/lib/captain`), **≈ 36.700 linhas** de frontend
(`app/javascript/dashboard/{routes,components-next,store,api,composables}`) e **≈ 27.000 linhas** de
especificações. **17 tabelas.**

### 2.1 Conceitos e onde vivem

| Conceito                              | Chatwoot                                                                                                                                                                      | Observação                                                                                                                     |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **Assistente**                        | `Assistente::Assistant` (`captain_assistants`): `config` JSONB, `response_guidelines`, `guardrails`                                                                              | Uma conta pode ter vários                                                                                                      |
| **Documento**                         | `Assistente::Document` (`captain_documents`): `external_link`, `content`, `status`, `sync_status`, `last_synced_at`                                                              | Ingestão de URL e PDF, crawling (`SimplePageCrawlService`, `FirecrawlService`), sync agendado (`Documents::ScheduleSyncsJob`)  |
| **Base de conhecimento / FAQ**        | `Assistente::AssistantResponse` (`captain_assistant_responses`): `question`, `answer`, **`embedding vector(1536)`**, `status` (approved/pending), `documentable` polimórfico     | Busca semântica: `has_neighbors :embedding, normalize: true` + `nearest_neighbors(:embedding, …, distance: 'cosine').limit(5)` |
| **FAQ sugerida (fluxo de aprovação)** | `Assistente::FaqSuggestion` (`captain_faq_suggestions`, com índice ivfflat/cosine) e `Assistente::FaqObservation` (`captain_faq_observations`)                                      | Geradas das conversas (`Llm::ConversationFaqService`), aprovadas por `FaqSuggestionApprovalService`                            |
| **Cenário**                           | `Assistente::Scenario` (`captain_scenarios`): `title`, `description`, `instruction`, `tools`                                                                                     | Sugestão de ferramentas por cenário (`ScenarioToolSuggestionService`)                                                          |
| **Ferramenta customizada**            | `Assistente::CustomTool` (`captain_custom_tools`): `endpoint_url`, `http_method`, `auth_type`, `auth_config`, `param_schema`, `headers`, `request_template`, `response_template` | Mais catálogo de manifests (`ToolsManifest::{GithubSource,InstallService,Manifest}`)                                           |
| **Servidor MCP**                      | `Assistente::McpServer` + `Assistente::McpTool` (`approved_definition`, `approved_digest`, `review_state`)                                                                          | Descoberta, aprovação por digest e verificação de mudanças (`Mcp::ToolChangeCheckJob`)                                         |
| **Ferramentas internas**              | `enterprise/lib/captain/tools` + `enterprise/app/services/captain/tools` (18 + 20 arquivos)                                                                                   | `SearchDocumentationService` é a busca semântica na base                                                                       |
| **Playground**                        | `Assistente::Playground::{Configuration,Runner,RunDetails}` + `Playground::ResponseJob`                                                                                          | Roda o assistente como o Copilot rodaria                                                                                       |
| **Copilot (threads)**                 | `CopilotThread`, `CopilotMessage`, `CopilotRun`, `CopilotToolCall`, `CopilotActionItem`, `CopilotReviewFinding`                                                               | `TurnService`: `MAX_MODEL_CALLS = 20`, cada passo gravado no `run` — turno retomável. `status` inclui `awaiting_approval`      |
| **Ações que gravam**                  | `Assistente::Copilot::Actions::*` (18 ações) + `Copilot::ActionJob` + `ApprovalExpiryJob`                                                                                        | Toda ação passa por aprovação explícita                                                                                        |
| **Camada de LLM**                     | `Assistente::Llm::*` (21 serviços), `Llm::Config`, `config/llm.yml`, `Llm::FeatureRouter`, gem `agents` no runner do assistente; OpenAI em tudo                                  | Embeddings: `Assistente::Llm::EmbeddingService` → `text-embedding-3-small` (1536 dims)                                            |
| **Limites e consumo**                 | `ConversationUsageBuilder`, `AssistantStatsBuilder`, drawer de consumo, paywall por recurso                                                                                   |                                                                                                                                |
| **Permissões e telas**                | `enterprise/app/policies/captain/*`; rotas `dashboard/captain/{assistants,documents,responses,tools}`, `dashboard/copilot`, `dashboard/settings/{captain,copilot}`            | 202 componentes em `components-next/captain`                                                                                   |

### 2.2 O que não tem sentido no Orvya

Fora do escopo porque depende de caixas de entrada, conversas com clientes ou integrações do
Chatwoot: auto‑resolve e agendamento por caixa, CSAT, handoff para humano, tradução de mensagens,
`captain_inboxes`, `captain_message_reports`, redação e curadoria de artigos da central de ajuda,
verificação de e‑mail, `review_conversations`/`screening`, visão geral v2 (resolução, CSAT,
tendência), Firecrawl, Linear, `SearchChatwootDocsService`, classificador de conversa e
`AudienceMatcher`. Equivalência em 3.2.

---

## 3. (a) Tabela de equivalência Assistente → Orvya

### 3.1 Stack e infraestrutura

| Chatwoot                                            | Orvya                                                                                                     |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Ruby on Rails, `enterprise/app/...`                 | PHP 8.3 / Laravel, `backend/app/Modules/Captain/...`                                                      |
| Vue 3 + `components-next`                           | React 19 + Vite, `frontend/apps/web/src/modules/captain/...`, componentes de `@orvya/ui`                  |
| ActiveRecord + `db/schema.rb`                       | Migrations SQL por `DB::connection('owner')->unprepared(...)`, modelos gerados de `schema.prisma`         |
| Multi‑tenant por `account_id` (escopo na aplicação) | Multi‑tenant por `tenantId` com **RLS no Postgres** (`app.tenant_id`), papéis `orvya_app` / `orvya_admin` |
| Sidekiq (`queue_as :low`)                           | **Laravel Horizon** (container `horizon`), fila Redis                                                     |
| ActionCable                                         | **SSE** no corpo do POST (como `OfficeChat` já faz) + serviço `realtime` para avisos                      |
| Active Storage                                      | `App\Core\Services\StorageService` (S3/MinIO)                                                             |
| OpenAI (Messages/Responses, gem `agents`)           | **Anthropic Messages API** pelo SDK PHP, com o tool loop próprio (como `OfficeLlmClient` já faz)          |
| `text-embedding-3-small` (1536 dims)                | **TEI local em container** (ver 3.3)                                                                      |
| `pgvector` + `has_neighbors`                        | `pgvector` na imagem do Postgres + consultas com Arel/SQL de distância cosseno                            |
| `Llm::Config` / `config/llm.yml` / `FeatureRouter`  | `CaptainSettings` (chave única) + `OfficePolicy` (modelo e effort)                                        |
| Caixa de entrada / conversa                         | **Contexto do Orvya**: processo, publicação, atividade, contato, documento, lançamento                    |
| Contato (cliente final)                             | Usuário do escritório (o Copilot aqui é interno, não atende o público)                                    |

### 3.2 Recursos

| Captain (Chatwoot)                                                                                                                        | No Orvya                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Assistentes                                                                                                                               | **Sim**, por escritório. Instruções, diretrizes de resposta, guardrails, modelo                  |
| Documentos (URL, PDF, crawling, sync)                                                                                                     | **Sim**. Upload para S3 (como o resto do Orvya), URL e crawling simples próprio. Sem Firecrawl   |
| Chunking + embeddings + busca semântica                                                                                                   | **Sim**, com tabela de chunks própria e pgvector                                                 |
| FAQs aprovadas / pendentes                                                                                                                | **Sim**. Geradas de documentos e das conversas do Copilot                                        |
| Cenários                                                                                                                                  | **Sim**                                                                                          |
| Ferramentas internas                                                                                                                      | **Sim**: as 15 de `OfficeCopilot`, mais Cálculos e Andamentos, mais `buscar_na_base` (semântica) |
| Ferramentas customizadas (HTTP)                                                                                                           | **Sim**                                                                                          |
| Servidores MCP                                                                                                                            | **Sim**, sem o fluxo de digest/review do Chatwoot na primeira entrega (ver 6)                    |
| Playground                                                                                                                                | **Sim**                                                                                          |
| Threads e mensagens do Copilot                                                                                                            | **Sim** — `CaptainChat`/`CaptainChatMessage` já são isso; ganham `assistantId` e `runs`          |
| Ações que gravam, com aprovação                                                                                                           | **Sim** — já é o padrão das propostas (`propor_atividade`, `propor_documento`); estendido        |
| Limites e consumo                                                                                                                         | **Sim** — `CaptainUsage` já existe; ganha contadores de documentos, assistentes e respostas/mês  |
| Catálogo de manifests, Linear, Firecrawl, docs do Chatwoot                                                                                | **Não**                                                                                          |
| Caixas, auto‑resolve, CSAT, handoff, tradução, artigos, verificação de e‑mail, review/screening, visão geral v2, classificador, audiência | **Não** (sem equivalente: não há atendimento ao público no Orvya)                                |

### 3.3 Embeddings locais — decisão

**Escolha: Hugging Face Text Embeddings Inference (TEI), imagem de CPU
`ghcr.io/huggingface/text-embeddings-inference:cpu-1.9`, modelo `intfloat/multilingual-e5-small`
(384 dimensões).**

Por quê:

- A Anthropic não oferece embeddings e o pedido proíbe uma segunda chave de provedor. Um modelo
  local é a única saída.
- TEI é o servidor de inferência oficial da Hugging Face para embeddings, mantido, com imagem de
  CPU publicada e API HTTP simples (`POST /embed`). Não entra dependência no `composer.json`: o
  backend fala HTTP com o container, como já fala com o `engine` e o `court-browser`.
- A VPS tem **2 vCPU e ~3,3 GiB de RAM livres** (7,8 GiB no total, 4,5 GiB já em uso por Chatwoot,
  Postgres, Redis, engine, court-browser e MinIO). `multilingual-e5-small` tem ~470 MB e roda
  confortavelmente nesse espaço; `e5-base` (768 dims, ~1,1 GB) ficaria no limite e lento.
  Se a VPS crescer, trocar para `e5-base` ou `BAAI/bge-m3` é mudar uma variável e reprocessar os
  embeddings (a dimensão da coluna muda: migration nova).
- `multilingual-e5-small` é treinado em 100 idiomas e vai bem em português — o que importa para
  petições, publicações e documentos do escritório. Modelos só de inglês (incluindo os `bge-*-en`)
  ficariam piores no corpus real.
- O prefixo do e5 é obrigatório: `passage: ` ao indexar, `query: ` ao buscar. Fica em um único
  ponto do serviço de embeddings.

Variáveis novas (nomes finais, como ficaram no `.env.example`): `EMBEDDINGS_URL`
(padrão `http://embeddings:3500`), `EMBEDDINGS_MODEL` (padrão
`intfloat/multilingual-e5-small`), `EMBEDDINGS_MEM_LIMIT` (padrão `1500m`) e `EMBEDDINGS_TIMEOUT`.
A dimensão **não** é configurável por `.env`: ela é a da coluna `vector`, então fica fixa em
`config/orvya.php` e só muda junto com uma migration.

---

## 4. (b) O que sai do Assistente

1. **Camada de motores inteira**: seleção de provedor (`CAPTAIN` / `CHATGPT` / `CLAUDE`), conexão
   por assinatura do Claude (`claude setup-token`), conexão por assinatura do ChatGPT (OAuth PKCE e
   `codex login`), renovação de token, `auth.json`, e as opções por escritório.
2. **Arquivos**: `ClaudeCodeRunner.php`, `CliLogin.php`, `Office/ChatGptOAuth.php`,
   `modules/captain/CliLoginModal.tsx`, `ConnectAiButton.tsx`, `ProviderLogo.tsx`.
3. **Serviço `services/ai-login`** por inteiro, com a imagem, o serviço no compose, o tmpfs
   `/sessions` e o segredo.
4. **Colunas** de `CaptainAccount`: `provider`, `claudeKeyEnc`, `claudeKeyLast4`,
   `claudeKeyCheckedAt`, `chatgptAccessEnc`, `chatgptRefreshEnc`, `chatgptExpiresAt`,
   `chatgptAccountId`, `chatgptEmail`, `chatgptPlan`, `chatgptUserId`, `chatgptConnectedAt`,
   `effort` (passa a ser global). A coluna `provider` de `CaptainUsage` e os seus `CHECK`.
   **Os tokens cifrados são apagados na migration.**
5. **Rotas**: `superadmin/captain/settings/chatgpt` (PUT, DELETE),
   `superadmin/captain/settings/cli-login/*` (4), `captain/account/claude-key` (PUT, DELETE),
   `captain/account/chatgpt/*` (4), `captain/account/cli-login/*` (4). **15 rotas.**
6. **`.env`**: as 10 variáveis `CAPTAIN_*` de ChatGPT/CLI/ai-login listadas em 1.5.
   `ANTHROPIC_API_KEY` fica como alternativa à chave salva no painel.
7. **Política**: a chave `providers` de `captain.office`; o `officeProvider` de `captain`.
8. **Textos e prompts**: toda ocorrência de "Assistente" (72 arquivos), inclusive nos prompts de
   sistema, nas mensagens de erro, nos rótulos da navegação e nos testes.
9. **Dependências do `package.json`**: nenhuma fica sem uso com essa remoção (o `ai-login` é um
   serviço Node sem `package.json` próprio — usa só a biblioteca padrão e as CLIs instaladas na
   imagem). Reconferido na Etapa 5: nenhuma dependência saiu. Na Etapa 9 **entrou** uma:
   `@chatwoot/captain-avatar` 0.2.0 em `frontend/apps/web` (MIT, do próprio Chatwoot, sem
   dependências de execução; o Vue é um par opcional, e o Orvya usa a API de TypeScript simples).

Critério de aceite: `grep -ri captain /root/orvya --exclude-dir={node_modules,.git,vendor}` sem
resultado, e nenhuma ocorrência de `chatgpt`, `codex`, `ai-login` ou `setup-token` fora do
`CHANGELOG.md`.

---

## 5. (c) Modelo de dados novo

Convenções do Orvya: tabelas em `PascalCase`, ids `TEXT` (cuid), `TIMESTAMPTZ(3)`,
`createdAt`/`updatedAt`, **RLS por `tenantId`** com `FORCE ROW LEVEL SECURITY` e política
`tenant_isolation`, mais `platform_admin_access` para o `orvya_admin`; `GRANT` explícito para
`orvya_app`. Tudo também em `infra/postgres/rls.sql`.

### 5.1 Tabelas novas

| Tabela                  | Colunas principais                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`CaptainAssistant`**  | `tenantId`, `name`, `description`, `instructions` TEXT, `responseGuidelines` JSONB, `guardrails` JSONB, `enabled` BOOL, `isDefault` BOOL, `createdById`. Único: (`tenantId`, `name`) e único parcial (`tenantId`) `WHERE isDefault`. **Sem `model`/`effort`**: o modelo é um só, da política da plataforma (Etapa 2)                                                                                                                                            |
| **`CaptainDocument`**   | `tenantId`, `assistantId`, `title`, `kind` (`UPLOAD`\|`URL`\|`TEXT`), `sourceUrl`, `storageKey`, `mimeType`, `sizeBytes`, `content` TEXT, `contentHash`, `status` (`PENDING`\|`PROCESSING`\|`READY`\|`FAILED`), `error`, `responseCount`, `syncEnabled` BOOL, `lastSyncedAt`, `lastSyncAttemptedAt`, `createdById`. Índices: (`tenantId`,`assistantId`,`status`), (`assistantId`,`syncEnabled`,`lastSyncedAt`), único parcial (`assistantId`, md5(`sourceUrl`)) |
| ~~`CaptainChunk`~~      | **Não existe.** Ver a sexta correção de premissa na seção 0: o Chatwoot indexa a FAQ, não trechos do documento                                                                                                                                                                                                                                                                                                                                                  |
| **`CaptainResponse`**   | `tenantId`, `assistantId`, `question`, `answer`, `status` (`PENDING`\|`APPROVED`\|`REJECTED`), `source` (`MANUAL`\|`DOCUMENT`), `documentId`, `edited` BOOL, `approvedById`, `approvedAt`, **`embedding vector(384)`**. Índices: (`tenantId`,`assistantId`,`status`), (`documentId`), HNSW `vector_cosine_ops` no `embedding`                                                                                                                                   |
| **`CaptainScenario`**   | `tenantId`, `assistantId`, `title`, `description`, `instruction`, `enabled` BOOL. Índice (`tenantId`,`assistantId`,`enabled`)                                                                                                                                                                                                                                                                                                                                   |
| **`CaptainCustomTool`** | `tenantId`, `assistantId`, `slug` (CHECK `^[a-z][a-z0-9_]{2,59}$`), `title`, `description`, `endpointUrl`, `httpMethod` (CHECK `GET`\|`POST`\|`PUT`\|`PATCH`\|`DELETE`), `headers` JSONB, `authType` (CHECK `none`\|`bearer`\|`basic`\|`header`), `authHeader`, `authSecretEnc`, `params` JSONB, `requestTemplate`, `responseTemplate`, `enabled` BOOL, `createdById`. Único (`assistantId`,`slug`)                                                             |
| **`CaptainMcpServer`**  | `tenantId`, `assistantId`, `name`, `url`, `authType` (CHECK `none`\|`token`), `authHeader`, `tokenEnc`, `status` (CHECK `ACTIVE`\|`NEEDS_CREDENTIALS`\|`FAILED`), `lastError`, `lastCheckedAt`, `enabled` BOOL, `createdById`. Único (`assistantId`,`name`) e (`assistantId`, md5(`url`))                                                                                                                                                                       |
| **`CaptainMcpTool`**    | `tenantId`, `mcpServerId`, `name`, `description`, `inputSchema` JSONB, `readOnly` BOOL (do `annotations.readOnlyHint` do servidor), `approved` BOOL, `enabled` BOOL. Único (`mcpServerId`,`name`)                                                                                                                                                                                                                                                               |
| **`CaptainRun`**        | `tenantId`, `userId`, `assistantId`, `chatId`, `kind` (CHECK `CHAT`\|`COPILOT`\|`PLAYGROUND`), `status` (CHECK `RUNNING`\|`AWAITING_APPROVAL`\|`DONE`\|`FAILED`\|`STOPPED`), `context` JSONB, `transcript` JSONB, `inputTokens`, `outputTokens`, `modelCalls`, `error`, `finishedAt`. Índices: (`tenantId`,`userId`,`createdAt`), parcial em `status` para `AWAITING_APPROVAL`. **Sem `costCents`**: o custo já é contado em `CaptainUsage`                     |
| **`CaptainToolCall`**   | `tenantId`, `runId`, `callId` (o `tool_use_id` do modelo), `name`, `kind` (CHECK `BUILTIN`\|`CUSTOM`\|`MCP`), `status` (CHECK `PENDING_APPROVAL`\|`APPROVED`\|`REJECTED`\|`DONE`\|`FAILED`), `arguments` JSONB, `result` JSONB, `error`, `approvedById`, `approvedAt`. Único (`runId`,`callId`)                                                                                                                                                                 |

### 5.2 Tabelas que mudam

- **`CaptainAccount`**: perde as 13 colunas de credencial/provedor (4.4). Fica sendo "as
  preferências do Assistente no escritório": `features` (com `knowledge`), `members`,
  `monthlyActionLimit`. **Não ganhou `defaultAssistantId`**: o assistente padrão é o único
  `CaptainAssistant` com `isDefault`, garantido por índice único parcial — uma fonte de verdade em
  vez de duas que podem discordar.
- **`CaptainUsage`**: perde `provider`; `feature` ganha `KNOWLEDGE` no `CHECK`. **Não ganhou
  `PLAYGROUND`**: o Playground é o Copilot numa tela de teste e conta como `COPILOT`, para o
  escritório ver um número só de "perguntas".
- **`CaptainChat`** e **`CaptainChatMessage`**: sem mudança. O chat com streaming continua com as
  ferramentas do Orvya; a execução que pode parar para confirmação vive em `CaptainRun`, que tem
  `chatId` para quando o streaming também passar por ela (ver seção 8).
- **`Plan`**: sem coluna nova e sem chave nova em `features` — ver 5.4.

### 5.3 Rotas novas e alteradas (contrato para os apps iOS/Android)

**Mantidas sem mudança** (o que os apps usam hoje): `GET captain/status`,
`POST captain/tasks/rewrite`, `POST captain/tasks/publications/{id}`,
`POST captain/tasks/matters/{id}`, `POST captain/copilot`, `GET captain/chat/config`,
`GET captain/chat/mentions`, `POST captain/chat/messages` (SSE), `GET captain/chats`,
`GET|PATCH|DELETE captain/chats/{id}`, `GET captain/usage`.

**Alteradas**: `GET|PUT captain/account` — a resposta e o corpo perdem `provider`, `providers`,
`claudeKey*`, `chatgpt*` e `effort`, e ganham `assistantId`. Um cliente antigo que mande esses
campos recebe `422`.

**Removidas**: as 15 da seção 4.5.

**Status das respostas**: POST que cria devolve `201` e POST de ação devolve `200`
(`settings/test`, `assistants/{id}/default`, `documents/{id}/reindex`, `responses/{id}/approve`,
`responses/{id}/reject`, `custom/{id}/test`, `mcp/{id}/refresh`, `playground`, `runs/{id}/resume`,
`runs/{id}/cancel`); DELETE devolve `204`. No create e no refresh de servidor MCP, a lista de
ferramentas vem em `items` e `tools` é a contagem.

**Novas**, como ficaram (prefixo `api/v1/captain/`; todas de administrador do escritório). A base de
conhecimento fica sob `knowledge/` e as ferramentas sob `tools/`, para o grupo de rotas carregar o
controlador certo sem ambiguidade com `chats/{id}`:

| Grupo                  | Rotas                                                                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Assistentes            | `knowledge/assistants` (GET, POST), `knowledge/assistants/{id}` (PATCH, DELETE), `knowledge/assistants/{id}/default` (POST)                                                                 |
| Cenários               | `knowledge/assistants/{assistantId}/scenarios` (GET, POST), `knowledge/scenarios/{id}` (PATCH, DELETE)                                                                                      |
| Documentos             | `knowledge/assistants/{assistantId}/documents` (GET, POST), `knowledge/documents/{id}` (PATCH, DELETE), `knowledge/documents/{id}/reindex` (POST)                                           |
| Perguntas              | `knowledge/assistants/{assistantId}/responses` (GET, POST), `knowledge/responses/{id}` (PATCH, DELETE), `knowledge/responses/{id}/approve` (POST), `knowledge/responses/{id}/reject` (POST) |
| Ferramentas próprias   | `tools/assistants/{assistantId}/custom` (GET, POST), `tools/custom/{id}` (PATCH, DELETE), `tools/custom/{id}/test` (POST)                                                                   |
| Servidores MCP         | `tools/assistants/{assistantId}/mcp` (GET, POST), `tools/mcp/{id}` (PATCH, DELETE), `tools/mcp/{id}/refresh` (POST), `tools/mcp/{id}/tools` (GET), `tools/mcp/tools/{id}` (PATCH — aprovar) |
| Playground e execuções | `playground` (POST), `runs/{id}` (GET), `runs/{id}/resume` (POST), `runs/{id}/cancel` (POST)                                                                                                |

Diferenças em relação ao que esta seção previa na Etapa 1: `PATCH` em vez de `PUT` nas edições
(é o padrão das outras rotas do Orvya, que aceitam alteração parcial); `reindex` em vez de
`resync`; o Playground é `POST captain/playground` **sem SSE** — a execução pode parar esperando
confirmação, e uma resposta única com `status` e `pending` é mais simples de tratar na tela do que
um fluxo de eventos interrompido; e a confirmação é `runs/{id}/resume`, que recebe a decisão de
**cada** ação pendente, em vez de um `approvals` genérico.

No Super Admin: `superadmin/captain/settings` (GET, PUT) e `superadmin/captain/settings/test`
(POST, novo — o botão "Testar").

### 5.4 Limites do plano

Ficou na **política do Assistente** (`OfficePolicy`, em Super Admin › Assistente), não em
`Plan.features`: por plano, `enabled`, `includedActions`, `documents` e `assistants`; e os padrões
`defaultIncludedActions` (100), `defaultDocuments` (50) e `defaultAssistants` (3) para o plano que
não tem número próprio. `extraActionCents` continua lá, que é preço.

Por que não em `Plan.features`: quem define o que o Assistente custa e quanto ele entrega é quem cuida
da plataforma, numa tela só, e esses números mudam sem mexer no cadastro dos planos. `Plan.features`
continua dizendo **se** o escritório tem a funcionalidade (`calculations`, por exemplo), e a política
do Assistente diz **quanto**.

---

## 6. (d) Ordem de execução

| #   | Etapa                       | Entrega                                                                                                                                                                                                                                                                                                                                                                            |
| --- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Inventário**              | Este documento. **Feito**                                                                                                                                                                                                                                                                                                                                                          |
| 2   | **Motor único**             | `OfficeLlmClient` só com a chave de API da Anthropic; `CaptainSettings` reduzido; `OfficePolicy` sem `providers`; `OfficeAccountService` sem credencial por escritório; migration que derruba as colunas e apaga os tokens; remoção de `AnthropicClient`, `ClaudeCodeRunner`, `CliLogin`, `ChatGptOAuth`, das 15 rotas e do `services/ai-login`; `.env` limpo. **Feito** (ver 6.1) |
| 3   | **pgvector e embeddings**   | Imagem própria do Postgres com pgvector, `CREATE EXTENSION vector`, container `embeddings` (TEI) no compose, `Embeddings`/`EmbeddingClient` em PHP. **Feito** (ver 6.2)                                                                                                                                                                                                            |
| 4   | **Base de conhecimento** ✅ | `CaptainAssistant`, `CaptainDocument`, `CaptainResponse`, `CaptainScenario` (sem `CaptainChunk`: ver a seção 0) + serviços (entrada de URL/PDF/texto, geração de FAQ, aprovação, busca), jobs no Horizon e a ferramenta `buscar_na_base` no Copilot — ver 6.4                                                                                                                      |
| 5   | **Ferramentas e execução**  | `CaptainCustomTool`, `CaptainMcpServer`, `CaptainMcpTool`, `CaptainRun`, `CaptainToolCall`; tool loop com execução retomável e aprovação explícita; ferramentas novas de Cálculos e Andamentos; Playground                                                                                                                                                                         |
| 6   | **Painel admin**            | Assistente › Configurações (chave mascarada, Salvar, Testar, modelo), limites padrão, liga/desliga, consumo por escritório; recursos do plano Assistente em Planos                                                                                                                                                                                                                       |
| 7   | **App do escritório**       | Telas de Assistentes, Documentos, FAQs, Cenários, Ferramentas e Playground; painel do Copilot com lista de threads; texto sem jargão técnico                                                                                                                                                                                                                                       |
| 8   | **Limpeza**                 | "Assistente" → "Assistente" em interface, prompts, comentários e testes; `grep -ri captain` vazio                                                                                                                                                                                                                                                                                        |
| 9   | **Verificação**             | `typecheck`, `lint`, `prettier`, `build` e Pint; migrations no banco atual; rebuild do Postgres e subida do `embeddings`; conferência em `http://127.0.0.1:8088` (ver a correção de premissa na seção 0)                                                                                                                                                                           |
| 10  | **Documentação**            | `docs/plano.md` e este documento atualizados; resumo final                                                                                                                                                                                                                                                                                                                         |

Cada etapa termina com a instalação de pé. As etapas 4, 5 e 7 são as grandes: juntas são a maior
parte do trabalho, porque é o que o Orvya não tem hoje.

### 6.1 Etapa 2 — o que ficou pronto e como foi conferido

A credencial do Assistente passou a ser **uma só**, da plataforma, guardada cifrada em
`GlobalSetting['captain'].apiKeyEnc` (alternativa: `ANTHROPIC_API_KEY` no `.env`). O escritório não
escolhe mais provedor, modelo nem inteligência: isso é política do Super Admin.

Saíram do código: `AnthropicClient`, `ClaudeCodeRunner`, `CliLogin`, `ChatGptOAuth`, o serviço
`services/ai-login` com o seu Dockerfile, as 15 rotas de credencial e o bloco `CAPTAIN_*` do
`.env`/`.env.example`/`docker-compose.yml`. No lugar das credenciais por escritório ficaram três
rotas de Super Admin: `GET`/`PUT /superadmin/captain/settings` e `POST /superadmin/captain/settings/test`.

Entrou `CaptainSettings::recordFailure()`/`clearFailure()`: quando a Anthropic recusa a chave, o
motivo fica em Super Admin › Assistente › Configurações (que é onde alguém troca a chave) e o
escritório recebe só "O Assistente está indisponível no momento. Tente mais tarde." — sem citar chave,
provedor nem tecnologia.

Migration aplicada no banco em uso: `2026_12_08_222017_captain_single_api_key`. Derrubou de
`CaptainAccount` as colunas `provider`, `model`, `effort`, `claudeKey*`, `chatgpt*`, `lastError` e
`lastErrorAt` com os seus constraints, e `provider` de `CaptainUsage` e `CaptainChatMessage`; limpou
`chatgpt`, `officeProvider` e `providers` das configurações globais. `CaptainAccount` ficou com
`id`, `tenantId`, `features`, `members`, `monthlyActionLimit`, `createdAt`, `updatedAt`.

Conferência feita (2026-12-08):

| Comando                                                              | Resultado                                             |
| -------------------------------------------------------------------- | ----------------------------------------------------- |
| `tsc --noEmit` (app web)                                             | limpo                                                 |
| `node packages/tokens/lint-hex.mjs`                                  | 672 arquivos, nenhuma cor fora dos tokens             |
| `vite build`                                                         | gerou o bundle, 32,8 s                                |
| `pint --test` (backend inteiro)                                      | 808 arquivos, PASS                                    |
| `php -l` nos arquivos reescritos                                     | sem erro de sintaxe                                   |
| `orvya:migrate` + `orvya:rls`                                        | migration aplicada, RLS reaplicado                    |
| `route:list \| grep captain`                                         | 22 rotas, as 3 novas presentes, nenhuma de credencial |
| `GET /api/v1/superadmin/captain/settings` e `/api/v1/captain/status` | `401 UNAUTHENTICATED` (sem 500)                       |
| `docker compose ps`                                                  | 12 serviços de pé e saudáveis, sem `ai-login`         |

Nota sobre o lint do backend: `pint.json` já exclui `app/Models`, que são gerados por
`scripts/tools/generate-models.mjs` e não se editam à mão. Apontar esses arquivos direto na linha
de comando ignora a exclusão e acusa `fully_qualified_strict_types` em 100 dos 118 modelos, o que é
anterior a esta migração e não é falha de lint do projeto.

O container `orvya-php-ai-login-1` e a imagem `orvya-php/ai-login:2.0.0` foram removidos da
instalação. `prettier --check` **não** passa, e não passava antes: o `.prettierrc`
(`printWidth: 110`) nunca foi aplicado ao repositório, então praticamente todo arquivo do frontend
é apontado. Formatar só os arquivos do Assistente deixaria o estilo deles diferente do resto, por isso
nada foi reformatado — ver Pendências.

Os testes automatizados do Assistente (`tests/Feature/CaptainOfficeTest.php` reescrito de 875 para 442
linhas, `CaptainChatTest.php` ajustado) acompanham o novo desenho, mas **não foram executados**: o
pedido limita a verificação a typecheck, lint, prettier e build.

### 6.2 Etapa 3 — pgvector e o modelo de embeddings no servidor

**Postgres com pgvector sem trocar de base.** A imagem oficial do pgvector é Debian e a do Orvya é
Alpine. Trocar musl por glibc mudaria o collation do cluster (`datcollate = en_US.utf8`,
`datlocprovider = c`, `datcollversion` nulo) e exigiria `REINDEX` de todos os índices de texto — em
produção, com dados de verdade, isso é risco sem necessidade. Então pgvector 1.0.0 é **compilado
sobre a mesma imagem Alpine já em uso**, em `infra/docker/postgres.Dockerfile`
(`orvya-php/postgres:2.0.0`), com a base fixada por digest e o tarball do pgvector conferido por
`sha256`. `with_llvm=no` dispensa o clang da versão exata do LLVM com que a imagem compilou o
Postgres: o bitcode só serve para o JIT inlinear funções. Para as instalações existentes, inclusive
produção, **nada muda além da extensão passar a existir**: mesmo binário, mesmo collation, sem
reindex e sem recriar o volume.

A extensão é criada pela migration `2026_12_08_224842_captain_pgvector_extension` (schema `public`,
rodada pelo dono do banco), não pelo `01-roles.sh`, para que instalações já existentes a recebam.

**Modelo de embeddings.** Serviço `embeddings` no compose: TEI `cpu-1.9` fixado por digest, modelo
`intfloat/multilingual-e5-small`, porta 3500, `mem_limit` 1500m, volume `embeddingsdata` para o
modelo baixado, healthcheck por `curl /health` e `start_period` de 5 min (a primeira subida baixa o
ONNX). O TEI avisou que o backend não aceita lote acima de 8 e ajustou sozinho; o
`--max-client-batch-size=32` continua valendo para o cliente, que é quem fatia.

**No PHP** (`app/Modules/Captain/Knowledge/`): a interface `Embeddings` separa `embedPassages()` de
`embedQuery()`, porque o e5 exige os prefixos `passage: ` e `query: `; `EmbeddingClient` conversa
com o serviço (`truncate`, `normalize`, lotes, conferência da dimensão); `EmbeddingException`
distingue UPSTREAM de REQUEST; `FakeEmbeddings` dá vetores estáveis e normalizados aos testes.
Registrados em `CaptainModule`. Nenhuma dependência nova no `composer.json`: é HTTP, como o
`engine` e o `court-browser`.

Conferência feita (2026-12-08):

| Verificação                                | Resultado                                                                                                              |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `docker build` da imagem do Postgres       | pgvector 1.0.0 instalado, `vector.so` presente                                                                         |
| `pg_available_extensions` / `pg_extension` | `vector` 1.0.0 disponível e criada em `orvya`                                                                          |
| `'[1,2,3]'::vector <=> '[1,2,4]'::vector`  | 0,00854                                                                                                                |
| Serviço `embeddings`                       | `healthy`, 845 MiB de 1,5 GiB, modelo carregado                                                                        |
| `Embeddings` pelo container do app         | 384 dimensões; "qual o prazo da réplica?" ficou mais perto do trecho do prazo (0,9021) do que do da audiência (0,8138) |
| `pint --test` (backend inteiro)            | 808 arquivos, PASS                                                                                                     |

A tabela de vetores e o job de indexação saíram desta etapa para a 4, porque dependem de
`CaptainDocument`. Na Etapa 4 a leitura do Chatwoot mostrou que a tabela de trechos **não existe**
lá: o vetor fica na FAQ (`CaptainResponse`). Ver a sexta correção de premissa na seção 0.

`tests/Feature/CaptainEmbeddingsTest.php` cobre os prefixos, os lotes, a ordem, o texto vazio, a
dimensão trocada e as falhas do serviço — **não executado**, pelo mesmo motivo da Etapa 2.

### 6.3 Formatação do frontend com o prettier

O `.prettierrc` (`printWidth: 110`, aspas simples, `trailingComma: all`) existia desde o primeiro
commit do projeto mas **nunca tinha sido aplicado**: `prettier --check` apontava praticamente todo
arquivo do frontend. A decisão de formatar tudo foi tomada por quem cuida do repositório, e o
`prettier --write` rodou sobre o frontend inteiro: **736 arquivos** mudaram (536 `.tsx`, 155 `.ts`,
15 `.mjs`, 13 `.css`, mais `json`, `yaml`, `mts`, `md`, `js` e `html`).

Três coisas apareceram no caminho e precisaram de conserto:

1. **Faltava `.prettierignore`.** Sem ele, `prettier --write .` (que é o script `format` do
   projeto) reescrevia `pnpm-lock.yaml` e as pastas `dist/` — 247 arquivos de saída de build e o
   lockfile, que é do pnpm. Foi criado `frontend/.prettierignore` com `node_modules/`, `dist/`,
   `.ds-dist/` e `pnpm-lock.yaml`. Com ele, os 977 arquivos candidatos caíram para 730 de fonte.

2. **O prettier não é idempotente em cadeias de método.** Em 12 arquivos de teste (coisas como
   `vi.fn().mockResolvedValue(...)`) a primeira passada quebrou a cadeia e a segunda quis juntá‑la
   de novo. Uma segunda passada de `--write` converge, e `--check` passa.

3. **Dois lints do projeto quebraram porque o prettier reflui linhas** — os dois eram defeitos
   latentes de `packages/tokens/usage.mjs`, que analisa linha por linha:
   - A dispensa `lint-allow-hex` precisa estar **na mesma linha** da cor. Em `superadmin.css`, duas
     declarações `--sa-alpha-2: rgb(...)` passavam de 110 caracteres por causa do comentário, o
     prettier as quebrou em três linhas e a cor ficou numa linha sem a dispensa. O comentário
     dessas duas linhas foi encurtado para caber, mantendo a dispensa junto da cor.
   - A regra "não use `<table>` cru" tem lista de arquivos liberados
     (`components/Table.tsx`, `components/ui/table.tsx`), mas **não** incluía
     `packages/ui/src/shadcn/table.tsx`, que é a primitiva que o componente central embrulha — ou
     seja, o lugar onde o `<table>` cru deve existir. Ela só não era apontada porque o `<table`
     ficava sozinho no fim da linha e o `(?=[\s>])` do regex não casava. O prettier juntou a linha
     e a regra disparou. A liberação foi estendida à primitiva.

Verificação depois da formatação:

| Comando                                                | Resultado                                                                                                                                                                                      |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prettier --check .` (frontend)                        | All matched files use Prettier code style!                                                                                                                                                     |
| `tsc --noEmit` (app web, `@orvya/shared`, `@orvya/ui`) | limpo (o pacote `tokens` não tem TS: `typecheck` é `echo ok`)                                                                                                                                  |
| `node packages/tokens/lint-hex.mjs`                    | 672 arquivos verificados, sem problema                                                                                                                                                         |
| `vite build`                                           | gerou o bundle, 20,4 s                                                                                                                                                                         |
| Vite dev (`web-dev`)                                   | recompilou e recarregou; `SettingsTab.tsx` servido em `127.0.0.1:8088` com "Chave de API do Claude", "Salvar opções" e `settings/test`; `EngineTab.tsx` já não existe (cai no fallback do SPA) |
| `docker compose ps`                                    | 13 serviços de pé; só `court-browser` e `scheduler` não têm healthcheck, como antes                                                                                                            |

Nota: ao rodar o `lint-hex` é preciso montar também `apps/web/node_modules`. O script resolve os
tokens do tema do Tailwind a partir dessa pasta e, sem ela, acusa dezenas de
`token inexistente --text-*` que não existem de verdade.

Um resíduo meu foi removido: `frontend/apps/web/core`, um core dump de 567 MB deixado pelo `tsc`
quando ele estourou a memória do container de desenvolvimento (que tem `mem_limit: 900m`). Já
estava no `.gitignore`; os typechecks passaram a rodar num container avulso com 2,8 GB.

### 6.4 Etapa 4 — base de conhecimento

Feita na instalação de testes em 08/12/2026. O caminho é o do Captain do Chatwoot, com os nomes
dele: **Assistentes**, **Documentos**, **FAQs** (perguntas e respostas) e **Cenários**.

**Como funciona.** Criar o documento → ler o conteúdo → o modelo escreve as perguntas e respostas →
as FAQs antigas que ninguém editou saem → as novas entram esperando aprovação → cada FAQ aprovada
ganha um vetor e passa a ser encontrável. No Chatwoot são dois jobs (`CrawlJob` e
`ResponseBuilderJob`); aqui é um (`captain.document.index`), porque ler a página e gerar as FAQs
acontecem na mesma volta.

**Banco** (migration `2026_12_08_233842_captain_knowledge_base`, aplicada): as quatro tabelas da
seção 5.1, com RLS forçado e as políticas `tenant_isolation`/`platform_admin_access` em
`database/sql/rls.sql`. O `rls.sql` também transformou sozinho cada FK de uma coluna em FK composta
`(tenantId, …)` — `CaptainDocument_assistantId_tenant_fkey`, `CaptainResponse_assistantId_tenant_fkey`,
`CaptainResponse_documentId_tenant_fkey`, `CaptainScenario_assistantId_tenant_fkey` —, porque o
PostgreSQL verifica integridade referencial **ignorando** as políticas de RLS. Os models foram
gerados pelo `generate-models.mjs` (122 models) e os quatro entraram em `ENGINE_OMITS`.

**Decisões desta etapa**

| Assunto                                    | Decisão e por quê                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vetor na FAQ, não em trechos               | Como no Chatwoot. O texto embutido é `"pergunta: resposta"`, igual ao dele. Além de ser o comportamento de referência, é o que torna a base revisável: a equipe aprova texto legível                                                                                                                                                                                                                                                              |
| **PDF vai inteiro ao Claude**              | O Orvya não tem extrator de PDF e nenhum é necessário: o chat do Assistente já manda PDF como bloco `document` (`OfficeChatAttachments`), e a Messages API lê o arquivo. Isso evita uma dependência nova e lê também o **PDF digitalizado**, que extrator de texto não lê. Documento do Word é recusado com o recado de salvar como PDF ou colar o texto                                                                                             |
| Página da web                              | Texto extraído com o `DOMDocument` que já vem no PHP (sem dependência), descartando `script`, `style`, `nav`, `header`, `footer`, `aside`, `form`, `svg` e `iframe` — o equivalente ao `SimplePageCrawlService`. O endereço é conferido antes: só `http(s)`, com domínio, e **o nome é resolvido e o IP precisa ser público**, senão o campo viraria uma forma de ler o que só a rede interna alcança (metadata da nuvem, Redis, o próprio Orvya) |
| Conteúdo longo                             | `FaqGenerator` corta o texto em partes de 24 000 caracteres (em parágrafo, não no meio da frase) e chama o modelo uma vez por parte; o PDF continua enquanto o modelo disser `temMais`. Teto de 20 voltas e 300 FAQs por documento. É o `PaginatedFaqGeneratorService` do Chatwoot adaptado: parte a **entrada**, não vetores                                                                                                                     |
| Uma tentativa por leitura                  | `attempts => 1` no enfileiramento. Cada volta chama o modelo e consome a franquia do escritório: repetir sozinho cobraria de novo pelo mesmo documento. Quem quer tentar outra vez usa "Ler de novo"                                                                                                                                                                                                                                              |
| `edited` protege a FAQ                     | FAQ corrigida à mão não é apagada pela releitura, e pergunta repetida não entra duas vezes. É o `ResponseBuilderJob`, que destrói só as não editadas                                                                                                                                                                                                                                                                                              |
| `contentHash`                              | Releitura que trouxe o mesmo texto não regera as FAQs (nem gasta a franquia). `Ler de novo` passa `force` e regera de propósito                                                                                                                                                                                                                                                                                                                   |
| `MAX_DISTANCE = 0.45`                      | Sem corte a busca sempre devolveria as cinco FAQs menos distantes, por distantes que fossem, e o Assistente responderia com o assunto errado                                                                                                                                                                                                                                                                                                         |
| Falha de embeddings não derruba a gravação | A FAQ fica sem vetor e o job `captain.response.reembed` a pega depois. Uma FAQ sem vetor não aparece na busca, mas não se perde                                                                                                                                                                                                                                                                                                                   |
| Limites no plano                           | `documents` e `assistants` entraram na política que já existia (`GlobalSetting['captain.office'].plans[planId]`), ao lado de `includedActions`, com os padrões `defaultDocuments`/`defaultAssistants`. A tela do Super Admin já lista os planos; criar campos em `Plan.features` para a mesma coisa duplicaria a fonte da verdade                                                                                                                 |
| `KNOWLEDGE` no uso                         | Gerar FAQs é ação paga do Assistente, então entra no registro de uso por funcionalidade (migration `2026_12_08_234442`, que ampliou o `CaptainUsage_feature_check`) e na lista de funcionalidades que o escritório liga e desliga                                                                                                                                                                                                                    |
| Arquivos no S3                             | `StorageService` com `Crypto::encryptBuffer`, prefixo `captain-knowledge`, como os anexos do chat                                                                                                                                                                                                                                                                                                                                                 |

**O que o Copilot ganhou.** A ferramenta `buscar_na_base` (só leitura) aparece quando o escritório
tem FAQ aprovada com vetor, e as instruções, as diretrizes, os limites e os cenários ligados do
assistente entram no fim do prompt (`AssistantService::promptText`). Nenhuma ferramenta nova cria ou
altera dado.

**Conferência**

| O que                         | Resultado                                                                                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `orvya:migrate` + `orvya:rls` | As duas migrations aplicadas; RLS forçado nas quatro tabelas                                                                                  |
| Coluna e índice do vetor      | `embedding vector(384)`; `CaptainResponse_embedding_idx` HNSW `vector_cosine_ops`                                                             |
| FKs compostas por escritório  | Quatro criadas pelo `rls.sql`, como esperado                                                                                                  |
| `CaptainUsage_feature_check`  | Aceita `KNOWLEDGE`                                                                                                                            |
| Rotas                         | 20 rotas novas em `/api/v1/captain/knowledge` (42 do Assistente no total); respondem 401 sem sessão                                              |
| Container                     | `AssistantService`, `DocumentService`, `ResponseService`, `KnowledgeSearch`, `FaqGenerator`, `KnowledgeController` e `OfficeCopilot` resolvem |
| Jobs                          | `captain.document.index`, `captain.response.reembed` e o cron `captain.document.sync` (`23 4 * * *`) registrados                              |
| `pint --test`                 | 820 arquivos, PASS                                                                                                                            |
| `phpstan`/larastan            | No errors                                                                                                                                     |
| `tsc --noEmit` (web)          | PASS — acusou o `CaptainTab.test.tsx` sem o `knowledge` em `features`, corrigido                                                              |
| `lint-hex`                    | 672 arquivos, limpo                                                                                                                           |
| `prettier --check`            | Todo o frontend no padrão                                                                                                                     |
| `pnpm build`                  | ✓ built in 19,73 s                                                                                                                            |
| Containers                    | Os 13 de pé; `embeddings` e `postgres` `healthy`                                                                                              |

**Um detalhe do `FakeEmbeddings`.** Ele derivava o vetor do `crc32` do texto inteiro, então duas
perguntas parecidas davam vetores sem relação alguma — com ele, um teste de busca não provaria nada,
apesar do que o próprio comentário dizia. Agora o vetor é um saco de palavras (cada palavra cai
sempre na mesma posição), então textos que falam das mesmas coisas ficam próximos. Sinônimo não
aproxima nada, o que é a diferença honesta entre o falso e o modelo.

**Testes escritos e não executados.** `tests/Feature/CaptainKnowledgeTest.php` cobre o assistente
padrão, permissões (só administrador), nome único, troca de padrão, tetos do plano, texto colado
virando FAQ, o uso registrado como `KNOWLEDGE`, a busca achando a FAQ certa e ignorando a sem
relação, aprovação e reprovação entrando e saindo da busca, edição regravando o vetor, a releitura
que preserva a FAQ editada, a releitura que não regera com o mesmo conteúdo, documento sem conteúdo
aproveitável, tipos de arquivo aceitos, endereço interno recusado, exclusão em cascata, cenários no
prompt, o Copilot consultando a base, o isolamento entre escritórios, o `reembed`, o cron de
releitura, o corte em partes, o PDF em voltas, o HTML sem moldura e a resposta do modelo fora do
formato. Não foram executados: ver as pendências na seção 8.

---

---

### 6.5 Etapa 5 — ferramentas, execução retomável e Playground

Entregue em 09/12/2026.

**Tabelas** (migration `2026_12_09_002309_captain_tools_and_runs`): `CaptainCustomTool`,
`CaptainMcpServer`, `CaptainMcpTool`, `CaptainRun`, `CaptainToolCall`. Todas com RLS forçado e
chave estrangeira composta `(tenantId, …)`, pelo `rls.sql`.

| Decisão                                                                                                                                                                                          | Por quê                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Sem Liquid** nas ferramentas próprias: `{{ parametro }}` com escape por contexto (URL, JSON, texto), em `Tools/Template.php`                                                                   | O Chatwoot usa Liquid, que no Orvya seria uma dependência nova só para substituir parâmetros. O que o escritório precisa escrever é o nome do parâmetro, não um programa.                                                                                                                                                                                                                                                                                              |
| **Confirmação na interface**, com a execução gravada: `CaptainRun` (`RUNNING` → `AWAITING_APPROVAL` → `DONE`) e `CaptainToolCall` (`PENDING_APPROVAL` → `APPROVED`/`REJECTED` → `DONE`/`FAILED`) | É o mesmo mecanismo do Chatwoot, que também para a execução e pede confirmação (`components-next/copilot/CopilotApprovalMessage.vue`, com `CopilotRunsAPI.approve`/`reject` e os estados de `copilot/constants.js`). A regra do Orvya é que nada que altera dados roda sem a pessoa confirmar na tela, então a execução precisa poder parar no meio e continuar depois. Onde o Orvya difere: a confirmação vale para uma volta só, e uma confirmação esquecida expira. |
| O executor lança `ToolApprovalRequired`; `OfficeLlmClient` devolve `paused` com o `transcript`, os `results` do que já rodou e os `pending`                                                      | Mantém uma só entrada (`OfficeLlm::run`) para o chat, o Copilot e o Playground. Para continuar, chama-se de novo com o `transcript` mais uma mensagem `user` com o resultado de **todos** os pedidos daquela volta (exigência da Messages API).                                                                                                                                                                                                                        |
| Só `GET` é ferramenta de consulta; MCP, só o que o servidor marcou `readOnlyHint`                                                                                                                | Uma ferramenta sem marcação é tratada como se alterasse dados: o padrão seguro.                                                                                                                                                                                                                                                                                                                                                                                        |
| O endereço renderizado é conferido de novo (https + IP público) **antes de o segredo sair**                                                                                                      | O endereço pode ter `{{ parametro }}` preenchido pelo modelo: sem essa segunda conferência, um parâmetro poderia levar o segredo do escritório para outro destino.                                                                                                                                                                                                                                                                                                     |
| Mudança de descrição, de schema ou de `readOnly` numa ferramenta MCP **retira a aprovação**                                                                                                      | O servidor é de terceiros: aprovar «buscar cliente» não é aprovar o que ela virar depois.                                                                                                                                                                                                                                                                                                                                                                              |
| OAuth de servidor MCP fica fora desta entrega (só `none` e token)                                                                                                                                | O Chatwoot tem o fluxo completo; nenhum servidor em uso no Orvya pede OAuth hoje. Registrado como pendência.                                                                                                                                                                                                                                                                                                                                                           |
| `RunService::MAX_RESUMES = 10` e `EXPIRE_HOURS = 24`                                                                                                                                             | Uma conversa não fica pedindo confirmação para sempre, e uma confirmação esquecida não roda um dia depois.                                                                                                                                                                                                                                                                                                                                                             |

**Ferramentas novas do Copilot** (só leitura, como as outras): `buscar_andamentos` (andamentos dos
processos que a pessoa vê, por texto, processo e período; processo em segredo de justiça fora),
`listar_calculos` e `ver_calculo` (cálculos de dívida, com o total do último resultado; só com a
funcionalidade `calculations` no plano).

**Playground**: `POST /captain/playground` com `kind = PLAYGROUND`, o mesmo caminho do Copilot, com
a base de conhecimento, os cenários e as ferramentas. Conta no uso do mês do escritório.

### 6.6 Etapa 6 — painel admin e recursos do plano

Os tetos da base de conhecimento entraram na política que já existia: `defaultDocuments` (50) e
`defaultAssistants` (3) em Super Admin › Assistente › Configurações, e `documents`/`assistants` por
plano em Super Admin › Assistente › App dos escritórios. A funcionalidade `knowledge` entrou em
`CaptainAccount.features` e no `CaptainUsage_feature_check`, de modo que o uso da base aparece
separado no painel e na tela do escritório.

### 6.7 Etapa 7 — telas do Assistente e do Copilot no app do escritório

Tudo em `frontend/apps/web/src/modules/captain/knowledge/`, aberto em Configurações › Assistente
(administrador do escritório), com abas: **Assistentes**, **Documentos**, **Perguntas**,
**Cenários**, **Ferramentas** e **Playground**. O painel do Copilot (a lista de conversas, o `@`
para citar itens do escritório e o `/` das habilidades) já existia e passou a se chamar **Copilot**
na tela, com o módulo mantendo o nome **Assistente**.

| Decisão                                                                                                                              | Por quê                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| A base de conhecimento é uma área dentro de Configurações › Assistente, carregada só quando a funcionalidade está ligada                | É configuração do escritório e é de administrador, como o resto daquela tela.                                           |
| Documento entra por arquivo, endereço ou texto, e a lista se atualiza sozinha enquanto a leitura corre                               | A leitura é assíncrona (fila do Horizon): sem isso a pessoa não saberia quando as perguntas apareceriam.                |
| A aba Perguntas abre no filtro **A revisar**                                                                                         | É o trabalho que existe: o que o Orvya tirou dos documentos esperando a equipe.                                         |
| A confirmação do Playground mostra a ferramenta, o resumo e **cada argumento**, e exige decisão em todas as ações antes de continuar | A pessoa confirma o que vai acontecer, não um aviso genérico.                                                           |
| Nenhum texto de tela cita LLM, Claude, Anthropic, embeddings, pgvector nem API                                                       | Regra da Etapa 3 do pedido. As telas falam de «documentos», «perguntas», «o Assistente lê», «só consulta», «altera dados». |

### 6.8 Etapa 8 — o nome antigo saiu do código

`grep -ri` do nome antigo não encontra nada no repositório (fora de `node_modules`, `.git`,
`vendor` e `dist`). Foram 150 ocorrências do nome em prosa, comentários e prompts, mais os
identificadores: classes CSS (`.captain-anim`, `.captain-header-button` e as animações),
`CaptainAnimated`, `CAPTAIN_RING`/`CAPTAIN_SPARK`/`CAPTAIN_EYE_*` e os nomes nos testes. A marca
desenhada à mão e essas animações saíram depois, na Etapa 9 (§6.9): o ícone e o rosto agora vêm do
Chatwoot. O
`CHANGELOG.md` também passou a chamar o módulo pelo nome atual, já que o nome anterior foi
aposentado. As migrations antigas que **criaram** as colunas de assinatura (`provider`,
`chatgptAccessToken`) ficaram como estão: são o histórico do que já rodou, e as colunas foram
derrubadas por `2026_12_08_222017_captain_single_api_key`. O comentário do `config/orvya.php` que
ainda falava do «Entrar com o ChatGPT» foi reescrito.

### 6.9 Etapa 9 — ícones, rosto e layout do Chatwoot

Entregue em 09/12/2026, a pedido: usar os ícones e o layout do chat do Chatwoot em vez dos que o
Orvya tinha desenhado.

| Decisão                                                                                                                                                                                                                              | Por quê                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A marca parada é o glifo `woot:captain` do Chatwoot (`theme/icons.js`, grade 556 × 556), copiado caminho por caminho para `modules/captain/icons.tsx`                                                                                | É o ícone do módulo no Chatwoot. Antes o Orvya desenhava um símbolo próprio (anel, faísca e dois olhos) na mesma grade.                                                                                                                                                   |
| O rosto animado é o pacote oficial `@chatwoot/captain-avatar` 0.2.0 (MIT, sem dependências de execução), o mesmo que o Copilot do Chatwoot usa                                                                                       | É uma cabeça em 3D com rosto de LEDs que mostra o que o Captain está fazendo. Escrever de novo em CSS seria refazer pior o que o módulo já tem pronto.                                                                                                                    |
| O pacote é baixado só quando o avatar vai aparecer (`import()` dentro de `modules/captain/avatar.tsx`), e a marca parada fica em `icons.tsx`                                                                                         | São ~75 kB de WebGL. `icons.tsx` entra em todas as páginas pelo botão do Copilot no cabeçalho; com o import estático, o pacote ia no bundle principal (que caiu 47 kB ao separar).                                                                                        |
| Onde não há WebGL2, a tela mostra a marca parada e nada é baixado                                                                                                                                                                    | Mesma checagem do Chatwoot (`copilot/avatarSupport.js`): `getContext('webgl2', { failIfMajorPerformanceCaveat: true })`.                                                                                                                                                  |
| Um rosto só, acima do composer (64 px) e na saudação (96 px), em vez de um avatar por mensagem                                                                                                                                       | É o layout do Copilot do Chatwoot (`Copilot.vue`, `DOCK_AVATAR_SIZE`): cada volta mostra só quem fala («Você», «Captain») e o conteúdo.                                                                                                                                   |
| Os estados vêm do que a volta está fazendo: consulta em curso → `searching`/`working`, sem consulta → `thinking`, volta terminada → `happy`/`error`, texto no composer → `typing`, 2 min parado → `sleeping` (`chat/avatarState.ts`) | Mesmo mapeamento do `Copilot.vue`. O ciclo de bocejo que o Orvya tinha (CSS, 10 s/30 s) saiu: `sleeping` faz o mesmo papel e vem do pacote.                                                                                                                               |
| O botão do cabeçalho ficou com a marca parada de 16 px                                                                                                                                                                               | Um canvas de WebGL por página, num ícone desse tamanho, não se paga.                                                                                                                                                                                                      |
| A saudação virou a do `CopilotEmptyState.vue`: rosto no alto, título e explicação centrados embaixo, sugestões junto do composer                                                                                                     | Era «Olá, <nome> 👋» com o texto centrado no meio da tela.                                                                                                                                                                                                                |
| As sugestões viraram pílulas de fundo suave, sem borda e sem ícone, alinhadas à esquerda (`CopilotPromptPills.vue`)                                                                                                                  | Eram chips brancos com borda e ícone, centrados.                                                                                                                                                                                                                          |
| O composer ficou com a caixa e o botão do `CopilotInput.vue`: canto médio, fundo suave, sem sombra, seta de enviar sem fundo e anel de foco na cor de destaque                                                                       | Era um cartão com sombra, canto grande, foco em sombra neutra e um botão azul redondo. A barra com `+`, `@ Citar` e `/ Habilidades` ficou: são recursos do Orvya que o Copilot do Chatwoot não tem.                                                                       |
| A barra de conversas à esquerda saiu: o histórico agora **toma o lugar da conversa**, pelo botão do relógio no cabeçalho (`Copilot.vue`, `showHistory`)                                                                              | A pedido, em 09/12/2026. Abrir uma conversa, começar outra ou apertar Escape fecha o histórico e volta para o chat, como no Chatwoot. A busca, os grupos por data, o fixar e o menu de cada conversa foram junto para dentro dele: a lista sumiu da tela, não do produto. |
| O cabeçalho virou o do painel: `Copilot` com o selo «Beta» à esquerda e, à direita, histórico, novo chat e o menu da conversa aberta (`SidebarActionsHeader` + `copilotButtons`)                                                     | Era o título da conversa com um menu. O título continua no cabeçalho, depois de um traço, porque é por ele que se renomeia.                                                                                                                                               |
| Saíram do `captain.css` três blocos sem uso: `.captain-pixels`, `.captain-icon-button` (a faixa quadriculada do botão antigo, já sem uso antes desta migração) e `.captain-selected` (o cartão de provedor, que a Etapa 2 removeu)   | Estilo que não veste mais nada só atrapalha quem for mexer depois. O arquivo foi de 358 para 206 linhas.                                                                                                                                                                  |
| As listas da base viraram cartões (`knowledge/cards.tsx`), em vez de tabelas com colunas                                                                                                                                             | É o formato do Chatwoot (`components-next/CardLayout.vue` e os cartões de `captain/assistant/`): nome em cima, menu ⋮ no canto, linha de informações miúdas embaixo. Cabe melhor em tela estreita.                                                                        |
| O assistente em que se trabalha virou o título da tela, com a seta para trocar e um traço antes do nome da seção                                                                                                                     | É o cabeçalho do `captain/PageLayout.vue`. Antes era um campo «Assistente» num cartão separado.                                                                                                                                                                           |

**Conferido**: `tsc --noEmit`, `lint-hex` (684 arquivos), `prettier --check` (todo o frontend) e
`vite build` passam limpos. O bundle principal caiu de 1.360 kB para 1.313 kB (gzip: 428 → 408 kB),
e o pacote do avatar virou um pedaço separado de 47 kB. `CaptainChatPage.test.tsx` foi ajustado à
tela nova (a saudação, o cabeçalho e o histórico atrás do botão), mas **não pôde ser executado**:
o `vitest` é recusado neste ambiente, como os demais testes (§8).

### 6.10 A primeira execução dos testes (09/12/2026)

Os testes do Assistente foram escritos nas etapas anteriores sem nunca poder rodar neste ambiente. Na
primeira execução, o banco de testes (`orvya_test`) foi preparado com `php artisan orvya:test-db`
(esquema, RLS e catálogos; banco, Redis e bucket separados dos da instalação, então nada dos dados de
teste foi tocado). A execução encontrou **quatro defeitos no código**, corrigidos aqui, e um bom
número de erros nos próprios testes.

**No código:**

| O que estava errado                                                                                                                                                                                                                                                                                | Correção                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EmbeddingClient` punha o prefixo do modelo e5 (`passage: `, `query: `) **antes** de conferir se o texto estava vazio: um texto em branco deixava de parecer vazio e saía para o serviço de embeddings                                                                                             | A conferência passou a ser sobre o texto original, e o prefixo entra depois (`embed(array $texts, string $prefix)`)                                        |
| Dez rotas POST de ação do Assistente devolviam **201 Created** sem criar nada (`settings/test`, `assistants/{id}/default`, `documents/{id}/reindex`, `responses/{id}/approve`, `responses/{id}/reject`, `custom/{id}/test`, `mcp/{id}/refresh`, `playground`, `runs/{id}/resume`, `runs/{id}/cancel`) | `#[HttpCode(200)]` em cada uma, como nas outras 353 ações do Orvya. **Muda o contrato da seção 5.3**: os apps iOS/Android precisam saber                   |
| `McpServerService` devolvia `tools` como **contagem** no `GET` e como **lista** no create e no refresh, contradizendo o tipo que o front declara (`tools: number \| null`)                                                                                                                         | A lista passou a sair em `items`, como no `GET .../mcp/{id}/tools`; `tools` é sempre a contagem                                                            |
| O rosto do Assistente em 3D chamava `canvas.getContext('webgl2')` em todo render e, no jsdom, cada chamada registrava um erro na saída dos testes                                                                                                                                                     | O `setup.ts` dos testes devolve `null` nesse `getContext`, que é o que um navegador sem WebGL2 faz: a tela cai na marca parada, caminho que ela já tratava |

**Nos testes** (nenhum defeito do produto, mas vale registrar para quem escrever os próximos):

- `Http::fake` **não substitui** um `Http::fake` anterior: o stub mais antigo continua valendo. Três
  testes conferiam várias respostas em sequência e recebiam sempre a primeira. Onde o cliente repete
  a tentativa (`retry`), uma fila de respostas também não serve: a repetição consome o item seguinte.
  A saída foi um teste por caso, ou um `Http::fake` com closure sobre uma variável trocada entre as
  conferências.
- O PHPUnit **reaproveita a instância do controller** entre as requisições de um mesmo teste (o
  `Route` a guarda), então o que o Copilot memoriza dentro de uma requisição não se renova. Em
  produção cada requisição começa do zero. O teste da base de conhecimento virou dois.
- O banco de testes **não é limpo** entre cenários: um teste de cron de toda a plataforma não pode
  conferir contagens absolutas, e precisa apagar o que criou para o lote do cron não encher.
- `KnowledgeSearch` chamado direto do teste roda sem escritório no contexto: `Ctx::runAsTenant` põe
  cada busca no seu, e aí é o RLS que barra, não a falta de contexto.
- `FeatureAccess::enabled` só considera desligada a função que vem **explicitamente `false`**:
  `setPlanFunctions($id, [])` liga tudo; para desligar, `['calculations' => false]`.
- O guarda de endereço público (`assertPublicHttpUrl`) resolve DNS de verdade: os testes de
  ferramenta própria usam um nome de teste que resolve sem DNS (ver 6.11), e o `Http::fake`
  intercepta a chamada.

**Resultado:** 72 testes e 652 asserções do Assistente no backend, e 17 testes do Assistente no frontend,
todos passando, além de Pint, larastan, typecheck e lint-hex limpos nos arquivos mexidos.

### 6.11 O CI, e a publicação da 2.5.0 (09/12/2026)

Rodar a suíte aqui não bastou: o contêiner das verificações do CI é outro ambiente, e duas coisas
só apareceram lá.

| O que falhou no CI                                                                                  | Causa                                                                                                                                | O que foi feito                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `captain_pgvector_extension`: `extension "vector" is not available`                                 | o `checks-postgres` do compose usava a imagem oficial `postgres:16-alpine`, e o pgvector é compilado na imagem própria da instalação | o `checks-postgres` passou a usar `orvya-php/postgres:${APP_VERSION}` com o mesmo `build:`, e o passo de imagens do CI constrói esse serviço junto                                                                                                           |
| 6 testes das ferramentas do Assistente: «o endereço desta ferramenta não é um endereço público válido» | o guarda contra SSRF resolve o nome antes de chamar, e o contêiner do CI não tem DNS: `example.com` não resolvia                     | os testes usam `ferramenta.teste`, resolvido pelo `/etc/hosts` do contêiner (`extra_hosts` no serviço `checks` e no `app` do override de desenvolvimento) para 203.0.113.10, faixa reservada para documentação (RFC 5737); a chamada em si continua simulada |

O guarda recusa IP literal de propósito, então um endereço numérico não serve no teste; e deixar o
teste depender de DNS de verdade o torna frágil em qualquer ambiente fechado.

**A publicação:** 2.5.0 no ar em app.orvya.net às 04:57 UTC de 09/12/2026, a partir do commit
`67154c57`. O agente de versão recria todos os contêineres, então a imagem nova do Postgres (com
pgvector) e o serviço `embeddings` subiram na mesma troca; o `ai-login`, que saiu do compose, foi
removido como órfão. O `readyz` não depende do serviço de embeddings, de propósito: a primeira
subida baixa o modelo e a publicação não pode ficar presa nisso. A chave do Claude já estava
guardada em Super Admin › Assistente (a migration preserva o `apiKeyEnc`); o único dado perdido na
produção foi o vínculo com o ChatGPT de um escritório, previsto pela decisão de ter um motor só.

## 7. Itens sem equivalente direto, e a solução adotada

| Item do Chatwoot                                            | Solução no Orvya                                                                                                                   |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `text-embedding-3-small` (1536 dims)                        | TEI local, `multilingual-e5-small`, 384 dims (3.3)                                                                                 |
| Sidekiq                                                     | Laravel Horizon, fila Redis                                                                                                        |
| ActionCable                                                 | SSE no POST (já em uso no chat) + serviço `realtime`                                                                               |
| Caixas de entrada e conversas                               | Contexto do Orvya: processo, publicação, atividade, contato, documento, lançamento                                                 |
| Gem `agents` (OpenAI Agents SDK) no runner do assistente    | Tool loop próprio sobre a Messages API, com o estado em `CaptainRun`/`CaptainToolCall` — é o que dá retomada e aprovação sem a gem |
| `captain_inboxes`, auto‑resolve, agendamento, CSAT, handoff | Não existem: o Copilot do Orvya é interno                                                                                          |
| Firecrawl                                                   | Crawling simples próprio (equivalente ao `SimplePageCrawlService`)                                                                 |
| Catálogo de manifests do GitHub, Linear, docs do Chatwoot   | Fora de escopo                                                                                                                     |
| `McpTool.approved_digest` / `review_state`                  | Primeira entrega sem revisão por digest: as ferramentas MCP são aprovadas uma vez ao conectar. Registrado como pendência           |
| Tradução de mensagens, redação/curadoria de artigos         | Fora de escopo (não há central de ajuda no app do escritório)                                                                      |
| Visão geral v2 (resolução, CSAT, tendência)                 | Substituída pelo consumo por escritório no Super Admin, que é o que o pedido pede                                                  |
| Relatório de mensagem (`captain_message_reports`)           | Fora de escopo                                                                                                                     |

---

## 8. Pendências

- `docs/plano.md` foi criado na Etapa 2 com o acompanhamento das etapas.
- ~~`prettier --check` falha no repositório inteiro~~ **Resolvido em 08/12/2026**: ver 6.3.
- Os apps iOS/Android estão fora deste repositório: as mudanças de contrato da seção 5.3 precisam
  chegar a quem cuida deles, inclusive as duas que vieram da execução dos testes (6.10): as dez
  rotas POST de ação passaram de `201` para `200`, e a lista de ferramentas do servidor MCP sai em
  `items` no create e no refresh (`tools` é sempre a contagem).
- Revisão por digest das ferramentas MCP (seção 7).
- **OAuth em servidor MCP**: só `none` e token nesta entrega. Um servidor que exija OAuth fica com
  `status` `NEEDS_CREDENTIALS` e a tela mostra o motivo.
- O chat com streaming (`/captain/chat`) continua com as ferramentas do Orvya: ferramenta própria e
  MCP, que podem parar para confirmação, estão no Playground e nas execuções (`/captain/runs/*`),
  onde a tela tem como mostrar o que vai acontecer. Levar a confirmação para dentro do streaming é
  trabalho de uma próxima etapa.
- Trocar o modelo de embeddings exige nova migration (a dimensão da coluna muda) e regravar o vetor
  de todas as FAQs (`CaptainResponse`).
- ~~Os testes não foram executados~~ **Resolvido em 09/12/2026**: ver 6.10.
- A chave de API do Claude precisa ser preenchida em Super Admin › Assistente › Configurações. Sem
  ela, o Assistente fica indisponível (`ANTHROPIC_API_KEY` no `.env` serve como alternativa).
