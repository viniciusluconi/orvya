# Revisões por IA (Super Admin › Revisões por IA)

A revisão por IA lê o código de um módulo, de uma integração ou do design system do Orvya, corrige o que encontrar,
roda as verificações do projeto e registra a integridade neste diretório (`docs/modulos/revisoes/<alvo>.md`). A raiz do
repositório tem `backend/`, `frontend/`, `services/`, `tests/` e `docs/`; a raiz do Laravel é `backend/`. É uma
ferramenta de desenvolvimento: desligada em produção (`REVIEWS_ENABLED`), com as rotas nem registradas.

O alvo **Design system e componentes compartilhados** (`design-system`, tipo `design`, seção própria no topo da aba
Alvos) cobre a interface inteira — aplicativo, Super Admin e telas públicas: tokens, componentes de `packages/ui` e
do kit do Super Admin, padrões de UI e UX e a [identidade visual](../../identidade-visual/README.md). Nele, consolidar
componentes duplicados entre os módulos é o próprio objetivo (um só componente por função, todos os usos migrados e as
cópias apagadas), sem mudar regras de negócio, contratos da API nem o backend. O catálogo e as orientações ficam em
`ReviewCatalog::DESIGN`; as instruções próprias do tipo, em `ReviewAgent::systemPrompt`.

Este arquivo, o módulo `backend/app/Modules/Reviews/`, `backend/config/reviews.php` e os testes em
`backend/tests/Feature/Reviews/` são **somente leitura** para as revisões. As telas de revisão
(`frontend/apps/web/src/modules/superadmin/pages/reviews/`), Anthropic, OpenAI e GitHub seguem as regras das demais
telas: não executam nem validam revisões e precisam acompanhar o design system e as verificações (desde 14/11/2026).

**A IA de cada revisão é escolhida no modal "Revisar"** (desde 21/11/2026, `AiProviders`): **ChatGPT** (API da OpenAI,
pela chave de API), **Codex CLI** (assinatura do ChatGPT, conectada pelo código de dispositivo), **Anthropic** (API, pela
chave de API) ou **Claude Code** (assinatura Claude), com o **modelo** e a **força do raciocínio** (baixa, média, alta,
muito alta ou máxima, conforme o modelo). A IA que não está pronta aparece desligada no modal, com o que falta e o link
para a integração; a pré-selecionada é a da última revisão, se pronta. A escolha fica gravada na revisão (`mode`,
`model`, `effort`) e vale também nas retomadas; o histórico e o relatório mostram a IA usada.

## Como funciona

1. Um Super Admin com acesso à área Operação escolhe o alvo, a IA, o modelo e a força e confirma (Revisões por IA ›
   Alvos, área própria do menu, com os alvos divididos em design system, módulos e integrações e filtros de situação e
   de tipo). A API (`POST /superadmin/reviews`, com `provider`, `model` e `effort`; sem eles, vale a integração
   Anthropic, como antes) confere os pré-requisitos, se a IA escolhida está pronta, se o modelo é dela e aceita a
   força, o intervalo mínimo do alvo e põe a revisão na fila.
   **Uma revisão por vez:** o índice único parcial `ModuleReview_single_active_key` recusa uma segunda revisão na fila
   ou em andamento, mesmo com pedidos simultâneos (409).
2. O executor (`php artisan orvya:reviews-worker`, serviço `reviewer` do Compose, perfil `review`) reserva a revisão
   de forma atômica e roda cada uma num processo próprio (`orvya:review-run`). As tarefas do Super Admin (estado do
   repositório, commit, envio, testes e textos da versão) também rodam em processo próprio (`orvya:admin-task-run`),
   uma por vez e com teto de 45 minutos: o laço segue gravando o sinal de vida enquanto um commit organizado pela IA
   demora, e o painel mostra a tarefa em andamento em vez de dar o executor como fora do ar. As leituras do laço usam
   `GIT_OPTIONAL_LOCKS=0` para não disputar o `index.lock` com o commit. Ele roda o código da própria imagem, nunca o
   do repositório revisado.
