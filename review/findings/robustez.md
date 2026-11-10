# Revisão de ROBUSTEZ, JOBS E ERROS SILENCIOSOS (prefixo `ROB`)

Revisor: robustez. Situação: concluída nesta rodada.

## 1. Escopo coberto e não verificado

Coberto até aqui:
- `catch (\Throwable|\Exception)` em `backend/app`: 283 ocorrências, 233 sem `throw` no bloco (lista gerada por grep/awk). Revisados os de Core, Subscription, Signatures, Documents, Financial, Monitors, Matters, Office, Superadmin/UsersAdmin, Calculations. Quase todos espelham `Promise.allSettled`/`.catch(log)` do original ou são limpeza pós-falha que relança o erro principal. Nenhum caso de "engole e devolve 200 sem efeito" divergente do original foi encontrado.
- Transações: script `review/robustez/tx_scan.py` procura `catch`, `publish`, `enqueue`, e-mail, storage e cookies dentro de closures de `Db::tx`/`Db::adminTx`/`->transaction(`. Só 9 ocorrências, todas no padrão correto (e-mail `persist` dentro da transação e `enqueuePersisted` em `afterCommit`; cookie de sessão escrito depois do commit em `AuthService::activateInvite`).
- `catch` engolindo erro de SQL dentro de transação (deixaria a transação abortada, `25P02`): nenhum caso encontrado nos pontos revisados (`syncMonitoringQuota`, `UsersAdminService::grant`, `withLock` ficam fora de transação).
- Locks: comparação de `FOR UPDATE`/`pg_advisory_xact_lock` por arquivo, TS (84 em 36 arquivos) × PHP (72 em 27 arquivos). Diferenças em análise: Monitors (15 × 9), SearchApi (court-data/publication-capture/search-api.service: 4 × 0), Superadmin AppRelease/PlatformConfig/UsersAdmin.
- Idempotência (`RequestIntent`): PHP × TS linha a linha (mesmo lock consultivo dentro de `Db::tx`, mesma identidade e conferência). Prova no demo com 5 POST paralelos e a mesma `Idempotency-Key`: OK (ver §2, "Verificado sem defeito").
- Contexto de jobs: `Ctx::run` restaura o contexto anterior em `finally`; `PgConnection::applyTenantContext` reaplica `app.tenant_id` sempre que o tenant do contexto muda e zera o cache em rollback, erro de commit e reconexão. Não achei vazamento de escritório entre jobs no mesmo worker do Horizon. Não há pgbouncer (o `set_config` de sessão é seguro).
- Datas: `Core/Shared/Dates.php` × `packages/shared/src/dates.ts` equivalentes. Busca por mutação de `Carbon` sem `copy()` (`review/robustez/carbon_mut.sh`) encontrou só usos seguros (`Carbon::instance(...)->copy()`, mock).
- Dinheiro: `Core/Shared/Money.php` × `money.ts`, e os schemas de valor (`Common::money`, `Financial\Schemas::fMoney/fSignedMoney`, `Billing\Schemas`).
- Paginação: `Core/Support/Pagination.php` × `core/pagination.ts`; testes no demo com `limit` negativo, texto, enorme e cursor adulterado.
- `ExceptionRenderer` × `exception.filter.ts`; nginx `orvya_safe` (tokens de URL mascarados).
- Jobs: `JobsService`/`HandlerJob`/`routes/console.php` × `jobs.service.ts`; `financial.recurring` e `mail.sweep`/`mail.send` comparados linha a linha.

- SSE: revogação de sessão durante o stream, entrega de eventos publicados e capacidade do pool `app:9001` (ROB-03).
- Locks: `review/robustez/lock_ctx.py` confere se cada chamada de `lockRow`, `advisoryLock`, `reconcileMonitoring`, `activateMonitoring`, `deactivateMonitoring`, `lockSearch`, `lockPlanReferences` e do lock de release roda dentro de `Db::tx`/`Db::adminTx` da mesma conexão. Todas rodam. Os 15 locks do Monitors original existem no PHP (helpers `lockRow`/`advisoryLock`). Os locks do SearchApi original vivem no serviço `engine` (o PHP só chama `POST /v1/court/jobs/*`). Cupom (`redeemedCount` com condição na mesma instrução), cota de armazenamento (`reserveStorage` condicional), contador mensal (`ON CONFLICT … + EXCLUDED`) e numeração de fatura (`nextInvoiceNumber` com `RETURNING`) são atômicos.
- Efeitos externos indiretos dentro de transação (`alerts->notify`, `mail->send`, `storage->put/remove`, `->enqueue`, `lifecycle->notify*`): só `lifecycle->notifyTenantAdmins`, sempre com `NotificationTransaction`/`afterCommit` e `flush` depois do commit.
- N+1: `GET /contacts?limit=100` faz 9 consultas com 3 e com 30 contatos (teste PHPUnit).

