# Operação

Os agentes de publicação e de configuração do servidor usam pedidos e respostas em `storage/host-bridge`. O systemd executa `scripts/deploy-agent.sh` e `scripts/host-agent.sh`. No servidor, instale as unidades com `sudo scripts/install-host-agents.sh`. Consulte [Super Admin › Operação](superadmin.md#operação).

## Serviços e configurações

- **Saúde:** `GET /healthz`, `/livez`, `/readyz` (módulo Health) e os healthchecks do Compose.
- **Filas e agendamentos:** `JobsService` (Redis + Horizon, filas `orvya`, `orvya-support`, `orvya-long` e `orvya-ai`; ver [arquitetura](../arquitetura.md#filas)) e o despachante de crons; as tarefas com falha aparecem
  nas pendências do Painel, com o reenfileiramento (`POST /superadmin/system/queues/{nome}/retry-failed`, até 1.000
  por vez). A contagem do Painel e o reenfileiramento percorrem os registros em lotes, sem carregar todas as falhas
  retidas (até 7 dias, com os dados de cada job): antes, a lista inteira chegava a centenas de MB (15/11/2026).
- **Seleção de banco:** `DatabaseControl::loadSelection()` continua em `bootstrap/app.php`, com `DatabaseRuntime`, o
  middleware `DatabaseMaintenance` e as barreiras em `PgConnection` e `JobsService`. O banco efetivamente selecionado
  em `DATABASE_CONTROL_DIR` vale na inicialização, nos workers e no agendador; o `phpunit.xml` aponta essa pasta para
  uma área de teste, e a suíte roda sempre no `orvya_test`. Só a administração pela tela saiu.
  Sem credenciais `owner` na seleção, comandos que exigem esse papel não podem usar o banco do ambiente. Se o cadastro se tornar ilegível ou desaparecer depois de ser visto pelo processo, o worker não reserva novos jobs, consultas (inclusive `owner`) ficam bloqueadas e `/readyz` não declara prontidão.
- **Ocorrências e reprocessamento:** para crons de minuto, a última ocorrência devida (horário de Brasília), seu registro e a entrada na fila são confirmados juntos no Redis. Manutenção de banco ou inconsistência no tipo das chaves da fila não consome o cursor. Um cron novo não dispara retroativos. Uma falha reenfileirada mantém o usuário, o escritório e a fila do job original, não os da sessão do operador. A renovação da reserva do job em execução tenta reconectar em caso de falha transitória, sem recriar uma reserva já removida.
- **Retenção:** `retention.purge` valida os prazos antes de apagar, compara os limites em UTC e usa lotes de linhas não bloqueadas. O expurgo de escritório exige exclusão e agendamento vencido, não antecipa agendamentos e aguarda exportações enfileiradas ou em execução. Não se aceitam novos pedidos após o vencimento do expurgo. Na exclusão imediata sem dispensa expressa, o ZIP recente tem de estar disponível para download antes da confirmação. `exports.cleanup` só esquece a chave de um ZIP vencido depois que o armazenamento confirmar a remoção. As condições do expurgo manual do arquivo ficam em [descontinuados](descontinuados.md).
- **Configurações globais:** o Super Admin filtra as chaves por área e exige permissão de escrita para salvar. Listas de IPs de segurança e de notificações de cobrança aceitam endereços e prefixos válidos da respectiva família IP. SMTP tem o mesmo esquema nas rotas de configuração e de integração; alterar o plano gratuito após a avaliação exige escrita na área Comercial, inclusive pela configuração de cadastro.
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