3. A IA trabalha só com as ferramentas da revisão (`ReviewTools`): listar, ler, buscar e editar arquivos, ver o diff
   da própria revisão, rodar uma verificação por nome, corrigir o estilo do backend (`fix_style`, o Pint) e concluir
   (`finish`). **Não há terminal, comando livre nem git de escrita.** Pelas chaves de API o laço é próprio: na
   Anthropic, `ReviewAgent::loop` (API de mensagens); no ChatGPT, `ReviewAgent::openAiLoop` (Responses API, com
   `store: false` e o raciocínio cifrado reenviado a cada chamada; acima de 160 mil tokens de entrada, os resultados
   antigos das ferramentas saem da conversa, menos os do `finish`). No modo Claude Code o CLI roda com `--tools ""`,
   `--strict-mcp-config` e `--allowedTools` restrito às ferramentas do servidor MCP da revisão
   (`php artisan orvya:review-mcp <id>`), com configuração isolada e sem `CLAUDE.md`. No Codex CLI (`CodexCli`) cada
   turno é um `codex exec --json` em pasta vazia, com `CODEX_HOME` próprio, sandbox somente leitura,
   `approval_policy = "never"`, `web_search = "disabled"`, as instruções da revisão no lugar das do Codex
   (`model_instructions_file`), os recursos internos desligados (terminal, código, imagem, apps e plugins, navegador
   e computador, subagentes, memórias, metas e ganchos, em `CodexCli::DISABLED_FEATURES`) e o catálogo de modelos do
   próprio Codex ajustado (`model_catalog_json`, refeito por dia a partir do `codex debug models`): os GPT-6 vêm com
   `tool_mode = "code_mode_only"` (só uma ferramenta de código, que depende de outro executável), terminal
   `unified_exec`, `apply_patch` e a busca de ferramentas, que esconderia as do servidor MCP; o catálogo ajustado tira
   tudo isso. O único servidor MCP é o da revisão, com as variáveis do executor repassadas por `env_vars` (menos as
   chaves de IA e do GitHub; o Codex só passa, além delas, `HOME` e `PATH`), as ferramentas aprovadas por ele
   (`default_tools_approval_mode = "approve"`) e a saída de cada ferramenta até 50 mil tokens
   (`tool_output_token_limit`). O pedido para continuar vai na mesma conversa (`codex exec resume <id> -`). Se o
   Codex usar um comando ou aplicar um arquivo por conta própria, a revisão para como erro, por segurança.
   **Conferido em 21/11/2026 com o Codex 0.171.0**, num contêiner da imagem do executor sem rede, contra um servidor
   falso da Responses API e um servidor MCP falso: nos quatro modelos, o modelo recebe só a listagem de recursos MCP e
   o namespace `mcp__orvya_review` (as ferramentas da revisão); a chamada roda sem pedir aprovação; o servidor MCP
   recebe só as variáveis repassadas; e a retomada leva a conversa inteira. Ao trocar a versão do Codex
   (`CODEX_VERSION`), repita essa conferência: os recursos e o catálogo mudam entre as versões.
4. A revisão termina como **Íntegro** somente quando `finish` encontra o registro de integridade alterado nesta
   revisão **e** todas as verificações obrigatórias aprovadas numa única cópia do código resultante. Antes de validar,
   o Pint ajusta o estilo do backend, inclusive em migrations existentes e arquivos somente leitura. Verificação que
   falhou, não rodou ou foi interrompida não conta como aprovação, e o código não pode ter mudado fora da revisão
   durante a validação (outra pessoa ou sessão editando o repositório): nesse caso o `finish` é recusado e a IA valida
   de novo. Na recusa, a IA recebe as falhas, os arquivos protegidos citados nelas e os arquivos alterados fora da
   revisão desde o início dela. `finish` sem nenhuma mudança desde a última validação com falha é recusado sem rodar
   tudo de novo, a menos que as verificações reprovadas tenham passado depois, por `run_check`.
