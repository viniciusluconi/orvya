# Módulo de operação (ops)

Origem: `orvya-main/apps/api/src/modules/ops` (NestJS) e `packages/shared/src/schemas/ops.ts`. Destino: `backend/app/Modules/Ops`
e, para o WebSocket/SSH do terminal, `services/engine/src/modules/terminal`.

## Arquivos

| Original | Novo |
| --- | --- |
| `ops.module.ts` | `Ops/OpsModule.php` (singletons, job, crons, hook `stack.version`, padrões após `orvya:setup`) |
| `ops.controller.ts`, `docker.controller.ts`, `cli.controller.ts` | `OpsController.php`, `OpsDockerController.php`, `OpsCliController.php`, `routes.php` |
| `agent-client.ts` | `AgentClient.php` (HMAC-SHA256, `canonicalPath`, mapeamento de erros) |
| `servers.service.ts`, `host.service.ts`, `operations.service.ts` | `OpsServersService.php`, `OpsHostService.php`, `OpsOperationsService.php` |
| `docker.service.ts` | `OpsDockerService.php` (YAML com `symfony/yaml`) |
| `metrics.service.ts` | `OpsMetricsService.php` |
| `alerts.service.ts`, `integrity-metrics.ts` | `OpsAlertsService.php`, `IntegrityMetrics.php` |
| `httpchecks.service.ts` | `OpsHttpChecksService.php` + `OpsNetProbe.php` (DNS e certificado, substituível nos testes) |
| `defaults.service.ts` | `OpsDefaultsService.php` |
| `sse.ts` | `Sse.php` |
| `cli.service.ts` (abas, ticket, imagens) | `OpsCliService.php` |
| `cli.service.ts` (WebSocket, SSH) | `services/engine/src/modules/terminal/terminal.ts`, `src/routes/terminal.ts`, `src/core/network.ts` |
| `schemas/ops.ts` (zod + DockerSpec gerado) | `Schemas.php`, `DockerSpec.php` |

Jobs com os nomes e padrões do original: `ops.operation.execute`; crons `ops.operations.reconcile` (`* * * * *`),
`ops.metrics.pull` (`* * * * *`), `ops.metrics.rollup` (`*/5 * * * *`), `ops.metrics.prune` (`45 4 * * *`),
`ops.alerts.eval` (`* * * * *`), `ops.httpchecks.run` (`*/30 * * * * *`, a cada 30 s por `routes/console.php`).

## Rotas

As 74 rotas de `superadmin/ops` do inventário. Conferência automática (`php artisan orvya:routes` comparado com
`docs/inventario/rotas.json`): 74 de 74 presentes, **0 divergências** em método, caminho, status, `platform`,
`platformAreas` e demais flags. `/api/v1/superadmin/ops/cli/socket` não é rota do Laravel: o nginx a envia ao engine.

## Critérios de conclusão

- Mesmo JSON, códigos e mensagens do original; chamadas ao agente assinadas com o ator e o `operationId`.
- Recursos protegidos, confirmação reforçada, idempotência, auditoria de início e de resultado, uma única conclusão por operação.
- SSRF das checagens: IP literal interno recusado; nome resolvido e **todos** os endereços conferidos com
  `Network::isInternalAddress`; a conexão usa exatamente os endereços conferidos (`CURLOPT_RESOLVE`); cada redirecionamento passa
  pela mesma barreira; host de `APP_URL` e `OPS_HTTPCHECK_ALLOWED_HOSTS` liberados; nome que não resolve falha fechado.
- SSE no pool `sse`: `StreamedResponse`, conexões de banco desconectadas antes do laço e após cada revalidação (15 s, mesma
  regra de `canPlatformStream`), fim em `connection_aborted`, 30 min no máximo, 5 streams por usuário.
- Terminal: abas e tickets no Laravel; ticket no Redis (`ops:cli:ticket:<hex>`, 30 s) com o prefixo que o engine usa em
  `REDIS_KEY_PREFIX`; upgrade, sessão e SSH no engine; sem `CLI_SSH_CONFIG` o terminal fica desativado (503 `CLI_NOT_CONFIGURED`).

## Testes executados (resultado real)