Não verificado (e por quê):
- Exportações sem limite (`contacts/export`, `matters/export`): não comparadas por falta de tempo.
- Handlers de cron além de `financial.recurring` e `mail.sweep`/`mail.send`: os demais (dunning, trial, applyScheduled, alerts, bills.overdue) foram lidos só no tratamento de erro e transação, não regra a regra.
- Job interrompido no meio (worker morto): exigiria matar o Horizon, o que as regras proíbem (ver §4).
- Observação de ambiente: os jars de `review/.jars/<email>.txt` são **compartilhados** entre revisores; um `login` de outro revisor sobrescreve o jar e a sessão "some". Usei jars próprios no scratchpad (`review/robustez/rlogin.sh`).
- O login no demo é limitado por IP (10 a cada 5 min, compartilhado por todos os revisores em 127.0.0.1); foi preciso esperar a janela.

## 2. Problemas

### ROB-01 — Valor monetário enviado como número é arredondado diferente do original (e aceita `1e21`) — **baixa**

- Módulo: schemas compartilhados de dinheiro. PHP: `backend/app/Core/Shared/Schemas/Common.php:62-64` (`money`), `backend/app/Modules/Financial/Schemas.php:70-72` (`fMoney`) e `:83-86` (`fSignedMoney`), `backend/app/Modules/Billing/Schemas.php:50`. TS: `packages/shared/src/schemas/common.ts:20-23`, `financial.ts:28-36`, `billing.ts:19`.
- O que acontece: quando o JSON traz o valor como **número**, o PHP usa `number_format((float) $v, 2)`, que arredonda o decimal "visto" (com pré-arredondamento). O original usa `v.toFixed(2)`, que arredonda o binário exato. Resultado: valores com 3 casas gravam um centavo a mais no PHP. Além disso, `1e21` vira `"1000000000000000000000.00"`, passa na regex e estoura `Decimal(14,2)` no banco (500 `INTERNAL`); no original `toFixed` devolve `"1e+21"`, a regex recusa e a resposta é 422 `Valor inválido`. `-0.001` vira `"0.00"` no PHP e `"-0.00"` no original.
- Evidência (determinística):
  ```
  docker compose exec -T app php -r 'foreach([1.005,2.675,1.015,0.285,1.255,1e21,-0.001] as $v) echo $v," => ",number_format($v,2,".",""),"\n";'
  1.005 => 1.01 | 2.675 => 2.68 | 1.015 => 1.02 | 0.285 => 0.29 | 1.255 => 1.26 | 1e21 => 1000000000000000000000.00 | -0.001 => 0.00
  node -e '…v.toFixed(2)…'
  1.005 => 1.00 | 2.675 => 2.67 | 1.015 => 1.01 | 0.285 => 0.28 | 1.255 => 1.25 | 1e21 => 1e+21 | -0.001 => -0.00
  ```
- Impacto: a SPA envia valores como string (não achei envio numérico em `frontend/apps/web/src`), então afeta integrações/API e valores digitados com 3 casas por clientes que mandam número. Diferença de 1 centavo em lançamentos, honorários e saldos iniciais.
- Correção sugerida: um `Js::toFixed(float, 2)` que reproduza `Number.prototype.toFixed` (por exemplo, `sprintf('%.2f')`, que usa o binário exato e dá `1.00`/`2.67`; para `abs >= 1e21`, devolver a notação exponencial do JS para a regex recusar) usado nos quatro schemas. Risco: baixo; só muda entradas numéricas.