5. **A revisão persiste até ficar íntegra** (`ReviewAgent::persist`): a IA não tem como encerrá-la como não íntegra
   (`finish` só aceita `integro`). Quando a IA para sem concluir, a revisão pede para continuar (até 10 vezes por
   sessão); quando a sessão se esgota (250 passos, pedidos para continuar, recusa do modelo, erro de uma chamada),
   outra sessão da IA começa com o que já foi feito (arquivos alterados, registro e falhas da última validação), até 8
   sessões. Falha passageira (API sobrecarregada, rede, limite de requisições) tenta de novo com pausas crescentes, na
   mesma conversa no modo API; o limite de uso da assinatura espera 15 minutos entre as tentativas. Uma revisão nova
   de um alvo cuja última revisão não terminou íntegra começa pelo resumo e pelas falhas dela.
6. Só o sistema encerra sem "íntegro": cancelamento (na fila, imediato; em andamento, no próximo passo, com a
   verificação em curso interrompida), prazo de 480 minutos para a revisão inteira, limite de sessões, 8 falhas
   passageiras seguidas, erro de configuração (chave, token, créditos, ChatGPT desconectado ou com a conexão
   expirada, modelo indisponível, Claude Code ou Codex CLI ausente) ou verificações
   indisponíveis (contêiner fora do ar por mais de 15 minutos, dependências diferentes das da imagem), que encerram como
   erro. Reinício, nova versão ou queda do processo do executor não encerram a revisão: ela volta para a fila e continua
   de onde parou, com o mesmo prazo (até 5 retomadas). Sem sinal de vida por 30 minutos e sem executor, vira erro.
   Limites em `backend/config/reviews.php` (`REVIEW_MAX_MINUTES`, `REVIEW_MAX_TURNS`, `REVIEW_MAX_SESSIONS`).
   Depois de concluída como íntegra, o mesmo alvo só pode ser revisado de novo após 60 minutos; a que terminou sem
   concluir pode continuar numa nova revisão na hora.

Nada é commitado, enviado, mesclado ou publicado pela revisão. Os originais de cada arquivo alterado ficam na pasta de
estado do executor (`REVIEW_STATE_DIR`), e o relatório mostra a lista de arquivos e o diff de cada um. O commit e o
envio, por ação explícita de quem tem escrita na área Operação, ficam em Revisões por IA › Repositório.

## Proteções da área de trabalho (`ReviewWorkspace`)

- Tudo dentro da raiz do repositório, avaliado no caminho pedido e no caminho real (depois de resolver links):
  `..`, caminhos absolutos fora da raiz e links que apontam para fora são recusados; a escrita nunca passa por link.
- **Ocultos** (nem leitura): `.git`, `.env` e `.env.*` em qualquer nível (o `.env.example` é legível), `vendor/`,
  `node_modules/`, `backend/storage/`, `backend/bootstrap/cache/`, `auth.json`, `.npmrc`, chaves e certificados
  (`*.pem`, `*.key`, `*.p12`…), `connections.enc`.
- **Somente leitura:** `infra/`, `scripts/`, `.github/`, `docker-compose*`, Dockerfiles, `.gitignore`, manifestos e
  travas de dependências (`composer.json/lock`, `package.json`, `pnpm-lock.yaml`, `package-lock.json`), configuração
  das verificações (`phpunit.xml`, `phpstan.neon`, `pint.json`, `tsconfig*.json`, `vite`/`vitest`/`eslint`/`playwright`
  config, `lint-hex.mjs`), `CLAUDE.md`/`AGENTS.md`, `review/` e o próprio mecanismo de revisão.
- **Migrations existentes não mudam** (`backend/database/migrations/`, `services/engine/prisma/migrations/`): a
  correção vira uma migration nova.
- Arquivos binários não são lidos nem alterados.
- Única exceção às duas regras acima: o resultado da correção de estilo (`ReviewWorkspace::formatted`), que vem do
  Pint e não da IA, só muda formatação e só alcança arquivos PHP do backend, fora das áreas ocultas e sem links. O
  arquivo que mudou depois do pedido de correção não é sobrescrito. Assim uma falha de estilo num arquivo protegido
  nunca impede a revisão de concluir.