| Arquivo | Resultado |
| --- | --- |
| `backend/tests/Feature/OpsTest.php` (ops.api.test.ts, ops-reliability, agent-client, integrity-metrics) | 22 passaram, 187 asserções |
| `backend/tests/Feature/OpsHttpChecksTest.php` (httpchecks.service.test.ts, ops-httpchecks.api.test.ts) | 10 passaram, 48 asserções |
| `backend/tests/Feature/OpsCliTest.php` (cli.api.test.ts parte HTTP, cli.service.test.ts) | 11 passaram, 73 asserções |
| `backend/tests/Feature/OpsSseTest.php` (sse.test.ts, limite de streams) | 8 passaram, 41 asserções |
| `services/engine/src/modules/terminal/terminal.test.ts` (vitest no estágio `build` da imagem) | 5 passaram |
| `tsc --noEmit` do engine | sem erros |
| Imagem `engine` reconstruída e recriada | `/health` 200 (`healthy`); `/v1/terminal/status` 503 `CLI_NOT_CONFIGURED`; upgrade pelo nginx com origem externa ou ticket inexistente: 403 |

Sem ops-agent real nem rede externa: agente, engine e webhooks com `Http::fake()`; DNS e TLS por `OpsNetProbe` falso. Os
resultados esperados dos casos de paridade do validador Docker foram obtidos executando o `DockerSpec` TypeScript do shared.

## Divergências e observações

- **Acompanhamento de operações**: o original consulta o agente com `setTimeout` em memória; aqui o job `ops.operation.execute`
  reagenda a si mesmo a cada 2 s (até ~1 h) e o cron `reconcile` cobre o resto. No original o job era registrado mas não usado.
  Hooks `onSuccess` passados em memória só valem no mesmo processo (nenhum chamador os usa; o hook nomeado `stack.version` vale sempre).
- **Estado entre processos** (PHP-FPM e workers): vagas de stream num conjunto do Redis (o original contava por processo);
  histórico de `container_restarts` no cache (12 min); trava de `ops.httpchecks.run` com `Cache::lock` (o original tinha uma
  flag por processo). As checagens vencidas rodam em sequência, não 4 em paralelo.
- **Checagens HTTP**: a latência inclui o download do corpo (o original encerrava após os cabeçalhos); a palavra-chave procura nos
  primeiros 64 KB, como antes. URLs com barra invertida, espaço ou caracteres de controle são recusadas; IPv4 em forma numérica
  antiga é normalizado antes da conferência. Host sem resolução registra `Falha de conexão: não foi possível resolver o host`.
- **SSE**: sem dados do agente por 15 s, envia o comentário `: keepalive`, necessário para o PHP perceber a desconexão.
- **YAML**: `symfony/yaml` sem tags customizadas, objetos PHP ou chaves duplicadas; aliases limitados por 20.000 nós expandidos
  (o original: `maxAliasCount: 100`). Mensagens de erro do leitor diferem do pacote `yaml`; datas sem aspas viram inteiro
  (timestamp) no Symfony, enquanto o YAML 1.2 original as mantém como texto.
- **Terminal**: os comandos remotos (fechar aba, imagens, versão do app) passam por `POST /v1/terminal/exec` do engine, que só
  aceita os comandos fixos dos helpers. `Cache-Control` da prévia sai como `no-store, private` (normalização do Symfony).
- Servidor primário e padrões de alertas/checagens são criados ao fim de `orvya:setup` (o original fazia ao subir a API) e,
  sob demanda, nas rotas e na coleta.
- Observação, sem correção: notificações por webhook não passam pela proteção SSRF (igual ao original).

## Pendências

- **Terminal SSH sem teste de ponta a ponta.** *Comportamento atual:* abrir shell, redimensionar, limite de conexões, revogação durante a sessão e chave do host divergente exigem servidor SSH; os testes do engine cobrem a recusa do upgrade, a configuração ausente, a allowlist de comandos, as mensagens e o IP do cliente. *Risco:* médio (só aparece quando o terminal é ativado). *Próximo passo:* teste com um contêiner `openssh-server` descartável.
- **Terminal desativado por padrão.** *Comportamento atual:* falta montar `connection.json` e a chave privada no `engine` (`CLI_SSH_CONFIG` já aponta para `/run/orvya-cli/connection.json`). *Risco:* nenhum enquanto desativado. *Próximo passo:* documentar a montagem no README quando o terminal for usado.
- **Agente de operações ausente no ambiente local.** *Comportamento atual:* as telas `/superadmin/ops*` respondem 503 `AGENT_NOT_CONFIGURED` (conferido na varredura de telas de 10/11/2026), sem erro interno. *Risco:* nenhum. *Próximo passo:* nenhum, salvo ao instalar o agente.
- **`signature_expiry` com o serviço PAdES real** não testado (sem o serviço, a regra fica ativa por falha de medição, como no original). *Próximo passo:* testar com o PAdES e um certificado de teste.
