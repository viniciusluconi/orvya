# Revisões por IA (Super Admin › Revisões por IA)

A revisão por IA lê o código de um módulo, de uma integração ou do design system do Orvya, corrige o que encontrar,
roda as verificações do projeto e registra a integridade neste diretório (`docs/modulos/revisoes/<alvo>.md`). Porte do
mecanismo do OdSign, adaptado à estrutura do Orvya (raiz do repositório com `backend/`, `frontend/`, `services/`,
`tests/` e `docs/`; a raiz do Laravel é `backend/`).

O alvo **Design system e componentes compartilhados** (`design-system`, tipo `design`, seção própria no topo da aba
Alvos) cobre a interface inteira — aplicativo, Super Admin e telas públicas: tokens, componentes de `packages/ui` e
do kit do Super Admin, padrões de UI e UX e a [identidade visual](../../identidade-visual/README.md). Nele, consolidar
componentes duplicados entre os módulos é o próprio objetivo (um só componente por função, todos os usos migrados e as
cópias apagadas), sem mudar regras de negócio, contratos da API nem o backend. O catálogo e as orientações ficam em
`ReviewCatalog::DESIGN`; as instruções próprias do tipo, em `ReviewAgent::systemPrompt`.

Este arquivo, o módulo `backend/app/Modules/Reviews/`, `backend/config/reviews.php`, os testes em
`backend/tests/Feature/Reviews/` e as telas de revisão (`frontend/apps/web/src/modules/superadmin/pages/reviews/`), Anthropic e GitHub são **somente leitura** para as revisões.

## Como funciona

1. Um Super Admin com acesso à área Operação escolhe o alvo e confirma (Revisões por IA › Alvos, área própria do
   menu, com os alvos divididos em design system, módulos e integrações e filtros de situação e de tipo).
   A API (`POST /superadmin/reviews`) confere os pré-requisitos, o intervalo mínimo do alvo e põe a revisão na fila.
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
   da própria revisão, rodar uma verificação por nome e concluir (`finish`). **Não há terminal, comando livre nem
   git de escrita.** No modo API o laço é próprio (`ReviewAgent::loop`); no modo Claude Code o CLI roda com
   `--tools ""`, `--strict-mcp-config` e `--allowedTools` restrito às ferramentas do servidor MCP da revisão
   (`php artisan orvya:review-mcp <id>`), com configuração isolada e sem `CLAUDE.md`.
4. A revisão termina como **Íntegro** somente quando `finish` encontra o registro de integridade alterado nesta
   revisão **e** todas as verificações obrigatórias aprovadas no código resultante. Verificação que falhou, não rodou
   ou foi interrompida não conta como aprovação. "Não íntegro" é recusado duas vezes antes de ser aceito. Sem
   `finish`, a revisão pede para a IA continuar (até 10 vezes) e então encerra como não íntegra.
5. Cancelamento: na fila, imediato; em andamento, a revisão para no próximo passo e a verificação em curso é
   interrompida. Prazo máximo de 150 minutos e 250 passos; sem sinal de vida por 30 minutos, a revisão vira erro.
   Depois de concluída, o mesmo alvo só pode ser revisado de novo após 60 minutos (erro e cancelamento não contam).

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

Limitação conhecida: as verificações executam o código produzido pela revisão. O isolamento acima impede o acesso a
segredos e a alteração das dependências e do mecanismo, mas a conferência humana do diff continua necessária antes de
qualquer commit.

## Integração Anthropic (Integrações › Anthropic)

- Modos: **API** (chave de API, SDK oficial `anthropic-ai/sdk`) e **Claude Code** (token de `claude setup-token` da
  assinatura do operador, só para as funções do próprio Super Admin).
- Modelos: Claude Opus 5.5 (padrão), Sonnet 5.5, Haiku 5.5 e Fable 5.2, cada um com os níveis de esforço aceitos; o
  teste do modo API confere na Models API se o modelo aceita o esforço escolhido (sem consumir tokens). As revisões
  usam no mínimo o esforço alto. O fallback padrão do servidor (`fallbacks: "default"`) não é usado no Haiku.
- Credenciais cifradas em `GlobalSetting` (`ai.anthropic`), mascaradas na tela; `ANTHROPIC_API_KEY` e
  `CLAUDE_CODE_OAUTH_TOKEN` no servidor têm prioridade. Ligar e desligar não apaga a configuração.
- O uso de tokens de cada revisão (entrada, cache, saída e passos) fica no histórico.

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

O executor precisa da raiz do repositório montada (`/workspace`); para usar o modo Claude Code, a imagem instala o
Claude Code (`INSTALL_CLAUDE_CODE=1`, versão em `CLAUDE_CODE_VERSION`). Mudanças no mecanismo de revisão ou nas
dependências só valem depois de reconstruir `reviewer` e `review-checks`.