## Verificações (`scripts/checks.sh`)

As mesmas do CI, por nome fixo: `backend-style` (Pint), `backend-static` (PHPStan), `backend-tests` (PHPUnit com
PostgreSQL e RLS, Redis e MinIO de teste; aceita filtro), `frontend-types`, `frontend-lint` (TypeScript e tokens),
`frontend-tests` (Vitest), `frontend-build` (Vite), `services-tests` (engine, realtime e court-browser) e `e2e-types`
(tipos dos testes Playwright). Os testes de ponta a ponta completos rodam no CI, com a aplicação no ar.

Elas rodam no contêiner `review-checks`, que **não monta o repositório e não tem os segredos da aplicação**: a cada
pedido o executor envia um pacote só com os arquivos permitidos (sem ocultos, sem links); o contêiner o extrai numa
área própria como o usuário `checker`, sem escrita nas dependências instaladas na imagem, e roda o
`checks.sh` da imagem contra PostgreSQL, Redis, MinIO e Mailpit próprios, numa rede sem saída externa. Se as travas de
dependências do repositório mudarem, a verificação recusa rodar até a imagem ser reconstruída. Os testes do backend
precisam terminar com o relatório JUnit completo (zero falhas e erros); saída antecipada não conta como aprovação.

A validação final tira **uma só cópia** do repositório e envia um link para ela a cada verificação: o resultado vale
para um único estado do código. A correção de estilo é um pedido próprio (`{"op": "fix", "check": "backend-style"}`):
o contêiner roda `scripts/checks.sh fix backend-style` (Pint) na cópia e devolve, em `<id>.fixed.json`, o conteúdo
novo de cada arquivo PHP do backend que mudou, com o sha1 do conteúdo recebido. Falha de infraestrutura (contêiner
fora do ar mesmo depois de 15 minutos de espera, cópia não preparada, dependências diferentes) volta marcada como tal:
não é problema do código, a validação final para ali e a revisão encerra como erro.

Limitação conhecida: as verificações executam o código produzido pela revisão. O isolamento acima impede o acesso a
segredos e a alteração das dependências e do mecanismo, mas a conferência humana do diff continua necessária antes de
qualquer commit.

## Integração Anthropic (Integrações › Anthropic)

- Modos: **API** (chave de API, SDK oficial `anthropic-ai/sdk`) e **Claude Code** (token de `claude setup-token` da
  assinatura do operador, só para as funções do próprio Super Admin). Os dois aparecem no modal "Revisar"
  (Anthropic e Claude Code); o modo da integração vale para os textos da versão, os commits pela IA e as revisões
  pedidas sem escolher a IA.
- Modelos: Claude Opus 5.5 (padrão), Sonnet 5.5, Haiku 5.5 e Fable 5.2, cada um com os níveis de esforço aceitos; o
  teste do modo API confere na Models API se o modelo aceita o esforço escolhido (sem consumir tokens). No modal, a
  força sugerida é a alta (ou a da integração, se maior); sem escolha, as revisões usam no mínimo o esforço alto. O
  fallback padrão do servidor (`fallbacks: "default"`) não é usado no Haiku.
- Credenciais cifradas em `GlobalSetting` (`ai.anthropic`), mascaradas na tela; `ANTHROPIC_API_KEY` e
  `CLAUDE_CODE_OAUTH_TOKEN` no servidor têm prioridade. Ligar e desligar não apaga a configuração.
- O uso de tokens de cada revisão (entrada, cache, saída e passos) fica no histórico.

## Integração OpenAI (Integrações › OpenAI)

Uma página com duas abas; a integração **nasce desligada** (`ai.openai`, `enabled = false`): o interruptor "Ativa no
painel" liga as duas conexões, e desligar não apaga nada.

