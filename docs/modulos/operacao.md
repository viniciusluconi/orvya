# Operação

O módulo Ops do original (servidores, Docker, terminal web/SSH, métricas contínuas, alertas e checagens HTTP, com o
agente de operações no host) **foi retirado em 11/2026**, na reformulação do Super Admin: o painel não administra mais
infraestrutura. Saíram `backend/app/Modules/Ops`, `frontend/apps/web/src/modules/ops`, `services/ops-agent`,
`infra/ops-agent`, o terminal do engine (`services/engine/src/modules/terminal`, rotas `/v1/terminal/*`, dependências
`ssh2` e `ws`), os locais do nginx `superadmin/ops/cli/socket` e `superadmin/ops/*/(logs|stream)`, as variáveis
`OPS_AGENT_*`, `OPS_HTTPCHECK_ALLOWED_HOSTS` e `CLI_*`, a página de banco de dados (cadastro, troca e transferência de
conexões) e a troca da versão do aplicativo por SSH (o cartão "Versão do aplicativo" e o `AppReleaseService`; a
versão exibida no menu continua lida da configuração `app.version`). As 74 rotas `superadmin/ops` e as do banco de dados constam como removidas em
`docs/historico/portabilidade/inventario/estados.json`.

As 9 tabelas do Ops (`Server`, `ServerMetric`, `OpsOperation`, `OpsAlertRule`, `OpsAlertEvent`, `OpsHttpCheck`,
`OpsHttpCheckResult`, `OpsStack` e `CliTerminal`) saíram do esquema `public` em 18/11/2026 (decisão do dono: arquivar,
não remover). A migration `2026_11_22_140000_archive_ops_tables` apaga os segredos cifrados dos agentes
(`Server.agentSecretEnc`), tira as FKs para tabelas vivas e move as tabelas para o esquema `arquivo_descontinuado`, fora
do alcance do papel de runtime. Faça e confira o backup do banco antes de publicar a versão que a traz. Nenhuma dessas
tabelas tem `tenantId`: o aviso aos escritórios e a exportação do arquivo não as alcançam, e o expurgo definitivo
(`orvya:expurgar-arquivo-descontinuado`, em [descontinuados](descontinuados.md)) as apaga junto com o esquema.

## O que voltou (sem SSH)

A troca de versão pelo painel, os detalhes do servidor (nome do host e DNS editáveis) e o uso de CPU, RAM, disco e
rede no Painel voltaram em 11/2026: o contêiner só grava pedidos em `storage/host-bridge` e
agentes no servidor, disparados pelo systemd e instalados uma vez com `sudo scripts/install-host-agents.sh`, fazem o
trabalho (`scripts/deploy-agent.sh` e `scripts/host-agent.sh`). Não há terminal, SSH nem acesso do contêiner ao Docker.
Detalhes em [Super Admin › Operação](superadmin.md#operação).

## O que continua

- **Saúde:** `GET /healthz`, `/livez`, `/readyz` (módulo Health) e os healthchecks do Compose.
- **Filas e agendamentos:** `JobsService` (Redis + Horizon, filas `orvya`, `orvya-support` e `orvya-long`; ver [arquitetura](../arquitetura.md#filas)) e o despachante de crons; as tarefas com falha aparecem
  nas pendências do Painel, com o reenfileiramento (`POST /superadmin/system/queues/{nome}/retry-failed`, até 1.000
  por vez). A contagem do Painel e o reenfileiramento percorrem os registros em lotes, sem carregar todas as falhas
  retidas (até 7 dias, com os dados de cada job): antes, a lista inteira chegava a centenas de MB (15/11/2026).
- **Seleção de banco:** `DatabaseControl::loadSelection()` continua em `bootstrap/app.php`, com `DatabaseRuntime`, o
  middleware `DatabaseMaintenance` e as barreiras em `PgConnection` e `JobsService`. O banco efetivamente selecionado
  em `DATABASE_CONTROL_DIR` vale na inicialização, nos workers e no agendador; o `phpunit.xml` aponta essa pasta para
  uma área de teste, e a suíte roda sempre no `orvya_test`. Só a administração pela tela saiu.
  Sem credenciais `owner` na seleção, comandos que exigem esse papel não podem usar o banco do ambiente. Se o cadastro se tornar ilegível, os jobs não iniciam, as consultas da aplicação são bloqueadas e `/readyz` não declara prontidão.
- **Ocorrências e reprocessamento:** para crons de minuto, a última ocorrência devida (horário de Brasília), seu registro e a entrada na fila são confirmados juntos no Redis. Um cron novo não dispara retroativos. Uma falha reenfileirada mantém o usuário, o escritório e a fila do job original, não os da sessão do operador.
- **Retenção:** `retention.purge` valida os prazos antes de apagar e usa lotes de linhas não bloqueadas. O expurgo de escritório exige exclusão e agendamento vencido. `exports.cleanup` só esquece a chave de um ZIP vencido depois que o armazenamento confirmar a remoção. As condições do expurgo manual do arquivo ficam em [descontinuados](descontinuados.md).
- **Configurações globais:** o Super Admin filtra as chaves por área e exige permissão de escrita para salvar. Listas de IPs de segurança e de notificações de cobrança aceitam endereços e prefixos válidos da respectiva família IP.
- **Armazenamento, e-mail, buscas judiciais e índices:** em Super Admin › Integrações.

## Revisões por IA e verificações

O executor de revisões e o contêiner de verificações sobem com o perfil `review` do Compose:

```bash
docker compose --profile review up -d --build
```

- `reviewer`: `php artisan orvya:reviews-worker`, com o código da própria imagem, a raiz do repositório em
  `/workspace`, o Claude Code (opcional, `INSTALL_CLAUDE_CODE`) e o Codex CLI (opcional, `INSTALL_CODEX`, versão em
  `CODEX_VERSION`). Atende a fila de revisões (`ModuleReview`), as operações de Git e as tarefas pedidas no painel
  (`AdminTask`, inclusive o login e o teste da assinatura do ChatGPT) e publica o próprio sinal de vida, com as versões
  das duas linhas de comando.
- `review-checks`: roda `scripts/checks.sh` por nome fixo, sem o repositório montado e sem os segredos da aplicação,
  com `checks-postgres`, `checks-redis`, `checks-minio` e `checks-mailpit` numa rede sem saída externa.

Detalhes e proteções: [revisões](revisoes/README.md).

## CI

`.github/workflows/ci.yml` roda nos pull requests e nos pushes os mesmos comandos de `scripts/checks.sh` (estilo,
análise estática e testes do backend com PostgreSQL e RLS, Redis e MinIO; tipos, lint, testes e build do frontend;
serviços Node; tipos dos testes de ponta a ponta) e os testes de ponta a ponta do Super Admin com a aplicação no ar.
Nenhuma etapa chama a Anthropic, a OpenAI, o Asaas, a Efí ou outro serviço pago.