### ROB-03 — O pool SSE atende só 4 a 12 streams simultâneos; os demais ficam pendurados sem resposta — **alta**

- Módulo: tempo real (`GET /api/v1/events/stream`, `backend/app/Modules/Alerts/EventStream.php`), infraestrutura `infra/php/sse.conf` (`[sse]`, `pm = ondemand`, `pm.max_children = 16`), `infra/nginx/default*.conf:58-65` (`app:9001`, `fastcgi_read_timeout 1h`). Original: `apps/api/src/modules/alerts/alerts.controller.ts:218-257` (stream no event loop do Node, sem teto por processo).
- O que acontece: cada stream ocupa um processo PHP-FPM durante toda a conexão (até 1 h). Com 10 conexões simultâneas e o pool ocioso, só 4 a 8 recebem `event: ready`. As outras ficam na fila de `accept` do socket 9001 sem nenhum byte por pelo menos 70 s: o FPM não abre os 16 filhos configurados. No `/proc/net/tcp` do container `app`, o socket LISTEN tinha `rx_queue=5` com 11 conexões ESTABELECIDAS do nginx. Depois que o cliente desconecta, o processo ainda leva 30 a 60 s para liberar a vaga. Como a conexão fica aberta sem resposta, o `EventSource` do navegador não dá erro nem tenta reconectar: a aba simplesmente não recebe alertas. No HTTP/1.1, essa conexão presa ainda consome uma das ~6 conexões por origem do navegador. O mesmo pool atende os streams de logs do Ops. No original não existe esse limite.
- Deveria: todo usuário com a SPA aberta recebe `ready` e os eventos (o tempo real é por usuário e por aba).
- Evidência:
  ```
  bash review/robustez/sse_capacity.sh <jar-coordenador> 10 70   # pool ocioso (aguardado até 1 processo sse)
  stream 1..4: ready (1º byte ~0,3 s) | stream 5..10: SEM_READY http=000 1º byte=0 s
  streams com ready: 4/10 em 70s
  # outras rodadas: 7/10 em 20 s; 8/18 em 15 s; 7/18 em 30 s
  # durante o teste: php-fpm -tt mostra [sse] pm=ondemand max_children=16; ps mostra 8 processos "pool sse" para 11 conexões;
  # nginx registra 499 nas conexões que nunca receberam resposta.
  ```
- Correção sugerida: tirar o SSE do modelo "um processo por conexão". Opções: relay assíncrono (Node/Go, ou Laravel Reverb/Swoole) assinando o Redis; ou, no mínimo, `pm = static` com `pm.max_children` dimensionado para o pico de abas, aceitando o custo de memória, e um limite explícito que devolva 503 com `Retry-After` em vez de pendurar a conexão. Depois de ajustar, reexecutar `sse_capacity.sh` com N acima do limite. Risco: médio (infraestrutura e memória). O comportamento funcional do stream não muda.

### ROB-04 — Atividade com `startAt`/`endAt` inválido devolve 500 em vez de 422 — **média**

- Módulo: Atividades. PHP: `backend/app/Core/Shared/Schemas/Activities.php:153` (`Carbon::parse($a['endAt'])->lt(Carbon::parse($a['startAt']))` dentro do `superRefine`). O mesmo padrão está em `backend/app/Modules/Coupons/Schemas.php:53` (`validFrom`/`validUntil`), conferido só no código. TS: `packages/shared/src/schemas/activities.ts:111` (`new Date(a.endAt) < new Date(a.startAt)`).
- O que acontece: no Zod 4 a falha de formato do campo é "continuável", então o `superRefine` do objeto roda mesmo com `startAt` inválido. No original, `new Date('abc')` dá `Invalid Date`, a comparação é `false` e a resposta é 422 com o erro do campo. No PHP, `Carbon::parse('abc')` lança `InvalidFormatException`, e o resultado é 500 `INTERNAL` com stack no log. Afeta `POST /activities` e o `PUT`, que revalida pelo mesmo `validateActivityByType`, além de datas impossíveis como `2026-13-45T10:00:00Z`.
- Evidência:
  ```
  req POST /activities '{"type":"EVENT","title":"REV-ROB data invalida","startAt":"abc","endAt":"2026-11-10T10:00:00Z"}'
  → {"error":{"code":"INTERNAL",...}} HTTP 500
  req POST /activities '{"type":"EVENT",...,"startAt":"2026-11-10T09:00:00Z","endAt":"2026-13-45T10:00:00Z"}' → HTTP 500
  log: local.ERROR: Could not parse 'abc' … #1 app/Core/Shared/Schemas/Activities.php(153): Carbon\Carbon::parse('abc')
  ```
