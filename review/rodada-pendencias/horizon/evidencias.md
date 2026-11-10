# Evidências dos defeitos do Horizon (10/11/2026)

Coletadas na pilha local (`docker compose`, imagem do backend sobre Ubuntu 25.10, PHP 8.4, phpredis 6.2.0), antes das correções.

## 1a. `read error on connection to redis:6379`

Log do Horizon, um erro a cada ~9 s com os workers ociosos:

```
[2026-11-10 13:20:09] local.ERROR: read error on connection to redis:6379 {"exception":"[object] (RedisException(code: 0): ...
[2026-11-10 13:20:18] local.ERROR: read error on connection to redis:6379 ...
[2026-11-10 13:20:27] local.ERROR: read error on connection to redis:6379 ...
#0 .../Illuminate/Redis/Connections/Connection.php(124): Redis->blPop()
#3 .../Illuminate/Queue/RedisQueue.php(603): Illuminate\Redis\Connections\PhpRedisConnection->blpop()
#6 .../Illuminate/Queue/Worker.php(485): Laravel\Horizon\RedisQueue->pop()
```

Reproduzido no teste `Revisao/FilaRedisTest` (antes da correção): `pop()` numa fila vazia com `block_for` 5 e `read_timeout` 5
lança `RedisException: read error on connection to redis:6379` depois de 5,03 s.

## 1b. `calculations.indices.tick` interrompido

Log temporário (não versionado) no handler de `CalculationIndicesService::whileWorkerRuns`, com `$info` do `pcntl_signal`:

```
13:30:03 DIAG sinal {"signo":15,"info":{"signo":15,"errno":0,"code":0},"self":303,"ppid":14}
13:31:04 DIAG sinal {"signo":15,...,"self":339,"ppid":14}
13:32:04 DIAG sinal {"signo":15,...,"self":381,"ppid":14}
13:33:04 DIAG sinal {"signo":15,...,"self":417,"ppid":14}
13:34:04 DIAG sinal {"signo":15,...,"self":453,"ppid":14}
```

`code 0` é `SI_USER` (enviado por `kill()`); o PHP não expõe o PID de origem para SIGTERM. O PID 14 (pai) é:

```
14  /usr/bin/php8.4 artisan horizon:supervisor ...:orvya redis --workers-name=default --balance=false --max-processes=4 --min-processes=1 ...
```

`strace -tt -e trace=kill -p 14` no supervisor, no mesmo período (sondas `kill(pid, 0)` omitidas):

```
13:29:03.785702 kill(254, SIGTERM)      = 0
13:30:03.952959 kill(303, SIGTERM)      = 0
13:31:04.137435 kill(339, SIGTERM)      = 0
13:32:04.310996 kill(381, SIGTERM)      = 0
13:33:04.483789 kill(417, SIGTERM)      = 0
```

Cada SIGTERM do supervisor caiu no worker que rodava o tick, ~3 s (o `balanceCooldown`) depois da rajada de crons do minuto:

```
13:31:00 calculations.indices.tick ...................... RUNNING
13:31:04 calculations.indices.tick ...................... 3s FAIL
13:31:04 Worker STOPPED Interrupted
```

Origem no Horizon: `AutoScaler::numberOfWorkersPerQueue`, ramo sem balanceamento (`balance` diferente de `simple`/`auto`):
`min(maxProcesses, max(minProcesses, prontos))`. Com a fila vazia (o tick reservado não conta como pronto), o alvo cai para
`minProcesses` = 1 e `ProcessPool::scaleDown` termina os processos mais antigos.

## Depois das correções

Horizon reiniciado às 13:38:55 com o pool fixo (4 workers) e `block_for` 3; `backfillRetry` zerado para forçar a rodada longa:

```
13:39:00 calculations.indices.tick ...................... RUNNING
13:39:40 calculations.indices.tick ..................... 40s DONE      <- backfill completo (SELIC sem rede: timeout de 40 s)
13:40:00 calculations.indices.tick ................. 29.66ms DONE
...
13:44:02 calculations.indices.tick ................. 23.49ms FAIL     <- INDEX_SYNC_BUSY: o tick das 13:43 ainda rodava (trava esperada)
13:44:21 calculations.indices.tick .................. 1m 20s DONE
```

Nenhum `read error` nem `Worker interrompido` depois do reinício; os quatro workers continuaram com o mesmo PID.

Janela completa de 13:38:55 a 13:51:55: 12 ticks DONE, 1 FAIL (`INDEX_SYNC_BUSY` acima), 0 `read error`, 0 `Worker interrompido`, nenhum worker reiniciado (PIDs 39 a 42 vivos desde o reinício).