- **Assinatura do ChatGPT (Codex CLI):** "Conectar com o ChatGPT" pede ao executor a tarefa `codex.login`, que roda
  `codex login --device-auth` numa pasta temporária; o endereço (`https://auth.openai.com/codex/device`) e o código
  aparecem na tela, que acompanha sozinha. A pessoa confirma no navegador, em qualquer aparelho (o login por código de
  dispositivo precisa estar ativo nas configurações de segurança do ChatGPT ou, no workspace, liberado pelo
  administrador); o código vale 15 minutos e o login pode ser cancelado. O `auth.json` resultante fica cifrado em
  `ai.openai` (com o e-mail e o plano lidos do `id_token`, só para a tela) e é gravado no `CODEX_HOME` do executor só
  na hora de rodar; os tokens que o Codex renova voltam cifrados para o painel. Desconectar apaga a conexão do Orvya
  (o executor apaga a cópia na volta seguinte); para revogar na OpenAI, encerre a sessão do Codex no ChatGPT. Teste:
  tarefa `codex.test`, uma resposta curta do GPT-6.2 Sol. Uso do próprio Super Admin: só as revisões; o assistente do
  Atendimento usa a chave de API. A conexão pode ser gerenciada com as revisões desativadas. O login e o teste
  exigem que o serviço `reviewer` esteja ativo e informe a versão do Codex CLI.
- **Chave de API:** chave de projeto (`sk-proj-…`), cifrada e mascarada; recusa chave da Anthropic e de administrador.
  `OPENAI_API_KEY` no servidor tem prioridade. Teste pela Models API (`GET /v1/models/gpt-6.2-sol`), sem consumir
  tokens. Serve às revisões com o ChatGPT e ao assistente do Atendimento (chat e WhatsApp), quando a OpenAI é o
  provedor dele.
- Modelos (conferidos em 21/11/2026 nas páginas de modelos da API e do Codex, `OpenAiService::MODELS`): GPT-6.2 Sol
  (recomendado), GPT-6.2 Astra (mais capaz), GPT-6.1 Terra e GPT-6 Luna, com força baixa, média, alta, muito alta e
  máxima (`low` a `max`; o "sem raciocínio" do Terra e do Luna fica de fora).
- Rotas: `GET /superadmin/integrations/openai`, `PUT|DELETE …/openai/api-key`, `PUT …/openai/enabled`,
  `POST …/openai/test` (`connection`: `api` ou `codex`), `POST|DELETE …/openai/codex/login`
  e `DELETE …/openai/codex`. Leitura com `platform.ops.read`; o resto, com `platform.ops.write`.

## GitHub (Integrações › GitHub e Revisões por IA › Repositório)

A integração guarda só a conexão; o estado do repositório, o commit e o envio ficam em Revisões por IA › Repositório
(e na troca de versão do Painel). Token cifrado em `integrations.github` (`GITHUB_TOKEN` no servidor tem prioridade), enviado só no cabeçalho da
requisição pelo ambiente do processo. Operações, sempre por ação explícita e registradas em Atividades: estado do
repositório (leitura), commit (com a mensagem informada ou agrupado pela IA) e envio sem força (integra o remoto por
merge, com conflitos resolvidos pela IA e validados; qualquer falha desfaz o merge). Commit e envio exigem escrita
na área Operação e esperam a revisão em andamento terminar. Hooks e fsmonitor do repositório nunca rodam.

## Como subir

```bash
docker compose --profile review up -d --build
```

O executor precisa da raiz do repositório montada (`/workspace`); a imagem instala o Claude Code
(`INSTALL_CLAUDE_CODE=1`, versão em `CLAUDE_CODE_VERSION`) e o Codex CLI (`INSTALL_CODEX=1`, versão fixada em
`CODEX_VERSION`, hoje 0.171.0, o binário oficial das releases do `openai/codex`; caminho em `CODEX_BIN`). O painel mostra
as versões das duas linhas de comando. Mudanças no mecanismo de revisão ou nas dependências só valem depois de
reconstruir `reviewer` e `review-checks`.