- Correção sugerida: comparar só quando os dois valores são datas válidas (por exemplo, `try { … } catch (InvalidFormatException) {}`, ou checar `Carbon::canBeCreatedFromFormat`/regex ISO antes), reproduzindo o `false` do `Invalid Date`. Aplicar o mesmo em `Coupons/Schemas.php:53`. Risco: baixo.

### ROB-05 — Stack traces no log incluem os valores dos argumentos (até 15 caracteres), o que pode registrar senhas e tokens — **baixa**

- Módulo: infraestrutura PHP (`infra/php/php.ini` não define `zend.exception_ignore_args`; no container o valor é `Off` e `zend.exception_string_param_max_len=15`). O `Log::error($e)` do `ExceptionRenderer.php:86` grava o trace com argumentos. No original, `exception.filter.ts:64` registra `exception.stack` do V8, que não traz argumentos.
- O que acontece: qualquer 500 inesperado dentro de funções que recebem segredos em string, como `AuthService::login(Request, $email, $password, …)`, `acceptInvite(…, $token, $name, $password, …)` e `resetPassword(…, $token, $password)`, grava no log os 15 primeiros caracteres da senha ou do token. O `orvya_safe` do nginx cuida só das URLs.
- Evidência (mecanismo): o log do ROB-04 mostra o argumento cru (`Carbon\Carbon::parse('abc')`, `Carbon::parse('amanha')`); `docker compose exec -T app php -r 'var_dump(ini_get("zend.exception_ignore_args"));'` → `"0"`. Não provoquei um 500 no login de propósito.
- Correção sugerida: `zend.exception_ignore_args = On` em `infra/php/php.ini`, ou usar `#[\SensitiveParameter]` nos parâmetros de senha e token. Risco: nenhum funcional; só reduz o detalhe dos traces.

### ROB-02 — Mensagens de validação de faixa e tipo saem em inglês — **baixa (defeito herdado)**

- Módulo: validação (`backend/app/Core/Validation/Messages.php:49` reproduz as mensagens padrão do Zod 4).
- O que acontece: `GET /contacts?limit=-1` → 422 com `"Too small: expected number to be >=1"`; `?limit=abc` → `"Invalid input: expected number…"`; `?limit=100000` → `"Too big: …"`. O mesmo vale para `activities`, `financial/entries`, `documents`, `publications` e `alerts`. O original não configura locale do Zod (`z.config` ausente em `apps/api/src` e `packages/shared/src`), então tem o mesmo defeito. O briefing pede mensagens em PT-BR.
- Evidência: `req GET "/contacts?limit=-1"` → `HTTP 422 … 'message': 'Too small: expected nu…'` (script do §6).
- Correção sugerida: traduzir as mensagens padrão em `Messages.php` (e, no original, `z.config(z.locales.pt())`). Risco: testes que comparam o texto exato.

## 3. Divergências de contrato

| rota | campo | original/frontend | Laravel |
|---|---|---|---|
| POST/PUT com `money` numérico (`financial/*`, `billing/*`, contatos etc.) | valor com 3 casas (ex.: `1.005`) | `"1.00"` (`toFixed`) | `"1.01"` (`number_format`) |
| idem | valor `1e21` | 422 `VALIDATION_ERROR` "Valor inválido" | 500 `INTERNAL` (estouro de `Decimal(14,2)`) |
| POST/PUT `/activities` | `startAt`/`endAt` inválidos | 422 (erro de campo) | 500 `INTERNAL` (ROB-04) |
| SSE `events/stream` | `data.at` | ISO com milissegundos (`toISOString()`) | sempre `.000Z` (`gmdate('…s.v')` não tem milissegundos: `EventsService.php:18`), baixa |

## 4. Suspeitas a confirmar

- **Job interrompido fica "active" por até 1 h**: o BullMQ devolve à fila um job travado (worker morto) em cerca de 30 s (stall check). No Laravel, com `retry_after = 3600` (`config/queue.php:13`, obrigatório porque o `timeout` do job é 1800 s), um job cujo worker foi morto (OOM, deploy, SIGKILL) só volta depois de 1 h, e o registro `jobs:<id>` fica em `state=active`. Efeitos: `requestMonitoringRound` (`MonitorsService.php:1342`) trata a coleta como em andamento e não a reagenda por 1 h; `DatabaseRuntime.php:160` e `DatabaseService.php:325` bloqueiam a troca de banco enquanto `counts()['active'] > 0`. Não provado: exigiria matar o worker do Horizon, o que as regras não permitem.
- **Cron perdido não é recuperado**: o original usa repeatable jobs do BullMQ e preserva a ocorrência vencida enquanto o worker esteve parado (`syncCrons`, comentário em `jobs.service.ts:149-170`). O Laravel `schedule:work` não executa ocorrências passadas: com o container `scheduler` fora às 23:55, `platform.metrics.snapshot` não grava o snapshot do dia; com ele fora às 01:00 ou 09:00, `financial.recurring` e `subscriptions.dunning` só rodam no dia seguinte. A maioria dos handlers é idempotente por "vencidos até agora", então o impacto principal é o snapshot diário perdido. Falta confirmar o comportamento do handler de métricas.

## 5. Dívidas de teste observadas

- Não há teste de equivalência de arredondamento `toFixed` × `number_format` nos schemas de dinheiro.
- `AlertsStreamTest` não cobre conexões simultâneas: falta um teste de capacidade do pool SSE (ROB-03).
- Falta um teste de `POST /activities` com `startAt`/`endAt` malformado esperando 422 (ROB-04), e o equivalente em cupons.

## 6. Arquivos criados

- `review/robustez/tx_scan.py`: varre closures de transação em busca de efeitos externos e `catch`.
- `review/robustez/carbon_mut.sh`: heurística de mutação de `Carbon` sem `copy()`.
- `review/robustez/rlogin.sh`: login em jar próprio (os jars de `review/.jars` são compartilhados).
- `review/robustez/sse_revoke.sh`: abre o SSE com a sessão A, revoga A pela sessão B e mostra quando o stream encerra.

- `backend/tests/Feature/Review/RobustezReviewTest.php`: (1) contexto de escritório e `app.tenant_id` entre jobs no mesmo processo, inclusive depois de job falho com transação, cron sem escritório e `runAsTenant` aninhado (**passa**); (2) N+1 na listagem de contatos (**passa**); (3) arredondamento de `money` numérico igual a `toFixed` (**falha de propósito**: prova o ROB-01). Rodar com `docker compose exec -T app php artisan test tests/Feature/Review/RobustezReviewTest.php`.
- `review/robustez/lock_ctx.py`: mostra a função e a transação que envolvem cada linha indicada.
- `review/robustez/sse_capacity.sh`: abre N streams SSE simultâneos e conta quantos recebem `ready`.

### Verificado sem defeito (registro)

- SSE × revogação: `sse_revoke.sh` abre o stream com a sessão A e a revoga em t=3 s. O `/auth/me` de A passa a dar 401 na hora, e o stream encerra em 25,15 s (na verificação de `canStream` do heartbeat), igual ao original (`alerts.controller.ts:256`, intervalo de 25 s).
- SSE × eventos: `POST /alerts/{id}/read` e `/unread` chegam ao stream como `event: alert.read` e `event: alert.updated` (o prefixo do Redis não quebra o pub/sub).
- Contexto de jobs: sem vazamento de `Ctx` nem de `app.tenant_id` entre jobs (teste PHPUnit acima).

- Idempotência de `POST /contacts`: 5 requisições paralelas com a mesma `Idempotency-Key` → 5× `201` com o mesmo id; `SELECT count(*) FROM "Contact" WHERE name='REV-ROB idem paralelo'` → `1`.
- Paginação: cursor inválido, negativo ou `1e100` → volta ao início (offset 0), como o original; `limit` fora da faixa → 422.
