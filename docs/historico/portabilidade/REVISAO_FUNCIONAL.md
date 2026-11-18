# Revisão funcional do Orvya (Laravel/PHP)

Revisão de 09–10/11/2026 do projeto `orvya-php` contra o original em Node (`/root/orvya`, lido sem alterações). O objetivo foi achar o que não funciona, funciona errado ou quebra o contrato. Nenhum código do app foi alterado (fases 1 a 6); as correções da fase 7 dependem de aprovação.

**Como foi feita.** Rotas e jobs foram comparados por script com o inventário original. Os schemas Zod originais (zod 4.6.7 do lockfile) rodaram lado a lado com os schemas PHP em cerca de 194 mil casos de borda, cobrindo 240 schemas. As requisições foram reais, contra o demo (`127.0.0.1:8088`), com as contas fictícias, conferidas no banco (SELECT) e no Mailpit. Houve ainda testes PHPUnit novos em `backend/tests/Feature/Review/` e leitura do código lado a lado (PHP × TS). Cada problema diz se foi **comprovado** (comando, teste ou saída) ou só **lido no código**.

Os artefatos de cada área estão em `review/` (relatórios detalhados em `review/findings/*.md`).

> **Atualização (10/11/2026, noite):** comportamentos críticos que não tinham teste (concorrência real, troca de banco de ponta a ponta e outros) estão cobertos na [seção 14](#14-comportamentos-críticos-sem-teste-10112026-noite); apareceu e foi corrigido um defeito do porte, a troca com cópia que nunca terminava.
>
> **Atualização (10/11/2026, noite):** as correções da §10.7 foram aprovadas e aplicadas, uma por commit, cada uma com teste que falhava antes; resultado na [seção 11](#11-correções-aprovadas-da-107-10112026).
>
> **Atualização (10/11/2026, tarde):** pendências dos módulos, testes do original sem equivalente, verificação pela interface e análise dos defeitos herdados que esperam decisão estão na [seção 10](#10-pendências-testes-do-original-e-defeitos-herdados-10112026-tarde). Backend, relay, vitest e `tsc` verdes.
>
> **Atualização (10/11/2026, fase 7):** todas as correções foram aplicadas e testadas. Detalhes na [seção 8](#8-fase-7--correções-aplicadas). REV-019, REV-020 e REV-022 ficaram como decisões documentadas, e a revisão das correções revelou o REV-026.

---

## 1. Resumo executivo

O porte é **muito fiel**. As 753 rotas existem com a mesma autorização e o mesmo status. O isolamento entre escritórios resistiu a cerca de 150 tentativas reais, de leitura e de escrita, com IDs do outro escritório. Webhooks, idempotência e concorrência de pagamento se comportam como no original. Os fluxos principais (acesso, processos, atividades, portal, documentos e assinatura) funcionam ponta a ponta no demo.

| Gravidade | Quantidade |
| --- | ---: |
| Crítica | 0 |
| Alta | 1 |
| Média | 6 (2 herdadas do original ou de mesma natureza) |
| Baixa | 18 (4 herdadas) |
| **Total** | **25** |

### Os 10 mais graves

| ID | Grav. | Problema |
| --- | --- | --- |
| REV-001 | alta | O pool SSE (`app:9001`, `pm = ondemand`) não abre os 16 processos. Com 10 abas simultâneas, só 4 a 8 recebem alertas, e as outras ficam penduradas sem erro e sem reconectar. Além disso, 16 conexões é o teto do sistema inteiro. |
| REV-002 | média | `POST`/`PUT /activities` com `startAt`/`endAt` inválido devolve **500** em vez de 422 (`Carbon::parse` dentro do `superRefine`). O mesmo padrão aparece em cupons. |
| REV-003 | média | Multipart com campo repetido (`files`, `files`) grava só o último arquivo, sem erro. O frontend do PHP contorna com `files[]`, mas o contrato HTTP mudou. |
| REV-004 | média | A validação `url()` aceita o que o original recusa (`https://999.1.1.1`, um CPF puro que vira `https://52998224725`, `http://a b`). |
| REV-005 | média | Limites de texto contam unidades UTF-16; o Zod 4.6.7 do original e do frontend conta code points. Textos com emoji são recusados no PHP e aceitos na tela. |
| REV-006 | média | Dinheiro enviado como número JSON arredonda diferente do original (`1.005` → `1.01`; no original `1.00`), e `1e21` gera 500. |
| REV-007 | média (herdado) | Cobrança confirmada e depois recebida (cartão/Efí) fica `CONFIRMED` para sempre, e a conciliação diária a "corrige" sem nunca convergir. |
| REV-008 | baixa | Stack traces no log trazem argumentos (até 15 caracteres), e um 500 no login ou no reset registraria parte da senha ou do token. |
| REV-009 | baixa | Datas e data/hora com `\n` no final são aceitas (regex sem o modificador `D`). |
| REV-010 | baixa | `PATCH /superadmin/tenants/:id` com endereço parcial grava as chaves ausentes como `null` (núcleo `Schema::parseOptional`). |

### Estado por módulo

`funciona`: verificado sem problema relevante. `funciona com ressalvas`: verificado, com problemas listados. `não verificado`: só contrato/código, sem fluxo executado.

| Módulo | Estado | Problemas |
| --- | --- | --- |
| acquisition | funciona (contrato) | — |
| activities | funciona com ressalvas | REV-002, REV-003, REV-017 |
| alerts (tempo real) | funciona com ressalvas | REV-001, REV-025 |
| asaas | funciona com ressalvas | REV-007, REV-021, REV-022 |
| auth | funciona | REV-018 |
| billing | funciona | REV-019 (divergência intencional) |
| calculations | funciona (sem índice; com índice o demo não tem séries) | — |
| charges | funciona (contrato e gateway simulado) | — |
| consultations | funciona | — |
| contacts | funciona | — |
| coupons | funciona com ressalvas | REV-002 (variante, lida no código) |
| dashboards | funciona (números conferidos com SELECT) | — |
| documents | funciona com ressalvas | REV-003, REV-004 |
| efi | funciona com ressalvas | REV-007 |
| financial | funciona com ressalvas | REV-003, REV-006, REV-014 |
| health | funciona | — |
| ical | funciona | — |
| install | funciona (instalação concluída não permite reinstalar; instalação nova não testada) | — |
| kanban | funciona | — |
| matters | funciona | — |
| me | funciona com ressalvas | REV-013 |
| monitors | não verificado (fluxo); contrato ok | — |
| office | funciona | — |
| ops | não verificado (somente leitura de código, por segurança) | REV-001 (mesmo pool), REV-004 |
| plans | funciona com ressalvas | REV-012 |
| portal | funciona | — |
| publications | funciona | — |
| reports | funciona (contagens conferidas com SELECT) | — |
| search | funciona (isolamento entre escritórios conferido) | — |
| search-api | não verificado (depende de tribunais externos); contrato ok | — |
| signatures | funciona (selo PAdES não verificável no demo) | REV-003 |
| subscription | funciona com ressalvas | REV-020, REV-023 |
| superadmin | funciona com ressalvas | REV-010, REV-015 |
| workflows | funciona | — |
| workspace | funciona | — |
| núcleo (validação/HTTP) | funciona com ressalvas | REV-005, REV-009, REV-011, REV-016, REV-024 |

---

## 2. Linha de base (fase 1)

### Rotas

- Mapa gerado de dentro do container (`php artisan orvya:routes`, que percorre `app('router')->getRoutes()` com `RouteMeta::of`) em `review/routes.raw`, e comparado por `review/compare_routes.py` (saída `review/fase1_rotas.txt`).
- **753/753 rotas presentes**, nenhuma faltando, nenhuma sobrando.
- Nenhuma divergência de autorização (pública, `NoTenant`, portal, `AnySession`, `RequireOffice`, `RequirePlatform` e áreas, `AllowReadOnly`, `AllowImpersonationWrite`, `SkipCsrf`, `DuringInstall`).
- Nenhuma divergência de status, mesmo inferindo o padrão dos dois lados (POST 201, demais 200).
- A única rota com aparência de sombreada (`GET lawsuit-monitors/catalog` depois de `lawsuit-monitors/{id}`) está protegida por `where('id', '(?!catalog$)[^/]+')`: é falso positivo.
- `scripts/tools/coverage.mjs` diz a verdade, com três limitações:
  - compara o status só quando o original declara `@HttpCode`, o que hoje é equivalente porque os padrões coincidem;
  - não compara `bodySchema`/`querySchema`/`upload`;
  - não detecta rotas sombreadas.
- Os revisores de contrato cruzaram as rotas com schema do inventário (235 + 284) com o schema que cada método PHP usa: todas usam o schema equivalente.

### Jobs

- 46 crons e 21 handlers enfileiráveis registrados, com os mesmos nomes e padrões do original (o original tem 49 crons; os 3 restantes eram do assistente removido).
- Todo `enqueue` do original tem handler.
- O fuso é `America/Sao_Paulo`, com `onOneServer`.
- O cron de 6 campos (`ops.httpchecks.run`, `*/30 * * * * *`) é tratado com `everyThirtySeconds()`.
- Semântica comparada linha a linha em `financial.recurring`, `mail.sweep` e `mail.send`, sem divergência. Os demais handlers só foram lidos quanto a erro e transação (ver §6).

### Chamadas do frontend

- `review/frontend_calls.py` extraiu 801 chamadas `api.*` de `frontend/apps/web/src` e cruzou com as rotas: **nenhuma chamada sem rota**.
- As 5 com sufixo dinâmico (`close`/`reopen`, `read`/`unread`, `cleanup-*` e similares) e as 28 com prefixo em variável local foram resolvidas à mão; todas existem.
- `charges/carnets/:id/{due-date,settle}` não existe nem no original, e a tela bloqueia essas ações antes de chamar.
- Rotas sem uso no frontend: lista indicativa em `review/fase2_rotas_sem_uso.txt`, com muitos falsos positivos por caminhos montados dinamicamente. Todas existem no original, então não são sobra.

### Testes

| Suíte | Resultado | Observação |
| --- | --- | --- |
| Backend (`php artisan test`) | **1136 passam, 1 falha** (12.959 asserções, 460 s com o servidor carregado) | A falha é `GlobalSeederTest`, problema de ambiente já conhecido (banco não virgem). `review/baseline_backend.clean.txt` |
| Frontend (vitest, 97 arquivos) | **545 passam, 6 falham** | Detalhe em §5. Nenhuma falha vem do backend. O vitest dentro do `web-dev` é morto por falta de memória (limite de 900 MiB, exit 137); rodei num container descartável. `review/baseline_frontend.txt` |
| Frontend (`tsc --noEmit`) | sem erros | `review/baseline_tsc.txt` |
| Testes novos da revisão | `AutorizacaoReviewTest` 7/7, `WebhooksReviewTest` 6/6, `RobustezReviewTest` 2/3 | O terceiro de `RobustezReviewTest` falha de propósito: é a prova de REV-006. |

---

## 3. Problemas

### REV-001 — O pool SSE atende só parte das conexões simultâneas; as demais ficam penduradas — **alta**

- **Módulo:** alerts (tempo real) e ops (streams de log). `infra/php/sse.conf` (`[sse]`, `pm = ondemand`, `pm.max_children = 16`), `infra/nginx/default.conf:58-65` (`app:9001`, `fastcgi_read_timeout 1h`), `backend/app/Modules/Alerts/EventStream.php`. Rota `GET /api/v1/events/stream`.
- **O que acontece:**
  - Cada stream prende um processo FPM durante a conexão inteira.
  - Numa rajada de conexões (várias abas, ou o reconnect depois de um deploy), o `ondemand` não cria processos para as conexões que já estão na fila do socket. Só 4 a 8 de 10 recebem `event: ready`; as outras ficam sem nenhum byte por pelo menos 70 s. Como não há erro, o `EventSource` não reconecta e a aba simplesmente não recebe alertas.
  - Quando o cliente sai, a vaga demora 30 a 60 s para liberar.
  - Mesmo sem o defeito do `ondemand`, 16 streams é o teto do servidor inteiro, para todos os usuários e abas. No original (Node), o stream roda no event loop, sem teto por processo.
- **O que deveria acontecer:** cada aba aberta recebe `ready` e os eventos; ao saturar, a resposta deveria ser um erro explícito (503 com `Retry-After`), para o cliente tentar de novo.
- **Evidência (comprovado):**
  - `bash review/robustez/sse_capacity.sh <jar> 10 15` → `streams com ready: 7/10`; os 3 restantes ficam com `http=000` e 0 bytes. Reproduzido por mim, e pelo revisor em 4/10, 8/18 e 7/18.
  - Durante o teste, `ps` mostra 8 processos `pool sse` para 10 conexões, com `php-fpm -tt` confirmando `max_children = 16`.
  - Os 499 aparecem no nginx.
- **Correção sugerida:**
  - Mínimo: `pm = static` (ou `dynamic` com `start_servers` alto) e `max_children` dimensionado para o pico de abas, com um limite explícito que responda 503.
  - Adequado: tirar o SSE do modelo "um processo por conexão", com um relay assíncrono (Node ou Go, ou Laravel Reverb/Swoole) assinando o Redis.
  - Depois, reexecutar `sse_capacity.sh` com N acima do limite.
- **Risco da correção:** médio (memória e infraestrutura). Não muda o comportamento funcional do stream.

### REV-002 — Atividade com `startAt`/`endAt` inválido devolve 500 — **média**

- **Módulo:** activities. `backend/app/Core/Shared/Schemas/Activities.php:153` (`Carbon::parse($a['endAt'])->lt(Carbon::parse($a['startAt']))` no `superRefine`). O mesmo padrão está em `backend/app/Modules/Coupons/Schemas.php:53`, só lido no código. Rotas `POST /activities` e `PUT /activities/{id}`.
- **O que acontece:**
  - O erro de formato do campo não aborta o `superRefine`, igual no Zod.
  - No original, `new Date('abc')` dá `Invalid Date`, a comparação é falsa e a resposta é 422 com o erro do campo.
  - No PHP, `Carbon::parse('abc')` lança `InvalidFormatException`, e a resposta é 500 `INTERNAL`, com stack no log. O mesmo acontece com datas impossíveis (`2026-13-45T10:00:00Z`).
- **Evidência (comprovado, reproduzido por mim):** `req POST /activities '{"type":"EVENT","title":"REV-x","startAt":"abc","endAt":"2026-03-10T11:00:00-03:00","responsibleId":"<id>"}'` → `HTTP 500 {"error":{"code":"INTERNAL",...}}`. No log: `Could not parse 'abc' … Activities.php(153)`. Harness: 146 casos com exceção.
- **Correção sugerida:** comparar só quando as duas datas são válidas (regex ISO antes do parse, ou `try/catch` tratando como `Invalid Date`). Fazer o mesmo em `Coupons/Schemas.php:53`.
- **Risco da correção:** baixo.

### REV-003 — Multipart com o mesmo campo repetido grava só o último arquivo — **média**

- **Módulo:** núcleo HTTP. `backend/app/Core/Http/UploadFile.php:31` (`many`) e `backend/app/Modules/Documents/Files.php:201`. Rotas `POST /activities/{id}/attachments`, `/financial/entries/{id}/attachments`, `/documents`, `/signatures/upload`, `/expenses`, `/expenses/{id}/attachments`.
- **O que acontece:**
  - O PHP monta `$_FILES` mantendo só a última ocorrência de um nome sem `[]`; o multer do original recebe todos.
  - A resposta é 201 com um anexo só, e os outros somem sem erro.
  - O frontend do PHP contorna isso em `frontend/apps/web/src/lib/api.ts:124-140` (`multipartForm` renomeia campos repetidos para `nome[]`), mudança que não existe no frontend original. A tela não perde arquivos, mas integrações e scripts que seguem o contrato original perdem, sem aviso.
- **Evidência (comprovado em dois módulos):**
  - `req POST /financial/entries/<id>/attachments '' -F files=@rev-a.txt -F files=@rev-b.txt` → 201 com `["rev-b.txt"]`.
  - Com `files[]=` duas vezes, os dois entram.
  - Mesmo resultado em `/activities/{id}/attachments`.
- **Correção sugerida:** interpretar o multipart bruto nas rotas de upload (`enable_post_data_reading=Off` mais um parser), ou ao menos responder 400 quando houver campo repetido sem `[]`, contando as partes do corpo. Documentar o contrato `files[]` enquanto isso.
- **Risco da correção:** médio.

### REV-004 — `url()` aceita endereços que o original recusa — **média**

- **Módulo:** núcleo de validação. `backend/app/Core/Validation/Schema.php:675-683` (`isUrl` exige só `esquema:` e `parse_url`). O Zod usa o parser WHATWG.
- **Rotas afetadas:** `POST /documents/link`, `PUT /documents/:id`, `POST`/`PATCH /superadmin/ops/http-checks`, `/superadmin/ops/servers` (e `servers/test`), `PATCH /superadmin/tenants/:id` (`website`).
- **O que acontece:**
  - São aceitos `https://999.1.1.1`, `52998224725` (que vira `https://52998224725`, um CPF colado no campo de link), `https://exa mple.com`, `http://a b`, `https://[::1` e byte nulo. O original responde 422 "Link inválido".
  - No sentido inverso, `https:///a.com` é aceito pelo original e recusado pelo PHP.
- **Evidência (comprovado):** `req POST /documents/link '{"url":"https://999.1.1.1/contrato","description":"REV-…"}'` → **201**, e o mesmo com `"52998224725"`. Harness: 22 divergências em 40 URLs × 4 schemas (`review/contratos-plataforma/harness/out_url.txt`).
- **Correção sugerida:** validar com regras WHATWG (host obrigatório, IPv4 com octetos até 255, IPv6 entre colchetes, sem espaço nem caractere de controle), por exemplo com `league/uri` e verificações extras. Rodar o harness depois.
- **Risco da correção:** médio (atinge todos os `url()`).

### REV-005 — Limites de texto contados em UTF-16; o Zod 4.6.7 conta code points — **média**

- **Módulo:** núcleo de validação. `backend/app/Core/Support/Js.php` (`Js::length`), usado em `Core/Validation/Schema.php:647` (`checkLength`). Afeta todo `min`/`max`/`length` de texto. O próprio `GUIA_DE_PORTABILIDADE.md` §6 manda contar UTF-16, mas a versão do Zod em uso (4.6.7, travada nos lockfiles) conta code points.
- **O que acontece:** um caractere fora do BMP (emoji) conta 2 no PHP e 1 no frontend e no original. O frontend deixa passar e o backend recusa com 422. No sentido inverso, um `min` aceita no PHP o que o original recusa.
- **Evidência (comprovado):**
  - `node -e` com a cópia do zod 4.6.7: `z.string().max(16).safeParse('😀'.repeat(16)).success` → `true` (o comentário em `v4/core/checks.js:272` diz "Strings are measured in Unicode code points").
  - Demo: `req POST /task-lists '{"name":"REV-"+30 emojis}'` (34 code points, `max(60)`) → 422 "Máximo de 60 caracteres".
- **Correção sugerida:** `Js::length` passa a usar `mb_strlen($s, 'UTF-8')`, e a regra do guia é ajustada.
- **Risco da correção:** baixo.

### REV-006 — Dinheiro enviado como número JSON: arredondamento diferente e 500 com valores enormes — **média**

- **Módulo:** financial, billing, charges, subscription, plans. `Core/Shared/Schemas/Common.php:62-64` (`money`), `Modules/Financial/Schemas.php:70-86` (`fMoney`, `fSignedMoney`), `Modules/Billing/Schemas.php:50`, `Core/Shared/Money.php:51`. Todos usam `number_format((float)$v, 2)`; o original usa `v.toFixed(2)`.
- **O que acontece:**
  - `number_format` arredonda o decimal "visto", enquanto `toFixed` usa o binário exato. `1.005` grava `1.01` (original `1.00`), `2.675` grava `2.68` (original `2.67`), e `99999999999.995` grava `100000000000.00`.
  - `1e21` passa na validação e estoura `numeric(14,2)`, com 500; no original vira `"1e+21"` e cai em 422.
  - A SPA envia dinheiro como texto, então só integrações e clientes de API são afetados.
- **Evidência (comprovado):**
  - `req POST /financial/entries '{…,"value":1.005,…}'` → 201 com `"value":"1.01"`, e `SELECT value` → `1.01`; com `1e21` → 500.
  - O teste `RobustezReviewTest` (caso de dinheiro) falha de propósito.
  - Harness: 26 divergências de dado e 7 de aceitação.
- **Correção sugerida:** criar `Js::toFixed()` que reproduza `Number.prototype.toFixed` (incluindo a notação exponencial para valores a partir de `1e21`) e usá-lo nos schemas e em `Money::toFixed2`.
- **Risco da correção:** baixo; só muda entradas numéricas.

### REV-007 — Cobrança confirmada e depois recebida fica `CONFIRMED`; a conciliação "corrige" todo dia sem convergir — **média (defeito herdado)**

- **Módulo:** asaas (escopo escritório) e efi. `backend/app/Modules/Asaas/TenantAsaasService.php:926` (retorno antecipado sem gravar o novo `chargeStatus`) e `backend/app/Modules/Subscription/ReconcileService.php:256`. Original: `tenant-asaas.service.ts:666` e `reconcile.service.ts:197`, iguais. Afeta o job `asaas.reconcile.tenants` (03:30), o status nas telas de Financeiro e Faturas e o painel de Conciliação.
- **O que acontece:**
  - No cartão (`PAYMENT_CONFIRMED` → `PAYMENT_RECEIVED`) e na Efí (`identified` → `paid`), o segundo evento não atualiza o status.
  - A conciliação vê `CONFIRMED` × `RECEIVED`, injeta um evento sintético e marca `AUTO_FIXED`, o que se repete em toda execução.
  - O dinheiro não muda; o status fica errado e o ruído de conciliação é permanente.
- **Evidência (comprovado):** `WebhooksReviewTest::test_defeito_herdado_confirmado_depois_recebido_fica_confirmado_e_conciliacao_repete_todo_dia`.
- **Correção sugerida:** quando já está pago, gravar `chargeStatus` se a precedência do novo status for maior, sem repetir baixa, tarifa nem alerta.
- **Risco da correção:** baixo. O teste de concorrência existente cobre a não duplicação.

### REV-008 — Stack traces com argumentos podem gravar senha ou token no log — **baixa**

- **Módulo:** infraestrutura PHP. `zend.exception_ignore_args` está `Off` (o padrão do container), com `zend.exception_string_param_max_len=15`. `ExceptionRenderer.php:86` faz `Log::error($e)`. O original registra o stack do V8, sem argumentos.
- **O que acontece:** um 500 inesperado dentro de `AuthService::login`, `acceptInvite` ou `resetPassword` grava os 15 primeiros caracteres da senha ou do token.
- **Evidência (mecanismo comprovado):** o log de REV-002 mostra o argumento cru (`Carbon::parse('abc')`), e `ini_get("zend.exception_ignore_args")` → `"0"`. Não provoquei 500 no login.
- **Correção sugerida:** `zend.exception_ignore_args = On` em `infra/php/php.ini`, e/ou `#[\SensitiveParameter]` nos parâmetros de senha e token.
- **Risco da correção:** nenhum funcional.

### REV-009 — Datas com `\n` no final são aceitas — **baixa**

- **Módulo:** núcleo de validação. `Core/Shared/Dates.php:23` (`isValidISODate`) e `Core/Validation/Schema.php:158,792` (`datetime`, `email`): as regex não têm o modificador `D`, e em PCRE o `$` casa antes de um `\n` final. Afeta todo `isoDate`, `isoDateTime`, `datetime()` e `email()`.
- **Evidência (comprovado):**
  - `req POST /contacts '{"name":"REV-nl-birth","birthDate":"1990-01-02\n"}'` → 201.
  - `POST /workflows/preview` com `"baseDate":"2026-03-10\n"` → 200, com o `\n` ecoado na resposta.
  - `GET /activities?from=2026-03-10%0A` → 200.
  - O original responde 422 nos três casos.
- **Correção sugerida:** acrescentar `D` às regex.
- **Risco da correção:** nulo.

### REV-010 — `PATCH /superadmin/tenants/:id` com endereço parcial grava chaves `null` — **baixa**

- **Módulo:** superadmin e núcleo. `Modules/Superadmin/Schemas.php:78-81`. A causa está em `Core/Validation/Schema.php:353-368` (`parseOptional`): ele executa o schema interno com `undefined` quando o interno aceita ausência, e o `transform` devolve `null`. No Zod, o campo ausente continua ausente.
- **O que acontece:** `address: {"city":"SP"}` grava todas as chaves do endereço com `null`; o original grava `{"city":"SP"}`. A leitura é equivalente, mas o JSON gravado e a resposta diferem. Pode afetar outros `partial()` com `transform`.
- **Evidência (comprovado por harness):** `review/contratos-plataforma/harness/out2.txt`, `tenantUpdateSchema address.*`, 10 casos.
- **Correção sugerida:** em `parseOptional`, manter a ausência quando a entrada for `Undefined` e o interno não tiver `default`.
- **Risco da correção:** médio (núcleo); rodar os dois harnesses depois.

### REV-011 — Mensagens de validação diferentes do original — **baixa**

- **Módulo:** núcleo (`Core/Validation/Schema.php`, `issue()`; `Core/Validation/Messages.php`). A tela exibe `fieldErrors[].message` ao lado do campo.
- **O que acontece:**
  - O erro declarado no construtor (`Z::string('Obrigatório')`) não vale para os checks `max`, e sai "Too big: …" em vez de "Obrigatório". Exemplos: `PUT /me/profile` com `name` acima de 120, `chargeResendSchema.email`, `certificateSchema.label`.
  - Em `length(n)` sai ">=n" em vez de "exactly n" (`holidaySchema.uf`, `quoteToken`).
  - Em `rescheduleSchema` com `"0"`, aparece um erro a mais.
  - A mensagem padrão de regex inclui o modificador `/D`.
  - Discriminador inválido dá "Invalid input", e não "Invalid discriminator value…".
- **Evidência (comprovado por harness):** `review/contratos-rotina/harness/out_all_filtered.txt` e `review/contratos-plataforma/harness/out1.txt`.
- **Correção sugerida:** em `issue()`, cair no erro do construtor antes da mensagem padrão, e tratar `exact` em `Messages::size`.
- **Risco da correção:** baixo; testes que comparam o texto exato.

### REV-012 — Planos: limites de texto respondem em inglês — **baixa**

- **Módulo:** plans. `Modules/Plans/Schemas.php:17-20` (`optText` sem a mensagem). Original: `superadmin.ts:7`, com `Máximo de ${max} caracteres.`.
- **O que acontece:** acima do limite, `description` (500), `audience` (120) e `highlightTag` (40) devolvem "Too big: expected string to have <=40 characters", exibido em `PlanFormPage.tsx`.
- **Evidência:** harness `out1.txt` (65 casos).
- **Correção sugerida:** passar a mensagem no `max`.
- **Risco da correção:** nenhum.

### REV-013 — `timezone` com deslocamento é recusado — **baixa**

- **Módulo:** me. `Core/Shared/Schemas/Office.php` (`isValidTimeZone`, só IANA). O original usa `Intl.DateTimeFormat`, que aceita `+03:00` no Node 22.
- **O que acontece:** `PUT /me/preferences` com `timezone` `+03:00` é recusado. O seletor da tela só oferece IANA, então só clientes de API são afetados.
- **Evidência:** harness (`preferencesSchema timezone="+03:00"`: TS ok, PHP 422).
- **Correção sugerida:** aceitar `±HH:MM`.
- **Risco da correção:** baixo.

### REV-014 — Valor acima de `numeric(14,2)` devolve 500 — **baixa (defeito herdado)**

- **Módulo:** financial, billing, charges.
- **O que acontece:** `"value":"1000000000000"` passa na regex e estoura a coluna, com 500. O original faz o mesmo (P2020 não mapeado).
- **Evidência:** `req POST /financial/entries '{…,"value":"1000000000000",…}'` → 500.
- **Correção sugerida:** limitar a parte inteira a 12 dígitos no schema.
- **Risco da correção:** baixo.

### REV-015 — `caCertificate: "0"` escapa da checagem de PEM — **baixa**

- **Módulo:** superadmin (banco). `Modules/Superadmin/Schemas.php:350` usa `! empty(...)`; em JS, `"0"` é verdadeiro.
- **Evidência:** harness `out2.txt`. Não chamei no demo, porque é escrita vetada.
- **Correção sugerida:** `Js::truthy(...)`.
- **Risco da correção:** nenhum.

### REV-016 — `{}` e `[]` no corpo JSON não se distinguem — **baixa**

- **Módulo:** núcleo. `Core/Http/Middleware/ParseRequest.php:28` (`json_decode(..., true)`).
- **O que acontece:** um objeto enviado como lista é aceito (`attribution: []`, `bankAccount: []`), ou gera um erro diferente; o original responde 422 "expected object, received array".
- **Evidência:** harness (`signupSchema attribution=[]`).
- **Correção sugerida:** decodificar preservando objetos, ou aceitar a divergência.
- **Risco da correção:** médio; impacto real pequeno.

### REV-017 — `sourceMovementId` de outro escritório responde `409 IN_USE` "não pode ser removido" — **baixa (defeito herdado)**

- **Módulo:** activities. `Modules/Activities/ActivitiesService.php:382`; no original, `activities.service.ts:308-314` faz o mesmo.
- **O que acontece:** fora de HEARING, o campo não é validado. A FK composta barra no commit, então nada vaza e nada é gravado, mas a mensagem engana.
- **Evidência (comprovado):** `req POST /activities '{"type":"TASK",…,"sourceMovementId":"<id do Oliveira>"}'` → 409 `IN_USE`.
- **Correção sugerida:** validar o campo em `assertRefs` para qualquer tipo, com 422.
- **Risco da correção:** baixo.

### REV-018 — Cabeçalho `X-Orvya-Context` vazio responde 409 — **baixa**

- **Módulo:** guard global. `Core/Http/Middleware/AuthGuard.php:100` (`!== null`); o original, em `auth.guard.ts:89`, ignora string vazia.
- **O que acontece:** a SPA não é afetada, porque só envia o cabeçalho com valor. Clientes de terceiros ou proxies que mandem o cabeçalho vazio recebem 409.
- **Evidência:** `req GET /contacts "" -H 'X-Orvya-Context;'` → 409; sem o cabeçalho → 200.
- **Correção sugerida:** tratar `''` como ausente.
- **Risco da correção:** nulo.

### REV-019 — `Honorary.receivedValue` via webhook arredonda em centavos (1 centavo diferente) — **baixa (divergência intencional)**

- **Módulo:** asaas, billing. `TenantAsaasService.php:938` → `BillingUtil::receivedValue`; no original, `tenant-asaas.service.ts:682` (float).
- **O que acontece:** com honorário de 10,10 e 5% retido, o original grava 9,59 pelo webhook e 9,60 pela baixa manual. O Laravel grava 9,60 nos dois caminhos, ou seja, corrige uma inconsistência do original.
- **Evidência:** `WebhooksReviewTest`.
- **Correção sugerida:** nenhuma; registrar como decisão.
- **Situação:** decisão definitiva, registrada na [§16](#16-decisões-que-deixavam-o-porte-diferente-do-original-10112026) com o caminho para reverter.

### REV-020 — Pro-rata mensal → anual pode diferir em ±0,01 — **baixa**

- **Módulo:** subscription. `Subscription/BillingUtil.php:227` (inteiros) × `subscription.service.ts:581` (float).
- **O que acontece:** a diferença aparece em 46 de 43.904 combinações sintéticas, e em 0 com os preços reais do seed.
- **Evidência:** `review/webhooks/prorata_*.js|php`.
- **Correção sugerida:** manter (o Laravel aplica half-up sem ruído de float).
- **Situação:** decisão definitiva, registrada na [§16](#16-decisões-que-deixavam-o-porte-diferente-do-original-10112026) com o caminho para reverter.

### REV-021 — Webhook em formulário é lido com chaves aninhadas — **baixa**

- **Módulo:** asaas, efi. `Core/Http/Middleware/ParseRequest.php:39` (`Qs::parse` estendido para todas as rotas); o original usa `urlencoded({extended:false})` em `/webhooks`.
- **O que acontece:** `payment[id]=x` vira objeto e é processado; no original vira chave literal e o evento é ignorado. O Asaas manda JSON e a Efí só `notification=`, e o token continua obrigatório.
- **Evidência:** `WebhooksReviewTest::test_webhook_form_urlencoded_e_interpretado_com_colchetes_aninhados`.
- **Correção sugerida:** parse "plano" em `/api/v1/webhooks`.
- **Risco da correção:** nenhum.

### REV-022 — Processamento de webhook sem renovação da lease — **baixa**

- **Módulo:** asaas. `Asaas/WebhooksService.php:164`; o original renova a cada 30 s.
- **O que acontece:** um handler que leve mais de 10 min seria reaberto pelo `sweep`. O CAS final e a idempotência impedem efeito em dinheiro, e hoje os handlers levam milissegundos.
- **Evidência:** leitura de código.
- **Correção sugerida:** documentar a decisão, ou renovar a lease em pontos de controle.
- **Situação:** corrigido na [§16](#16-decisões-que-deixavam-o-porte-diferente-do-original-10112026): a lease é renovada por um processo-filho, como no original.

### REV-023 — "Reprocessar falhas" com filtro de status diferente de FAILED não faz nada — **baixa**

- **Módulo:** subscription (Super Admin › Webhooks). `Subscription/BillingAdminController.php:322-324` aplica `whereIn(status)` e também `status = FAILED`; o original sobrescreve o filtro com FAILED.
- **Evidência:** comparação de código, determinística.
- **Correção sugerida:** remover `status` de `$b` antes de `eventsWhere`.
- **Risco da correção:** nenhum.

### REV-024 — Mensagens padrão de faixa e tipo em inglês — **baixa (defeito herdado)**

- **Módulo:** núcleo (`Core/Validation/Messages.php:49`), igual ao original, que não configura locale no Zod.
- **O que acontece:** `GET /contacts?limit=-1` → "Too small: expected number to be >=1".
- **Correção sugerida:** traduzir as mensagens padrão (e, no original, `z.config(z.locales.pt())`).
- **Risco da correção:** testes que comparam o texto exato.

### REV-025 — `data.at` dos eventos SSE sai sem milissegundos — **baixa**

- **Módulo:** alerts. `Core/Services/EventsService.php:18` usa `gmdate('…s.v')`, mas `gmdate` não tem milissegundos e sai sempre `.000Z`; o original usa `toISOString()`.
- **Evidência:** leitura de código e evento recebido no stream.
- **Correção sugerida:** usar `Js::now()`/Carbon com milissegundos.
- **Risco da correção:** nulo.

---

## 4. Divergências de contrato

| Rota | Campo | Original/frontend | Laravel | ID |
| --- | --- | --- | --- | --- |
| `POST`/`PUT /activities` | `startAt`/`endAt` inválidos | 422 | 500 | REV-002 |
| `POST /superadmin/coupons` | `validFrom` inválido | só "Data inválida." | também "O fim da validade deve ser posterior…" (ou 500, ver REV-002) | REV-002 |
| uploads (`/activities/{id}/attachments`, `/financial/entries/{id}/attachments`, `/documents`, `/signatures/upload`, `/expenses`) | `files` repetido | todos os arquivos | só o último (precisa de `files[]`) | REV-003 |
| `POST /documents/link`, `PUT /documents/:id`, Ops `http-checks`/`servers`, `PATCH /superadmin/tenants/:id` | `url`/`agentUrl`/`website` inválidos (WHATWG) | 422 | aceito | REV-004 |
| todas com limite de texto | `min`/`max`/`length` | code points | unidades UTF-16 | REV-005 |
| todos os campos de dinheiro | número `1.005` / `1e21` | `"1.00"` / 422 | `"1.01"` / 500 | REV-006 |
| todas com data/data-hora/e-mail | `"AAAA-MM-DD\n"` | 422 | aceito | REV-009 |
| `PATCH /superadmin/tenants/:id` | `address` parcial | só as chaves enviadas | todas, com `null` | REV-010 |
| vários (ver REV-011) | mensagens de erro | erro do construtor / "exactly n" / "Invalid discriminator value…" | "Too big…" / ">=n" / "Invalid input" | REV-011 |
| `POST`/`PATCH /superadmin/plans` | texto acima do limite | "Máximo de N caracteres." | "Too big…" | REV-012 |
| `PUT /me/preferences` | `timezone: "+03:00"` | aceito | 422 | REV-013 |
| `POST /superadmin/database/connections` | `caCertificate: "0"` | 422 | aceito | REV-015 |
| `POST /contacts/merge`, `PUT /me/preferences`, `POST /auth/signup`… | objeto enviado como `[]` | 422 | aceito / erro diferente | REV-016 |
| todas as autenticadas | `X-Orvya-Context` vazio | ignorado | 409 | REV-018 |
| `/webhooks/*` (form-urlencoded) | `payment[id]` | chave literal (ignorado) | objeto (processado) | REV-021 |
| `GET /events/stream` | `data.at` | ISO com milissegundos | sempre `.000Z` | REV-025 |
| `GET /portal/matters/{id}` | `documents[].sizeBytes` = 0 | `null` | `0` | (arquivo vazio, irrelevante) |

---

## 5. Dívidas de teste

- **Paridade de schemas:** não existe teste automático que compare os schemas PHP com os Zod originais. Os harnesses desta revisão (`review/contratos-rotina/harness/`, `review/contratos-plataforma/harness/`) poderiam virar teste de CI: rodar `diff.py` num conjunto reduzido de casos e exigir zero divergências fora de uma lista de exceções.
- **Casos sem teste:**
  - atividades com data malformada (REV-002);
  - dinheiro como número (REV-006) e valor acima da coluna (REV-014);
  - upload com campo repetido (REV-003);
  - `url()` com URLs inválidas pelo WHATWG (REV-004);
  - caracteres astrais em limites (REV-005);
  - datas com `\n` (REV-009);
  - capacidade do pool SSE com conexões simultâneas (REV-001; `AlertsStreamTest` não cobre);
  - `X-Orvya-Context` vazio (REV-018);
  - tabela por rota "ID de outro escritório no corpo → 422/404" (hoje a defesa final é a FK composta, ver REV-017).
- **Troca de escritório:** nenhum usuário do seed tem dois vínculos, então o fluxo não é exercitado pelo demo.
- **Dependência de ambiente:**
  - `GlobalSeederTest` só passa em banco virgem;
  - os testes de arquivo precisam do bucket `orvya-test-files`;
  - o vitest não cabe no limite de 900 MiB do `web-dev`.
- **Frontend (6 falhas no vitest, nenhuma causada pelo backend):**
  - `AdminsPage.test.tsx` (2): esperam o menu do assistente, que foi removido. Teste desatualizado.
  - `icons.coverage.test.ts` (2): uma falha porque o teste procura `apps/website` (aqui o site está em `/root/orvya-php/website`); a outra é o ícone `chart_simple`, tratado à parte em `Icon.tsx`, igual no original.
  - `font-weights.test.ts` (1): `font-medium` em 8 arquivos; o código é igual ao original.
  - `ActivityFormModal.test.tsx` (1), "aguarda o cadastro direto do título…": falha sempre, não é instabilidade. O componente e o teste são iguais aos do original, provavelmente defeito herdado (não confirmei no original, para não executar nada na pasta da produção).
- **Testes do original sem equivalente aparente no PHP:** o original tem 1.289 casos em 206 arquivos. Pelos nomes, parecem não ter equivalente unitário: `isolation.database`, `rls-coverage`, `cron-isolation`, `auth-revocation`, `auth-session-locks`, `async-recovery`, `signatures/{compose,id-document,pdf,seal}`, `superadmin/database`. Os títulos foram reescritos no porte, então a correspondência automática por título não é confiável; esta lista é indicativa.

---

## 6. O que ficou de fora e por quê

- **Ops:** nenhuma chamada, nem GET. Os endpoints de servidor e Docker falam com agentes e podem tocar hosts reais, inclusive o desta máquina, que roda a produção. Só código e schemas foram revisados.
- **Escritas destrutivas ou de plataforma:** exclusão de escritório, `office/maintenance/cleanup-*`, troca ou transferência de banco, instalação de certificado PAdES e reinstalação. Por isso o **selo PAdES e a verificação pública** não foram verificados no demo (`sealStatus=PENDING`, "Instale o certificado do selo…"); ficam cobertos só pelo `SignaturesTest` existente (21 testes, todos passam).
- **Signup no demo:** `signup.enabled=false`, e ligar a configuração global seria escrita de plataforma. Fica coberto pelo `SignupTest` existente (8/8).
- **Instalação em ambiente descartável:** não foi feita. Subir outra pilha neste servidor competiria com a produção. No demo, a instalação concluída responde `completed:true`, `context`/`validate`/`complete` → 401 e `verify-token` → 410.
- **Troca de escritório real:** nenhum usuário do seed tem dois vínculos, e o Oliveira está no limite do plano (5/5). Só os casos negativo e de mesmo escritório foram testados (`AuthTest` 38/38 passa).
- **Fotos de documento aceitas na assinatura:** precisaria de uma foto real de RG/CNH; só a rejeição foi exercitada.
- **Cálculos com índice (IPCA, Taxa Legal):** o demo não tem séries em `MonetaryIndexValue` e responde `SERIES_LOADING`. A sincronização com fontes externas foi vetada.
- **Provedores externos:** Asaas e Efí reais, Google OIDC (só leitura de código), conectores judiciais, monitoramento de processos e publicações com fontes reais, índices econômicos de fontes externas e SMTP real.
- **Checkout da plataforma ponta a ponta no demo:** ficou de fora para não alterar a assinatura dos escritórios fictícios. Os fluxos de assinatura foram exercitados no banco de teste.
- **Saída campo a campo:** feita só por amostragem (as principais listas e detalhes de cada módulo, mais a varredura automática de 94 GETs). Monitors, search-api, publications e calculations não foram comparados linha a linha com o TS.
- **Handlers de cron regra a regra:** além de `financial.recurring`, `mail.sweep` e `mail.send`, não foram revisados. Dunning, trial, `applyScheduled`, alertas e `bills.overdue` foram lidos só quanto a erro e transação.
- **Exportações sem limite** (`contacts/export`, `matters/export`): não avaliadas.

### Suspeitas a confirmar (sem evidência suficiente)

- **Job com worker morto fica "active" por até 1 h.** Isso vem de `retry_after = 3600`; o BullMQ devolve à fila em cerca de 30 s. Bloquearia `requestMonitoringRound` e a troca de banco enquanto durar. Provar exigiria matar o Horizon.
- **Cron perdido não é recuperado.** O `schedule:work` não executa ocorrências que venceram com o scheduler parado; os repeatable jobs do BullMQ executavam. O impacto principal seria o snapshot diário de métricas.
- **IP do cliente atrás de proxy ou CDN** (herdado): `TrustProxies` confia em faixas privadas. Atrás de outro proxy privado, o `X-Forwarded-For` pode ser forjado; atrás de CDN, todos compartilham o mesmo IP nos limites de tentativa. Depende da topologia da produção. **Conferido na [§15](#15-suspeitas-abertas-ip-atrás-de-proxy-upload-com-campo-inesperado-e-streams-na-manutenção-10112026):** sem defeito do porte (a cadeia nginx → PHP-FPM equivale à do original); o limite herdado fica configurável por `TRUSTED_PROXIES`, com o mesmo padrão, e a escolha depende da produção.
- **Upload com nome de campo inesperado:** o original responde 400 "Unexpected field" (multer); o PHP responde 422 "Selecione ao menos um arquivo". **Confirmado e corrigido na §15** (400 nas rotas de `FileInterceptor`, `FilesInterceptor` e `FileFieldsInterceptor`).
- **`GET /auth/sessions`:** `lastSeenAt` sai alguns milissegundos antes de `createdAt` na mesma sessão. Sem impacto aparente.
- **Posicionamento automático no kanban** (provavelmente herdado): `ActivitiesService.php:712` só põe a atividade na coluna "A Fazer" quando `kanbanColumnId`/`kanbanBoardId` estão ausentes. Mas `nullableId()` transforma o ausente em `null`, então esse ramo nunca roda via HTTP. O schema do original é igual, e o frontend sempre envia o campo.
- **Audiência criada ao tratar publicação** (herdado): fica com `dueDate` nulo, enquanto a criada por `POST /activities` recebe o dia do início. Filtros por `dueDate` podem tratar as duas de forma diferente; não comprovei impacto na tela.

---

## 7. Artefatos criados na revisão

Nada fora de `review/`, `backend/tests/Feature/Review/` e deste documento.

| Caminho | Conteúdo |
| --- | --- |
| `review/BRIEF.md` | Regras e método comuns aos revisores |
| `review/lib.sh` | Helper de sessão `curl` (cookies Secure via http) e `sql` somente leitura |
| `review/compare_routes.py`, `review/routes.raw`, `review/fase1_rotas.txt` | Comparação de rotas e jobs |
| `review/frontend_calls.py`, `review/fase2_frontend_calls.txt`, `review/fase2_rotas_sem_uso.txt` | Chamadas do frontend × rotas |
| `review/baseline_*.txt`, `review/original_tests.txt` | Linhas de base das suítes |
| `review/findings/*.md` | Relatórios detalhados por área (autorização, webhooks, contratos-rotina, contratos-plataforma, fluxos, robustez) |
| `review/autorizacao/`, `review/webhooks/`, `review/contratos-rotina/`, `review/contratos-plataforma/`, `review/fluxos/`, `review/robustez/` | Scripts, harnesses diferenciais Zod × PHP e saídas |
| `backend/tests/Feature/Review/AutorizacaoReviewTest.php` | 7 testes (read-only, vínculo inválido, RLS do papel app) |
| `backend/tests/Feature/Review/WebhooksReviewTest.php` | 6 testes (ordem e idempotência, REV-007, REV-019, REV-021) |
| `backend/tests/Feature/Review/RobustezReviewTest.php` | 3 testes (contexto entre jobs, N+1 e REV-006, que passa depois da correção) |
| `backend/tests/Feature/Revisao/*.php` | Testes das correções da fase 7 |
| `review/correcoes/` | Comparador pós-correção (`harness_diff.py`), diferencial de URL (`url_diff.py`), saídas dos harnesses antes e depois e logs das suítes |

**Dados criados no demo** (todos com prefixo `REV-`, no escritório Silva, salvo indicação):

- contatos, atividades, processo `REV-…`, publicação importada, envelopes de assinatura e documentos;
- lançamentos e anexos, conta `REV-Conta Cobrança` ligada ao Asaas simulado e 3 cobranças simuladas;
- um usuário convidado e aceito (e-mail `@example.test`);
- uma impersonação somente leitura de 5 minutos no Oliveira, já encerrada e auditada.

O título da atividade `cmw9wz6x6p60f9eqyyp7e2lss` foi sobrescrito num teste de escrita.

---

## 8. Fase 7 — Correções aplicadas

Feita em 10/11/2026, com aprovação do responsável ("corrigir todas").

- **Backup** antes de qualquer alteração: `/root/orvya-php-backup-20261110-0006.tgz`.
- **Método:** um problema por vez. Cada um ganhou um teste que falha sem a correção (comprovado desligando a correção e rodando o teste) e passa com ela. Depois rodaram a suíte do módulo afetado e, no fim, a suíte completa.
- **Verificação das validações:** os harnesses diferenciais (zod 4.6.7 × `Schema` PHP) rodaram de novo com as correções, usando `review/correcoes/harness_diff.py`. Esse comparador ignora só a tradução das mensagens padrão (REV-024) e decodifica a entrada como a API agora decodifica (REV-016).

### Situação de cada problema

| ID | Situação | O que mudou | Teste |
| --- | --- | --- | --- |
| REV-001 | corrigido | `infra/php/sse.conf`: `pm = static`. Novo `Core/Services/SseCapacity.php`: os streams reservam vaga e deixam 2 processos livres. Com o pool cheio, o stream de alertas manda `retry: 10–20 s` e fecha, e o navegador reconecta; o de logs do Ops responde 503 `STREAMS_BUSY`. Integração em `Alerts/EventStream.php` e `Ops/Sse.php`. | Demo, depois de reconstruir a imagem: 20 conexões simultâneas → 14 `ready` e 6 com resposta imediata. O primeiro byte de todas chegou em menos de 0,7 s, nenhuma ficou pendurada, e as vagas voltaram a 0 depois. Antes: 7/10, com 3 sem nenhum byte. |
| REV-002 | corrigido | Novo `Js::date()`, que reproduz o `new Date()` do V8 para ISO (null em `Invalid Date`, transbordo de dia, `24:00`). Usado em `Core/Shared/Schemas/Activities.php` e `Modules/Coupons/Schemas.php`. | `Revisao/DatasDinheiroTest` (500 → 422) |
| REV-003 | corrigido | Novo `Core/Http/Multipart.php`, que interpreta o corpo bruto: arquivos repetidos sem `[]` viram lista, como no multer, e o resto segue a semântica do PHP (`files.0` → `files_0`, `[]`, `[chave]`, `upload_max_filesize`, `max_file_uploads`). Ligado em `ParseRequest`. `infra/php/php.ini`: `enable_post_data_reading = Off`. | `Revisao/MultipartTest`. Demo: dois campos `files` → 2 anexos; campo único `file` e login por formulário continuam funcionando. |
| REV-004 | corrigido | Novo `Core/Support/WhatwgUrl.php` (`URL.canParse`: esquema, autoridade, IDNA UTS46, IPv4 do WHATWG, IPv6, porta, `file:`). O `url()` do `Schema` devolve o valor aparado e sem TAB/LF/CR, como o zod. O `isHttpUrl` de documentos voltou à regex do original. | `Revisao/ContratosHttpTest`. Diferencial contra o Node 22: **73.896 URLs, 0 divergências** (`review/correcoes/url_diff.py`). |
| REV-005 | corrigido | `Schema::checkLength` conta code points (`mb_strlen`). O `Js::length` (UTF-16) continua nas regras portadas de `.length`. No caminho inverso, `Superadmin/Schemas.php:66` passou a usar `Js::length`. | `Revisao/NucleoValidacaoTest` |
| REV-006 | corrigido | Novo `Js::toFixed()`, que arredonda a expansão binária exata com bcmath. Substitui o `number_format` em `Common::money`, `Financial` (`fMoney`, `fSignedMoney`), `Billing` (`bMoney`) e `Money::parseBRL`. | `Revisao/DatasDinheiroTest` (21 valores de referência do Node) e `Review/RobustezReviewTest`, que agora passa |
| REV-007 | corrigido (era herdado) | `Asaas/TenantAsaasService.php`: com a cobrança já baixada, um status de precedência maior só atualiza `chargeStatus`. | `Review/WebhooksReviewTest::test_rev007_…`: `RECEIVED`, nenhuma divergência em duas conciliações, sem tarifa duplicada |
| REV-008 | corrigido | `infra/php/php.ini`: `zend.exception_ignore_args = On`. | Conferido no container depois da reconstrução |
| REV-009 | corrigido | Modificador `D` nas regex de `Dates::isValidISODate`, `datetime`, `email`, `uuid` e `Validators`. | `Revisao/NucleoValidacaoTest` |
| REV-010 | corrigido | `Schema::parseOptional` segue o `optin` do zod 4.6.7: a ausência só chega ao esquema interno quando ele tem `default`. | `Revisao/NucleoValidacaoTest` |
| REV-011 | corrigido | Erro do construtor vale para os checks; o discriminador inválido lista as opções; padrão de regex sem `D`; `length` diz "exatamente"; reagendamento usa `Js::truthy`. | `Revisao/NucleoValidacaoTest` |
| REV-012 | corrigido | `Plans/Schemas.php`: "Máximo de N caracteres." | `Revisao/ContratosHttpTest` |
| REV-013 | corrigido | `Office::isValidTimeZone` aceita `±HH`, `±HHMM` e `±HH:MM` (horas até 23), como o `Intl` do Node 22. | `Revisao/ContratosHttpTest` |
| REV-014 | corrigido (era herdado) | Dinheiro com no máximo 12 dígitos inteiros (`numeric(14,2)`): 422 "Valor inválido" em vez de 500. | `Revisao/DatasDinheiroTest` |
| REV-015 | corrigido | `Superadmin/Schemas.php`: `Js::truthy` no `caCertificate`. | `Revisao/ContratosHttpTest` |
| REV-016 | corrigido | `ParseRequest` guarda também o corpo com `{}` e `[]` distintos (`Core/Validation/JsonShape.php`, `JsonList.php`). Só `Controller::body()` usa essa forma; o `rawBody` (webhooks, rotas cruas) e o `Z::any()` mantêm o formato antigo. | `Revisao/ContratosHttpTest` |
| REV-017 | corrigido (era herdado) | `ActivitiesService::assertRefs` confere `sourceMovementId` em qualquer tipo: 422 no campo. | `Revisao/ContratosHttpTest` (409 → 422) |
| REV-018 | corrigido | `AuthGuard`: `X-Orvya-Context` vazio é ignorado. | `Revisao/ContratosHttpTest` |
| REV-019 | decisão definitiva (§16) | Mantido o cálculo em centavos, registrado em `docs/modulos/asaas.md`. | — |
| REV-020 | decisão definitiva (§16) | Mantido o pro-rata em inteiros, registrado em `docs/modulos/planos.md`. | — |
| REV-021 | corrigido | `Qs::parsePlain` em `/api/v1/webhooks` (`urlencoded({ extended: false })`). | `Review/WebhooksReviewTest::test_rev021_…` |
| REV-022 | corrigido (§16) | Na fase 7, sem renovação de lease. Na §16, `Asaas/WebhookLease` renova `lastAttemptAt` durante o handler. | `Revisao/WebhookLeaseTest` |
| REV-023 | corrigido | `BillingAdminController::reprocessFailed` ignora o `status` do filtro. | `Revisao/ContratosHttpTest` |
| REV-024 | corrigido | `Core/Validation/Messages.php` com mensagens padrão em português; os códigos e caminhos continuam os do zod. | `Revisao/NucleoValidacaoTest` |
| REV-025 | corrigido | `EventsService`: `at` com milissegundos. | `Revisao/ContratosHttpTest` |
| **REV-026** (novo) | corrigido | Encontrado pelo harness durante as correções: `cpf`/`cnpj` igual a `"0"` virava "sem documento", porque `"0" ?: null` é nulo no PHP. O original recusa com "CPF inválido.". Corrigido em `Contacts/Schemas.php` (`optDigits`). Gravidade baixa. | `Revisao/ContratosHttpTest` |

### Paridade das validações depois das correções

| Corpus | Antes (diferenças exatas) | Depois | O que sobra |
| --- | ---: | ---: | --- |
| Rotina (52.190 casos) | 3.999 | 15 | 12 em datas não ISO que o V8 aceita (`"0"`, ver abaixo); 2 do limite do REV-014; 1 `deathDate` ausente × `null`, sem efeito (o serviço grava `null` nos dois casos) |
| Plataforma 1 (63.898) | 2.479 | 226 | 206 nos campos do assistente, removidos de propósito do cupom; 20 do limite do REV-014 |
| Plataforma 2 (78.211) | 3.402 | 6 | `{}` enviado a campo numérico com `preprocess` dá 0 em vez de `NaN`, como antes das correções |
| Dinheiro como número (87) | 36 | 9 | todos do limite do REV-014 |
| URL (160) | 22 | 0 | — |

A contagem "antes" exige mensagem idêntica, e a "depois" aceita a tradução das mensagens padrão. Mesmo assim, as divergências de aceitação e de dado caíram para os casos listados.

### Limitações conhecidas que ficaram

- ~~**`Js::date` reconhece só ISO.**~~ Resolvida na [§16](#16-decisões-que-deixavam-o-porte-diferente-do-original-10112026): `Js::date` reproduz o parser do V8 inteiro, inclusive o legado.
- **REV-001 resolve o travamento, não a capacidade.** São 16 processos SSE no servidor (ajustável por `PHP_FPM_SSE_MAX_CHILDREN`), ou seja, 14 abas com tempo real ao mesmo tempo. Para muitos usuários, o caminho continua sendo um relay assíncrono assinando o Redis.
- **REV-003 vale no PHP-FPM.** Nos testes PHPUnit, o upload pelo `ApiClient::upload` continua indo direto ao `$_FILES` simulado; o parser é exercitado pelo `ApiClient::raw` (novo).

### Achado lateral sobre o original (Node 22.23.4)

No mesmo processo, depois de alguns milhares de chamadas, `URL.canParse('https://é.com')` passa a devolver `false`. Isso foi reproduzido com `node -e` e falhou após 3.461 chamadas; `new URL()` não tem o problema. O `z.string().url()` do zod 4.6.7 usa `URL.canParse`, então a API original pode começar a recusar links com domínio acentuado depois de um tempo no ar. Não afeta o Laravel. A referência do diferencial de URL usa `new URL()` por isso.

### Ajustes em testes existentes

- `tests/Feature/SignaturesTest.php`: `act()` envia `values` vazio como objeto (`{}`), como o navegador faz. O `[]` do PHP agora é recusado como lista (REV-016).
- `tests/Feature/EfiFake.php`: `created_at` no horário de Brasília, como a Efí real. Com `gmdate`, quatro testes da Efí falhavam entre 21h e 24h de Brasília, por virada de dia (defeito do fake, independente das correções).
- `tests/Feature/Review/WebhooksReviewTest.php`: os testes que provavam o REV-007 e o REV-021 viraram testes de regressão do comportamento corrigido.
- `tests/ApiClient.php`: novo `raw()`, para enviar corpo bruto (multipart montado à mão).
- `tests/Feature/DocumentsHttpTest.php`: o teste que fixava "partes repetidas chegam como uma só" (pelo PHP-FPM real) passou a esperar os dois arquivos. O próprio comentário do teste previa a mudança quando a leitura do corpo fosse ajustada.

### Resultado final das suítes

| Suíte | Antes das correções | Depois |
| --- | --- | --- |
| Backend completo | 1136 passam, 1 falha (`GlobalSeederTest`, ambiente) | **1179 passam, 1 falha** (o mesmo `GlobalSeederTest`). São 43 testes novos: `tests/Feature/Revisao/*` (`NucleoValidacaoTest` 8, `DatasDinheiroTest` 7, `ContratosHttpTest` 10, `MultipartTest` 2) e `tests/Feature/Review/*` (16). `review/correcoes/suite_final.clean.txt` |
| Frontend | sem alteração de código | não reexecutado (nenhum arquivo do frontend mudou) |

A imagem `orvya-php/backend` foi reconstruída e os containers `app`, `horizon` e `scheduler` foram recriados. Nenhum container de produção foi tocado.

### Não corrigido nesta fase (fora da lista REV)

- As 6 falhas do vitest (§5): testes desatualizados ou defeitos herdados do frontend, que não foi alterado.
- As suspeitas do §6 (job com worker morto preso por 1 h, cron perdido, IP atrás de proxy, posicionamento automático no kanban, `dueDate` da audiência criada por publicação): continuam como suspeitas, sem evidência.

---

## 9. Próximos passos executados (10/11/2026)

Feito a pedido do responsável ("execute todas as sugestões"). Esta seção substitui as limitações correspondentes das seções 6 e 8.

### 9.1 Paridade com o original no CI

- **`tests/Feature/ParidadeContratosTest.php`** roda em PHP puro, dentro da suíte normal, em cerca de 3 s.
  - **Schemas:** 12.181 casos de schema (`tests/Fixtures/zod-parity/schemas.json`) com a resposta dos schemas zod **originais** (zod 4.6.7). A amostra é estratificada: até 4 casos por schema e campo, um de cada resultado distinto, cobrindo todas as combinações. Também inclui todos os casos que divergiam antes das correções da fase 7.
  - **URLs:** 20.166 URLs com o resultado do `new URL()` do Node 22.
- **Divergências aceitas:** ficam em `accepted.json`, com o motivo (200 casos, em quatro categorias; 183 depois da [§16](#16-decisões-que-deixavam-o-porte-diferente-do-original-10112026), que resolveu as datas e o `{}`):
  - campos do assistente removidos do cupom;
  - limite de 12 dígitos do REV-014;
  - datas não ISO aceitas pelo V8;
  - `{}` enviado a número com `preprocess`.
  Uma entrada que deixa de divergir também faz o teste falhar.
- **Prova de que detecta regressão:** com o `D` do REV-009 desfeito, o teste falha com 65 divergências.
- **Gerador:** `scripts/tools/zod-parity/generate.py` (precisa de Node no host; detalhes em `tests/Fixtures/zod-parity/README.md`).

### 9.2 Frontend verde

As 6 falhas do vitest foram resolvidas. Nenhuma era do backend.

| Teste | Causa | Correção |
| --- | --- | --- |
| `AdminsPage.test.tsx` (2) | Esperava o item "Suporte por IA", removido com o assistente | Teste atualizado: o item não existe, e o menu tem 8 destinos e o logotipo |
| `icons.coverage.test.ts` (2) | O `chart_simple` é desenhado pelo próprio `Icon`, fora do mapa (defeito herdado). O caminho do site é outro neste repositório. | Exceção explícita para `chart_simple`; o site é procurado em `apps/website` ou em `website/` (montado no contêiner de teste) |
| `font-weights.test.ts` (1) | `font-medium` (500) em 8 lugares, fora da escala 400/600 do design (herdado; a fonte é variável, então o 500 aparecia de fato) | Trocado por `font-normal`. **Mudança visual pequena:** botões, itens da barra lateral, dicas e três textos ficam no peso 400 |
| `ActivityFormModal.test.tsx` (1) | O teste digitava no campo somente leitura; a busca fica na pesquisa interna do popover (herdado) | Teste digita na pesquisa "Pesquisar opções", como o usuário |

### 9.3 Job preso quando o worker morre (suspeita confirmada e corrigida)

- **Prova (antes):** num worker descartável, numa fila separada (`rev-stall`), o worker foi morto com `SIGKILL` no meio de um job. A reserva só venceria em **3.587 s** (`retry_after = 3600`). No original (BullMQ), o job volta em cerca de 30 s.
- **Correção:** `config/queue.php` com `retry_after = 90`, e novo `Core/Jobs/ReservationHeartbeat.php`, usado pelo `HandlerJob`.
  - Enquanto o handler roda, um processo-filho leve renova a reserva a cada 20 s. Ele usa a própria conexão com o Redis e sai por `SIGKILL`, sem destrutores que fechariam sockets do pai.
  - Se o worker morre, o filho fica órfão, para de renovar e o job volta à fila em até 90 s.
  - Tarefas longas continuam protegidas contra reentrega enquanto o worker vive.
- **Prova (depois):**
  - com o worker vivo, a reserva foi renovada (vencia em 75 s depois de 35 s de execução);
  - com o worker morto, parou de ser renovada;
  - ao vencer, o job foi reentregue a um worker novo.
- **Teste:** `Revisao/JobsReservaTest` (4 testes, com fork real simulando a morte do worker).

### 9.4 Cron perdido com o scheduler parado (suspeita confirmada e corrigida)

- **Prova (antes):** com o `scheduler` do demo parado das 22h33 às 22h35, as ocorrências de `acquisition.deliver` (todo minuto) e de `activities.alerts` (22h35) não rodaram, e nada foi recuperado ao religar.
- **Correção:** `routes/console.php` tem um despachante único por minuto (`JobsService::dispatchDueCrons`).
  - Para cada cron, ele calcula a última ocorrência devida (America/Sao_Paulo, incluindo o minuto corrente) e a reivindica atomicamente no Redis (`crons:last:<nome>`); se for nova, enfileira uma vez.
  - Cobre a execução normal, a recuperação depois de parada (uma execução, como o BullMQ) e mais de um scheduler sem duplicar.
  - Um cron visto pela primeira vez não recupera o passado, para não disparar todos na implantação.
  - O cron de segundos (`ops.httpchecks.run`) segue com agendamento próprio.
- **Prova (depois):** com o scheduler parado das 22h39 às 22h41, a ocorrência perdida de `activities.alerts` (22h40) foi enfileirada às 22h42, na primeira passagem depois de religar.
- **Teste:** `Revisao/CronRecuperacaoTest` (3 testes).

### 9.5 Tempo real com capacidade de produção (REV-001, solução definitiva)

- **Novo serviço `realtime`** (`services/realtime`, Node 22, sem dependências npm):
  - atende `GET /api/v1/events/stream`;
  - usa uma única conexão com o Redis, com assinatura por canal e contagem de referências;
  - fala o mesmo protocolo do stream PHP (`retry: 5000`, `event: ready`, `event: <tipo>`, `: heartbeat <ms>` a cada 25 s).
- **Autorização continua no PHP**, por duas rotas internas com `REALTIME_TOKEN`, bloqueadas pelo nginx público e servidas num listener interno na porta 8090, não publicada:
  - `GET events/authorize`: passa pelo guard com o cookie, como a abertura do stream;
  - `POST internal/realtime/check`: só o `canStream`, no heartbeat e antes de cada evento, sem renovar a sessão. Abas da mesma sessão compartilham a checagem por 5 s.
- **Contingência:** se o relay não responder, o nginx volta ao stream PHP (`error_page 502 503 504 = @events_php`).
- **Arquivos:** `infra/nginx/default*.conf`, `docker-compose.yml` (serviço `realtime`), `infra/docker/realtime.Dockerfile`, `app/Modules/Alerts/RealtimeController.php`, `REALTIME_TOKEN` em `.env.example`, `scripts/orvya.sh` e `scripts/orvya.ps1`.
- **Provas no demo:**

| Cenário | Resultado |
| --- | --- |
| 300 conexões simultâneas | **300/300** recebem `ready`, com o relay usando 39 MiB. Antes: 14 no total, com o pool PHP. Na rajada, o primeiro byte saiu em mediana de 4,2 s, porque as 300 autorizações passam pelo pool comum do PHP. |
| Evento publicado | Chega como `event: alert.created`, com o mesmo `data` do PHP |
| Revogar a sessão durante o stream | Encerra em 25,2 s (no heartbeat), igual ao original |
| Sem sessão | 401 do guard repassado sem mudança |
| Rotas internas pelo nginx público | 404 |
| Relay parado | O stream PHP assume; com o relay de volta, o tráfego volta para ele |

- **Testes:** `Revisao/RealtimeTest` (3 testes: token obrigatório, guard na abertura, `check` sem renovar a sessão e com revogação) e `services/realtime/test.mjs` (RESP e quadros SSE byte a byte).
- **Rotas novas:** `GET events/authorize` e `POST internal/realtime/check` não existem no original. A matriz de cobertura vai listá-las em "sem correspondente no original"; são internas e intencionais.

### 9.6 Defeito do Node no original: patch aplicado no código, ainda sem deploy

- **Confirmado no próprio zod 4.6.7:** com Node 20 e 22 (a produção usa `node:22-bookworm-slim`), `z.string().url()` passa a recusar `https://é.com` depois de cerca de 1.600 a 2.500 validações no mesmo processo. Com Node 24, fica estável. Reprodução: `review/correcoes/original-url-canparse.sh`.
- **Patch:** `review/correcoes/original-url-canparse.patch`. São 9 linhas em `apps/api/src/bootstrap.ts`, que redefinem `URL.canParse` com `new URL()`. O arquivo é importado na primeira linha de `main.ts`, `worker.main.ts` e `cli.ts`.
- **Aplicado em 2026-11-10, com autorização explícita do responsável**, só em `/root/orvya/apps/api/src/bootstrap.ts`. O backup do arquivo está em `/root/orvya-backups/bootstrap.ts.20261110-0845.bak`. Nada foi commitado, e nenhum container de produção foi parado, reconstruído ou acessado.
- **Validação** (feita em containers descartáveis, com `/root/orvya` montado somente leitura):
  - transpilado o `bootstrap.ts` real e usado o zod 4.6.7 do próprio projeto;
  - Node 22.23.4 sem o patch: falha após 2.405 validações;
  - Node 22.23.4 e Node 20.20.2 com o patch: estável em 50.000 validações;
  - URLs válidas continuam aceitas, e as inválidas continuam recusadas;
  - o `BigInt.toJSON` continua funcionando;
  - `tsc --noEmit -p apps/api/tsconfig.json` passou sem erros.
- **Imagem reconstruída em 2026-11-10 08:51 UTC:**
  - só a imagem `orvya/api:1.0.5` foi reconstruída, com `orvya-compose build api`;
  - a imagem anterior ficou preservada em `orvya/api:rollback-20261110T084930Z`;
  - o único arquivo alterado depois do build anterior (02:36) era o `bootstrap.ts`;
  - num container descartável, a imagem nova ficou estável em 50.000 validações no Node 22.23.4.
- **Em produção desde 2026-11-10, por volta das 08:58 UTC.** Depois que o responsável liberou a permissão, recriei só os containers `api` e `worker`, na mesma ordem do `redeploy.sh`: `stop worker`, `up --wait --force-recreate api`, `monitoring:verify` e, por fim, o `worker`.
  - Resultado: a API voltou `healthy`.
  - O `readiness.mjs` de `https://app.orvya.net` passou, e as portas 8080 e 8081 responderam.
  - Não apareceu erro nos logs, e o worker voltou a processar as coletas.
  - Rollback: `docker image tag orvya/api:rollback-20261110T084930Z orvya/api:1.0.5` e repetir a recriação.
- O texto abaixo descreve a situação antes do build:
- **Falta o deploy:** a imagem `orvya/api` é construída a partir do código-fonte (`infra/Dockerfile.api`, `nest build`). A correção só passa a valer em produção depois de reconstruir e recriar a API e o worker. **Atenção:** o checkout tem outras alterações não commitadas, que não são desta revisão (140 entradas no `git status`, entre elas `prisma/schema.prisma`, `rls.sql` e `app.module.ts`). Um build agora levaria todas elas junto.

### 9.7 Resultado das suítes

| Suíte | Resultado |
| --- | --- |
| Backend (`php artisan test`) | **1191 passam, 1 falha** (`GlobalSeederTest`, ambiente: exige banco virgem). `review/correcoes/suite_final2.clean.txt` |
| Relay (`node --test`) | 3/3 |
| Frontend (vitest) | **97 arquivos, 551 testes, todos passam**. Antes: 6 falhas. `review/correcoes/vitest_final.txt` |
| Frontend (`tsc --noEmit`) | sem erros |

Nenhum container de produção foi tocado. No `orvya-php`, foram reconstruídas as imagens `backend` e `realtime` e recriados `app`, `horizon`, `scheduler` e `realtime`; o `nginx` foi recarregado. O `scheduler` foi parado duas vezes, por alguns minutos, para as provas de cron.

---

## 10. Pendências, testes do original e defeitos herdados (10/11/2026, tarde)

Feito a pedido do responsável, direto na `main`, um item por vez, com um commit por item. Toda correção de código ganhou antes um teste que falhava sem ela. Esta seção substitui o que as seções 5, 6 e 8 diziam sobre os mesmos pontos.

### 10.1 Ambiente

A rodada foi feita num contêiner sem o Docker Desktop original e com a rede restrita (repositórios do Debian, PECL e `cgr.dev` bloqueados). Para subir o mesmo `docker-compose.yml`, foram usadas sobreposições locais, **fora do repositório**:

- imagem do backend sobre Ubuntu 25.10, com o PHP 8.4 do próprio Ubuntu e as mesmas extensões, `php.ini` e pools do `infra/php`;
- `vendor/` instalado no host com `composer install --prefer-source` (o download de pacotes do GitHub pela API estava bloqueado) e montado no contêiner;
- `engine` sobre Ubuntu 25.10 com Node 22 do nodejs.org, e MinIO pela imagem `bitnamilegacy/minio`;
- `court-browser` e `pades` desligados (dependem de credenciais fora do escopo).

O código, o banco (migrations e RLS) e a interface são os do repositório. Demo em `127.0.0.1:8088`, com o seed `rich`.

### 10.2 O que mudou

| Item | Situação | Commit |
| --- | --- | --- |
| 1a. `WorkspaceTest` do calendário | `WorkspaceService::calendar` ordena os dias por data (`ksort` antes de `Js::obj`). Escolhido ordenar no serviço: o contrato continua o mesmo objeto do original, e a ordem por data é um dos resultados possíveis do original, agora fixa. O teste grava o dia 30 antes do dia 1 e compara o corpo literal. | `8fde14e` |
| 1b. `GlobalSeederTest` | Roda o seed num schema próprio, com cópias vazias das 9 tabelas que ele grava e o `search_path` da conexão admin só nele. Contagens absolutas em qualquer estado do banco; nenhuma tabela compartilhada é tocada. | `1f12c3d` |
| 1. Bucket de teste | Os 6 testes de anexo de `ActivitiesTest` falhavam com `NoSuchBucket` num ambiente novo. `orvya:test-db` cria o `orvya-test-files`; o README mostra o comando com `DB_DATABASE=orvya_test` (pelo `orvya.ps1 artisan` ele era recusado). | `df4dce5` |
| 2a. `AcessoDoubles.php` | Apagado, com os `require_once`. As assinaturas reais atendem Auth, Install e Signup; novo teste de `/install/asaas-test` com o `AsaasClient` real. | `86788a5` |
| 2b. Rotas dadas como 500 | Nenhuma respondeu 500 (10.3). | — |
| 2c. Cron e vínculo de publicações | `searchApi.publications` está agendado (`SearchApiModule`, testado em `SearchApiGatewayTest`); Matters já chamava `linkPublicationsToMatters` (testado); Monitors também chamava, sem teste, e ganhou um. | `fd8bc39` |
| 2d. Seed de publicações | Já portado em `Demo/DemoPublications.php`; o seed `rich` grava 120 publicações. Não há teste automatizado, porque o seed recusa os bancos `*_test` (registrado em `docs/modulos/documentos.md`). | — |
| 3. Documentação | Pendências dos módulos reescritas, cada uma com comportamento, risco e próximo passo; matriz regenerada pelo script (10.5). | `1e951c7`, `f7187f6` |
| 4. Testes do original | Ver 10.4. | vários |
| 6. Achado na verificação | O rodapé de todos os e-mails ainda oferecia o "chat de suporte por IA" em `/app/support`, removido com o Otto. Passa a indicar suporte@orvya.net. | `330a787` |

### 10.3 Rotas que a documentação dava como 500

Sem credenciais externas. Signup desligado e instalação concluída no demo; para exercitar o caminho real sem escrita de plataforma no demo, os mesmos pedidos foram repetidos contra um banco descartável `orvya_probe` (migrations, RLS e seed global, instalação pendente e depois concluída, cadastro ligado), servido pelo mesmo contêiner.

| Rota | Demo | Banco descartável |
| --- | --- | --- |
| `POST /auth/signup` | 403 `SIGNUP_DISABLED` | 201, e-mail de código entregue no Mailpit |
| `POST /auth/signup/verify` | 422 (validação) | 422 `SIGNUP_CODE_INVALID` com código errado; 200 `{redirectTo: "/app/workspace"}` com o código do e-mail, e `/auth/me` 200 |
| `GET /auth/google/start` | 302 para `/login?erroGoogle=indisponivel` | 503 com a instalação pendente; 302 igual ao demo depois de concluída |
| `GET /public/settings` | 200 | 200 |
| `POST /install/asaas-test` | 401 `INSTALL_TOKEN_REQUIRED` (instalação concluída) | 422 `ASAAS_ENV_MISMATCH` (chave de produção no sandbox); 502 `UPSTREAM_ERROR` (Asaas inacessível) |
| `GET /reports/cash-flow/{count,print}` | 200 (12 meses; PDF de 4 páginas) | — |
| `GET /reports/{charges,statement}/{count,print}` | 422 `accountId` obrigatório; 422 `ACCOUNT_NOT_CREDENTIALED` / `ACCOUNT_NOT_EFI` com a conta do demo | — |

Os caminhos positivos de cobranças e extrato dependem de conta credenciada (Asaas ou Efí). O caso positivo do fluxo de caixa e as recusas ficaram em `ReportsTest` (`0f7725e`).

### 10.4 Testes do original sem equivalente

Não há títulos de caso no `docs/inventario` (só rotas, jobs, models e telas): a intenção de cada arquivo foi lida pelo nome, pela quantidade de casos (`review/original_tests.txt`) e pelo código portado. Antes de portar, os testes existentes foram mapeados; o que já cobria a intenção ficou como estava.

| Original | Já coberto por | Portado agora |
| --- | --- | --- |
| `rls-coverage`, `rls-pending` | só o `Contact` (`Review/AutorizacaoReviewTest`) | `RlsCoberturaTest` (`6eb0220`): as 71 tabelas com `tenantId` têm RLS forçado e `tenant_isolation` FOR ALL com USING e WITH CHECK, ou nenhum privilégio para o runtime (lista revisada de 9); políticas extras só leem o catálogo global; o runtime não é superusuário, não ignora RLS e não é dono de tabela; sondas pelo próprio runtime em todas as tabelas (leitura, UPDATE e DELETE de outro escritório alcançam zero linhas). Prova: com `NO FORCE` em `Document` e uma política vazando em `Folder`, três dos quatro testes falham. |
| `cron-isolation` | falha de um escritório não interrompe os outros (`ActivitiesJobsTest`, `FinancialBillsTest`, `ChargesTest`) | `CronIsolamentoTest` (`31fc1a0`): pessoa em dois escritórios recebe contagens separadas de atrasadas e um resumo diário por escritório; vínculo inativo não recebe; `tenantId` do payload restringe a rodada; job com contexto de A não lê, não altera e não apaga linha de B. |
| `isolation.database` | FKs compostas de atividades, processos e assinaturas | `IsolamentoBancoTest` (`ad40aa5`), pela conexão admin: varredura de todas as FKs entre tabelas de escritório; gatilhos de arrays (`clientIds`, `mentions`, qualificação) recusando alvo alheio ou inexistente e impedindo excluir ou trocar de escritório o alvo citado; exigência de READ COMMITTED; `storageKey`, `attachmentKeys` e `fileKey` fora do prefixo. |
| `auth-revocation` | troca e redefinição de senha, logout, vínculo desativado, encerrar sessões, corridas simuladas | `SuperadminTest::test_desativar_usuario_revoga_as_sessoes_e_reativar_libera` (`16662d6`) |
| `auth-session-locks` | corridas simuladas com escuta de consultas (`AuthTest`, `OfficeTest`, `LoginCodeTest`) | não portado: exige dois processos disputando o mesmo bloqueio (pendência em `docs/modulos/acesso.md`) |
| `async-recovery` | webhooks, jobs, crons perdidos, monitoramento, selo | `AsyncRecuperacaoTest` (`e8627db`): `mail.sweep` (lease vencida, job perdido, tentativas esgotadas), reivindicação da linha presa só com a lease vencida, `exports.cleanup` |
| `signatures/compose`, `id-document`, `pdf` | testes do engine (`services/engine/src/modules/signatures/*.test.ts`: 11, 10 e 7 casos) | — |
| `signatures/seal.service` | falha definitiva, lease, lote e certificado inválido (`SignaturesTest`) | `SignaturesTest::test_selo_aguarda_certificado_pronto_e_valido` (`7c6d828`) |
| `superadmin/database` (21 casos) | 8 casos em `DatabaseAdminTest` | cadastro corrompido, outra chave e volume perdido (`49e2152`); barreira na conexão e nos jobs (`93c46a8`). Troca, transferência e cópia reais continuam sem teste (pendência em `docs/modulos/superadmin.md`). |

Os "Casos sem teste" do §5: REV-002, 003, 004, 005, 006, 009, 014 e 018 já tinham testes da fase 7 (`tests/Feature/Revisao`). Faltavam dois, que entraram agora: a capacidade do pool SSE (REV-001, `Revisao/SseCapacityTest`, `8f43007`) e a tabela por rota "ID de outro escritório no corpo → 422/404" (`ReferenciasEntreEscritoriosTest`, `28e2e83`, 13 casos com controle válido, mais a atribuição de publicação). A troca real entre dois escritórios já era coberta por `AuthTest::test_switch_tenant_e_sessoes_do_usuario`; o demo continua sem usuário com dois vínculos.

### 10.5 Matriz de cobertura

A diferença entre 745 (matriz) e 753 (§2) era a remoção das 8 rotas de aquisição, posterior a esta revisão. Mas a matriz tinha sido editada à mão: rodado de novo, o gerador listava as rotas e os crons de aquisição como ausentes e não mostrava as 2 rotas internas do relay. O script passou a ler os módulos removidos em `estados.json` e a conferir os models. Resultado: 745 de 745 rotas, 0 divergências, 62 de 62 jobs, 117 de 117 models, e `events/authorize` e `internal/realtime/check` em "sem correspondente no original".

### 10.6 Verificação pela interface

Playwright contra o demo, login pela tela, uma aba nova por tela, registrando erros de console, exceções e respostas 4xx/5xx da API. As telas com parâmetro usaram o primeiro registro de cada lista.

| Conta | Telas | Com erro |
| --- | ---: | --- |
| `coordenador@silva.demo` | 51 | 0 |
| `autonomo@silva.demo` | 51 | 0 |
| `supervisionado@silva.demo` | 51 | 1: `/app/integrations` (403 em `/financial/accounts`) |
| `colaborador@silva.demo` | 51 | 1: o mesmo |
| `coordenador@oliveira.demo` | 51 | 0 |
| `cliente@silva.demo`, `cliente@oliveira.demo` (portal) | 5 cada | 0 |
| `superadmin@orvya.demo` | 35 | 4: `/superadmin/ops*`, 503 `AGENT_NOT_CONFIGURED` (sem agente de operações neste ambiente; resposta tratada) |

Fluxos com criação de dados `REV-` no Silva:

- **Três anexos de uma vez numa atividade, pela tela:** um único POST com o campo `files` repetido, 201; os três ficaram em `ActivityAttachment` e foram baixados do MinIO com o conteúdo certo.
- **Conclusão com resultado e dois documentos:** 200, status `DONE`, dois anexos.
- **Lançamento financeiro com dois arquivos** (multipart com `files` repetido): 201, dois anexos.
- **Contato criado pela tela:** 201.
- **Portal:** lista e detalhe de processo. **Super Admin:** detalhe de escritório em seis abas e detalhe de usuário, só leitura.

Nenhum defeito do porte apareceu. O 403 de `/app/integrations` vem do frontend herdado: a tela chama `useAccounts()` sem o `enabled` de `financial.access`, e só gera ruído no console (a tela mostra "Não configurada"). Fica em 10.7 para decisão.

### 10.7 Defeitos herdados e achados que esperam decisão

Cada caso foi confirmado no banco de teste com uma sonda descartável, não versionada. **Todas as correções foram aprovadas pelo responsável e aplicadas; ver a [seção 11](#11-correções-aprovadas-da-107-10112026).**

| Defeito | Impacto | Correção proposta | Risco da correção | Teste |
| --- | --- | --- | --- | --- |
| **Comentário em atividade `RECORD` que menciona ou avisa alguém responde 500** (`ActivitiesService::addComment`) | Confirmado: `Alert.category` é NOT NULL e `ALERT_CATEGORY_OF` não tem `RECORD`. O comentário é gravado antes do aviso, então a pessoa vê erro, e repetir duplica o comentário. Sem menção nem outros envolvidos, responde 201. | Categoria `TASK` para `RECORD` (registro é anotação do processo e entra na mesma preferência `comments`); alternativa: `OTHER`. Gravar o comentário e os avisos na mesma transação, ou avisar depois do commit (`notifyInTransaction`). | Baixo. Muda só a categoria exibida no sino e o filtro de avisos por categoria. | `ActivitiesTest`: comentário com menção em registro → 201; um aviso com categoria `TASK` para o mencionado e um para o responsável; um único `Comment`. Falha hoje com 500. |
| **Encaixe automático na coluna "A Fazer" nunca roda em `POST /activities`** | `nullableId()` transforma o campo ausente em `null`, e a regra exige a chave ausente. O frontend sempre envia o campo, então só clientes de API sentem. Incoerência: atividades criadas ao tratar publicação entram em "A Fazer" (`defaultKanbanPlacements`), as da API não. | Distinguir "ausente" de "null explícito" no esquema (sem `transform` para o ausente, ou checar a chave no corpo bruto antes do parse) e manter `null` como "nenhuma coluna". | Baixo a médio: quem hoje omite o campo passa a ver a atividade no CRM; conferir se algum cliente de API depende do comportamento atual. | `ActivitiesTest`: criação sem a chave → coluna "A Fazer" do quadro padrão e `kanbanPosition` no fim; com `kanbanColumnId: null` → sem coluna. |
| **Audiência criada ao tratar publicação fica com `dueDate` nulo** (`PublicationsService::assign`) | Confirmado: `POST /activities` calcula o dia de Brasília do `startAt`; a atribuição de publicação não. A audiência aparece no calendário e no filtro da lista (que usam `startAt`), mas fica fora do resumo diário por e-mail (`alerts.dailyDigest` filtra `dueDate = hoje`), dos contadores de "Minhas atividades" e de todo filtro só por `dueDate`. | Na atribuição, `dueDate` = dia de Brasília do `startAt` para `HEARING` e `EVENT`, como em `ActivitiesService::dataOf`. Migração opcional para preencher as já criadas (`dueDate = ("startAt" AT TIME ZONE 'America/Sao_Paulo')::date` onde `dueDate` é nulo e `sourcePublicationId` não é). | Baixo. A migração toca dados de produção: rodar com conferência prévia da contagem. | `PublicationsTest`: atribuir com audiência às 14h de Brasília → `dueDate` no mesmo dia; o resumo diário da data inclui a audiência. |
| **Barreira de escrita no banco e nos jobs durante a troca de banco** | **Não é pendência.** Estava portada em `PgConnection::assertDatabaseAvailable` e `JobsService::checkDatabase`; o `docs/modulos/superadmin.md` estava desatualizado. | Nenhuma. Ganhou teste (`DatabaseAdminTest::test_barreira_na_conexao_e_nos_jobs_durante_a_troca`, `93c46a8`). | — | já existe |
| **Exportações sem limite** (`contacts/export`, `matters/export`) | Os dois têm teto, como o original: 20.000 contatos (422 `EXPORT_LIMIT_EXCEEDED`) e 5.000 processos (`REPORT_LIMIT_EXCEEDED`). Medido no teto: contatos 5,3 s e pico de ~343 MB, perto do `memory_limit` de 384 MB do PHP-FPM; processos 7,6 s e ~235 MB. Contatos com mais telefones, endereços e observações passariam do limite e responderiam 500. | Gerar a planilha em streaming (writer XLSX que grava linha a linha, como `openspout`) ou em job com download posterior, como a exportação de escritório; enquanto isso, ler os contatos em blocos (`chunkById`) em vez de um único `get()`. | Médio: troca a biblioteca da planilha; conferir formatação e larguras contra o arquivo atual. | Teste com 20.000 contatos que exige pico de memória abaixo de 256 MB e a mesma primeira linha e cabeçalhos do arquivo atual. |
| **`exportParties` com e-mail vazio** | Confirmado: a coluna E-mail sai vazia para parte com e-mail cadastrado (o código lê `.email`; o contato guarda `.address`). | Ler `address` (mantendo `email`, `value` e `number` como alternativas). | Baixo. | `MattersFlowsTest`: parte com e-mail → a coluna E-mail da planilha traz o endereço. |
| **`attachmentKeys` expostos na despesa** | Confirmado: `GET /expenses/:id` e a listagem devolvem as chaves internas do S3. Não dão acesso sem as credenciais do armazenamento, mas expõem a organização interna; o lançamento já as esconde e devolve `attachments` com `id`, `index` e `name`. | Fazer como no lançamento: remover `attachmentKeys` da resposta e expor `attachments` com id derivado. A interface não lê o campo (nenhuma ocorrência em `apps/web/src`). | Baixo a médio: é mudança de contrato para clientes de API. | `BillingTest`: resposta de despesa sem `attachmentKeys` e com `attachments`; download pelo índice continua funcionando. |
| **`deleteAccount` sem transação** (`FinancialSettingsService`, usado também nas contas da Efí) | Espelho de cobranças, extrato e conta são apagados em comandos separados, depois de conferir lançamentos e transferências sem bloqueio. Um lançamento criado no meio faz a FK recusar a exclusão da conta (500) depois de o espelho e o extrato já terem sido apagados. O espelho volta na próxima sincronização; o extrato só no sincronismo completo. | `Db::tx` com `SELECT ... FOR UPDATE` na conta, conferências e exclusões dentro da transação, e auditoria no mesmo commit. | Baixo. | `ChargesTest`: lançamento inserido entre a conferência e a exclusão (escuta de consulta, como em `AuthTest`) → 409 `ACCOUNT_HAS_ENTRIES` e espelho e extrato preservados. |
| **`createFiles` sem limpeza quando um arquivo do lote falha** (`DocumentsService`) | Os arquivos anteriores ficam gravados (S3 e `Document`) e a resposta é erro; repetir duplica. Se o objeto sobe e o INSERT falha, o objeto fica órfão e a cota já foi contada. O anexo de atividade já faz o certo (`ActivitiesTest::test_reverte_armazenamento_e_quota_quando_uma_parte_do_envio_falha`). | Inserir as linhas numa transação e, em erro, remover os objetos gravados e devolver a cota, como o anexo de atividade. | Baixo. | `DocumentsFilesTest`: lote de três com falha no terceiro → nenhum `Document`, nenhum objeto no MinIO, cota igual à de antes. |
| **`/app/integrations` pede `/financial/accounts` sem acesso financeiro** (frontend herdado; achado em 10.6) | 403 no console para supervisionado e colaborador; a tela segue funcionando. | `useAccounts(canFinance)` em `IntegrationsPage.tsx`. | Baixo. | Teste da tela (vitest) que exige nenhuma chamada a `/financial/accounts` sem `financial.access`. |
| **503 do cadastro de bancos ilegível sem `requestId`** (`DatabaseMaintenance`; achado em 10.4) | A resposta é `{ error: { code, message } }`, sem o `requestId` das demais e com os acentos escapados. Só atrapalha o rastreio pelo suporte. | Responder pelo renderizador de erros padrão. | Baixo. | `DatabaseAdminTest`: o 503 traz `error.requestId`. |

### 10.8 Resultado das suítes

| Suíte | Resultado |
| --- | --- |
| Backend (`php artisan test`) | **1221 passam, 0 falhas** (13.502 asserções, 313 s). Antes desta rodada: 1180 passavam e 7 falhavam num ambiente novo (6 por falta do bucket de teste e o `GlobalSeederTest`), com o `WorkspaceTest` dependendo da ordem das linhas. A primeira execução completa depois dos testes novos teve 1 falha, o `DocumentsDocxTest` (ordem de `Pessoas_atendidas` sem `ORDER BY`, que só aparecia sob a carga da suíte inteira); corrigido com teste determinístico (`Mantém a ordem das pessoas do atendimento no documento gerado`). `review/rodada-pendencias/suite_backend_final.clean.txt` |
| Relay (`node --test services/realtime/test.mjs`) | 3/3 |
| Frontend (vitest, contêiner descartável com `--memory 3g`, comando do README) | **96 arquivos, 546 testes, todos passam**. São 1 arquivo e 5 testes a menos que na §9.7 porque os testes do website saíram com ele (`e8e898c`). |
| Frontend (`tsc --noEmit -p tsconfig.json` em `apps/web`) | sem erros |

Testes novos desta rodada: `RlsCoberturaTest` (4), `CronIsolamentoTest` (4), `IsolamentoBancoTest` (7), `AsyncRecuperacaoTest` (3), `ReferenciasEntreEscritoriosTest` (14), `Revisao/SseCapacityTest` (3), `Revisao/MailTemplatesTest` (1), e casos em `InstallTest`, `MonitorsTest`, `SignaturesTest`, `SuperadminTest`, `DatabaseAdminTest` (3), `ReportsTest` e `DocumentsDocxTest`.

Dados criados no demo nesta rodada, todos com prefixo `REV-` no Silva: duas atividades (uma concluída), cinco anexos de atividade, dois anexos num lançamento existente (`REV-lanc-a.txt` e `REV-lanc-b.txt`) e um contato. O banco descartável `orvya_probe` (cadastro pelo signup de teste) fica no mesmo Postgres e pode ser apagado com `DROP DATABASE orvya_probe`. Nenhuma escrita de plataforma ou destrutiva foi feita no demo.

Artefatos: `review/rodada-pendencias/` (saídas das suítes, scripts e resultados da varredura de telas, capturas dos anexos e da conclusão).

---

## 11. Correções aprovadas da §10.7 (10/11/2026)

Aprovadas pelo responsável ("aprovo as correções da §10.7, execute todas"). Método igual ao das fases anteriores: um item por vez, um teste que falhava sem a correção (comprovado antes de corrigir), a suíte do módulo e, no fim, as suítes completas.

| Defeito | O que mudou | Teste (falhava antes) | Commit |
| --- | --- | --- | --- |
| Comentário com menção em registro → 500 | Categoria `TASK` para comentário em `RECORD`; comentário e avisos no mesmo commit (`notifyInTransaction`), SSE e e-mail depois do commit. | `ActivitiesTest::test_comentario_em_registro_avisa_mencionado_e_responsavel_uma_vez` e `test_falha_ao_avisar_nao_grava_o_comentario` | `b5a6463` |
| Encaixe automático em "A Fazer" nunca rodava | O controller confere o corpo recebido: sem `kanbanColumnId` nem `kanbanBoardId`, os campos saem da entrada e o encaixe roda; `null` explícito continua fora do kanban. O esquema não mudou: o `transform` do núcleo recebe o ausente como `null`, e o update (`partialObject`) já preservava a ausência. | `ActivitiesTest::test_criacao_sem_coluna_entra_em_a_fazer_e_null_explicito_fica_fora_do_kanban` | `3627502` |
| Audiência criada por publicação sem `dueDate` | Dia de Brasília do `startAt` para atividades com horário, informadas ou vindas de workflow; migration `2026_11_11_000000_backfill_publication_timed_due_date` preenche as já gravadas (só `HEARING`/`EVENT` com `sourcePublicationId` e dia nulo; aplicada no demo, onde não havia linhas afetadas). | `PublicationsTest::test_audiencia_e_evento_criados_pela_publicacao_tem_dia_e_entram_no_resumo` e `test_migration_preenche_o_dia_das_audiencias_antigas_de_publicacao`; o teste do workflow, que fixava o dia nulo, passou a esperar o dia | `09ef235` |
| Exportação de contatos perto do limite de memória | Novo `Core/Support/XlsxStream` (planilha gravada linha a linha, sem dependência nova), usado por `Reports::buildXlsx` em todas as planilhas; contatos lidos em blocos de 500 na mesma transação. Pico no teto com contatos pesados: **13 MB** (antes 315 MB). Arquivo conferido também pelo `openpyxl`. | `ContactsTest::test_exportacao_no_teto_cabe_com_folga_na_memoria` (e `test_planilha_exportada_tem_cabecalho_formatos_e_valores`, que passa com o gerador antigo e o novo) | `3e596f8` |
| E-mail vazio na exportação de partes | Lê `address` (mantém `value`, `number` e `email`). | `MattersFlowsTest::test_exportacao_de_partes_e_limite_das_impressoes` (fixava a coluna vazia) | `de05def` |
| `attachmentKeys` expostos na despesa | Resposta sem as chaves; `attachments` com `id` (hash estável, como no lançamento). Remoção aceita `?id=` e responde 409 `ATTACHMENTS_CHANGED` se o anexo da posição mudou; gravação condicional à lista lida. A tela de despesa envia o `id`. | `BillingTest::test_despesa_nao_expoe_chaves_e_remocao_confere_o_anexo` | `30c2781` |
| `deleteAccount` sem transação | Conferências e exclusões numa transação com a conta travada (`FOR UPDATE`); FK violada vira 409 `ACCOUNT_HAS_ENTRIES` e desfaz tudo. | `ChargesTest::test_excluir_conta_e_atomico_e_lancamento_concorrente_vira_409` (respondia 500 e perdia espelho e extrato) | `752a224` |
| `createFiles` sem limpeza | Objetos primeiro, linhas numa transação; em falha, remove os objetos gravados e devolve a cota reservada inteira. | `DocumentsTest::test_lote_com_falha_nao_deixa_documentos_objetos_nem_cota` | `516cb3a` |
| `/app/integrations` pedia contas sem acesso | `useAccounts(canFinance)`. | `integrations/IntegrationsPage.test.tsx` (vitest) | `e0623ff` |
| 503 do cadastro de bancos sem `requestId` | Os dois 503 do `DatabaseMaintenance` passam pelo `ExceptionRenderer` (envelope padrão, sem escape de acentos); o de manutenção mantém `Retry-After: 10`. | `DatabaseAdminTest` (requestId nos dois 503) | `ca5e072` |

**Mudanças de contrato** (todas aditivas ou em casos de erro): `attachments[].id` na despesa e o `?id=` opcional na remoção; `POST /activities` sem os campos de kanban passa a entrar em "A Fazer"; 409 em vez de 500 na exclusão de conta com lançamento concorrente; e o `requestId` nos 503 da troca de banco. A interface já envia `kanbanColumnId` ao criar atividade, então o comportamento da tela não muda.

### Resultado das suítes depois das correções

| Suíte | Resultado |
| --- | --- |
| Backend (`php artisan test`) | **1231 passam, 0 falhas** (13.583 asserções, 360 s). São 10 testes a mais que na §10.8. `review/rodada-pendencias/correcoes/suite_backend.clean.txt` |
| Relay (`node --test services/realtime/test.mjs`) | 3/3 |
| Frontend (vitest, contêiner com `--memory 3g`) | **97 arquivos, 548 testes, todos passam** (o arquivo novo é `integrations/IntegrationsPage.test.tsx`) |
| Frontend (`tsc --noEmit -p tsconfig.json`) | sem erros |

Conferência na interface depois das correções: integrações, faturamento, contatos, financeiro, documentos e área de trabalho como colaborador e como coordenador do Silva, sem erro de console nem resposta 4xx/5xx (o 403 de `/financial/accounts` em `/app/integrations` sumiu). A migration nova foi aplicada no demo e no banco de testes.

---

## 12. Defeitos dos logs do Horizon (10/11/2026, noite)

Item 1 da última revisão: dois defeitos vistos nos logs do Horizon da pilha local. Método igual ao das seções 10 e 11: causa com evidência, teste que falhava sem a correção (comprovado antes de corrigir), suíte do módulo e suíte completa. Ambiente igual ao da §10.1, com o `engine` ligado. Evidências (logs, `strace`, PIDs) em `review/rodada-pendencias/horizon/evidencias.md`.

| Defeito | Causa (evidência) | O que mudou | Teste (falhava antes) | Commit |
| --- | --- | --- | --- | --- |
| `read error on connection to redis:6379` a cada ~9 s, em `Redis->blPop()` ← `RedisQueue::retrieveNextJob` | A fila esperava `block_for` = 5 s numa conexão `default` com `read_timeout` = 5 s. Os dois prazos venciam juntos, o phpredis desistia da leitura e o `Worker` tratava a `RedisException` como conexão perdida (`causedByLostConnection`): o worker parava e o Horizon o recriava. Reproduzido por um `pop()` real numa fila vazia, que lançava a mesma exceção depois de 5,03 s. | `block_for` = 3 em `config/queue.php`. O `read_timeout` de 5 s continua valendo para os demais usos do Redis (sessão, cache, registros de jobs, SSE), e um job novo não espera mais por isso, porque o BLPOP volta assim que algo entra na fila. O custo é um BLPOP a cada 3 s por worker ocioso. | `Revisao/FilaRedisTest`: `block_for` ≤ `read_timeout` − 1 da conexão usada pela fila; três `pop()` reais numa fila vazia esperam `block_for` e voltam `null` (2 testes) | `71bd7d3` |
| `calculations.indices.tick` com "3s FAIL", "Worker STOPPED Interrupted" e "Worker interrompido" (`CalculationIndicesService.php:144`) a cada minuto, só dentro do worker | O SIGTERM vinha do **supervisor do Horizon**. Um log temporário no handler de `whileWorkerRuns` registrou signo 15 com `code` 0 (`kill()` de usuário) no worker filho do `horizon:supervisor` (PID 14). Um `strace -e kill` nesse processo mostrou um `kill(<pid>, SIGTERM)` por minuto, ~3 s depois da rajada de crons, e cada PID era o do worker que rodava o tick (303, 339, 381, 417, 453). Com `'balance' => 'false'` e `minProcesses` = 1, o `AutoScaler` ainda dimensiona o pool pela fila (`min(max, max(min, prontos))`): cresce na rajada do minuto e, com a fila vazia (o tick reservado não conta como pronto), volta a 1 terminando os workers mais antigos. A rotina repassa o SIGTERM como cancelamento (`onWorkerStopping` do original). Como a rodada abortada não grava o `backfillRetry`, o tick seguinte refazia o backfill e era terminado de novo, daí as 29 falhas em 29 execuções. **Descartados:** o 1a (a parada por conexão perdida não envia sinal), o `ReservationHeartbeat` (o filho só sonda o pai com o sinal 0, e o `strace` mostra o SIGTERM saindo do supervisor) e a imagem local (o comportamento está no Horizon, igual em qualquer imagem). | Pool fixo em `config/horizon.php`: `minProcesses` = `maxProcesses` (`HORIZON_PROCESSES`, 4 por padrão) e `'balance' => false` (booleano). O supervisor só termina workers quando o próprio Horizon encerra (deploy, `docker stop`, `horizon:terminate`), que é quando o cancelamento da rodada deve mesmo acontecer. | `Revisao/HorizonEscalaTest`: monta as opções de cada ambiente pelo `ProvisioningPlan` do Horizon, como o `horizon:supervisor`, e roda o `AutoScaler` real. Exige mínimo = máximo e nenhuma redução do pool com a fila vazia depois da rajada. Antes da correção, o `AutoScaler` pedia 4 → 3, um SIGTERM por rodada (2 testes). | `d10967f` |

**Conferência na pilha depois das correções.** Horizon reiniciado às 13:38:55, com o `backfillRetry` zerado para forçar a rodada longa que antes era morta aos 3 s. Às 13:39 o tick fez o backfill inteiro e terminou DONE em 40 s (a SELIC espera o timeout, sem rede externa). Até as 13:51:55 houve 12 ticks DONE, 0 `read error` e 0 "Worker interrompido", e os quatro workers seguiram com o mesmo PID durante toda a janela. A única falha foi às 13:44:02, `INDEX_SYNC_BUSY`: o tick das 13:43 ainda rodava (1 min 20 s), e a trava consultiva serializa as rodadas, como no original.

**Documentação.** `docs/modulos/calculos.md` (item "Cancelamento") e `docs/historico/portabilidade/DOCUMENTO_MESTRE.md` (pool fixo do Horizon).

### Resultado das suítes

| Suíte | Resultado |
| --- | --- |
| Backend (`php artisan test`) | **1235 passam, 0 falhas** (13.608 asserções, 335 s). São 4 testes a mais que na §11. `review/rodada-pendencias/horizon/suite_backend.clean.txt` |

Só o backend mudou nesta rodada; relay e frontend não foram tocados.

---

## 13. Defeitos herdados fora da lista aprovada (10/11/2026, noite)

Item 2 da última revisão: os defeitos do original que ficaram de fora da §10.7 e da §11, registrados nas pendências de `acesso.md`, `planos.md` e `processos.md`. Aprovados pelo responsável. O método é o mesmo das seções 10 a 12: um item por vez, um teste que falhava sem a correção (comprovado antes de corrigir), a suíte do módulo e, no fim, a suíte completa. O ambiente é o da §10.1. Esta rodada foi feita em paralelo com a da §12, sem tocar na fila Redis nem no cron de índices.

| Defeito | O que mudou | Teste (falhava antes) | Commit |
| --- | --- | --- | --- |
| `/me/help-tips/:key/dismiss`, `GET /me/onboarding` e `POST /me/onboarding/:module/:step` sem escritório ativo → 500 | As três operações conferem o escritório ativo antes de tocar nas preferências. Sem ele, respondem 403 `NO_TENANT` "Selecione um escritório para continuar.", a mesma recusa que o `AuthGuard` dá às rotas que exigem escritório (nova fábrica `Errors::noTenant()`, que o guard também passou a usar). **Escolhido 403, não 409**, porque é o código que o núcleo já usa para "sem escritório ativo". **Conferido no serviço em vez de tirar o `#[NoTenant]`**: sem o atributo, o guard também aplicaria `TENANT_BLOCKED`/`TENANT_READ_ONLY` às dicas num escritório suspenso, o que o original não faz. | `MeTest::test_dicas_e_onboarding_sem_escritorio_ativo_respondem_403_no_tenant`, que substitui o teste que fixava o 500 | `f8e8db7` |
| `previewCheckout` com preço negociado num ciclo sem linha no catálogo → 500 (`RuntimeException`) | 422 `VALIDATION_ERROR` no campo `cycle`: "Este plano não tem preço de tabela neste ciclo. Escolha outro ciclo ou fale com o suporte.", pelas rotas do escritório e do Super Admin. Não foi inventado um subtotal: a prévia mostra o desconto sobre o preço de tabela, e um acordo fora do catálogo precisa de revisão. O checkout com `quoteToken`, que é o que as telas enviam, passa pela mesma prévia e recebe o mesmo 422. | `SubscriptionTest::test_previa_com_preco_negociado_em_ciclo_fora_do_catalogo_responde_422` | `8d86d47` |
| FK diferida violada no commit → 500 | **Não era defeito atual.** O `ExceptionRenderer` já mapeia o SQLSTATE 23503 também para `PDOException` (o ramo existe desde a versão inicial), e a resposta é 409 `IN_USE`; a pendência estava desatualizada. O caso ganhou teste com uma FK diferida real numa requisição. Sem o ramo de `PDOException`, o teste responde 500 e falha (conferido removendo o ramo temporariamente). | `Revisao/FkDiferidaTest` (novo; passa sem mudança de código) | `1a3ab85` |
| Provisão sem percentual sai como 0 na exportação de valores | A célula "Provisão (%)" fica vazia: o `DemandsService` passa `null` em vez de `''`, que o `XlsxStream` convertia em 0 numa coluna numérica. Percentual informado, inclusive 0, continua saindo como número. A mudança fica no serviço para não alterar as demais planilhas. | `MattersFlowsTest::test_valores_recalculo_por_quem_ve_e_escrita_por_quem_edita`, que fixava o 0 (atualizado com comentário; lê a planilha com PhpSpreadsheet) | `b423d22` |
| `creditsRemaining` sempre 0 (instância automática) | **Campo sem uso, documentado e sem cálculo inventado.** Nenhuma tela o lê (`MatterSubFormModal` usa só `found` e `isMonitored`, e não há outra ocorrência no frontend nem nos e2e). Ele anda junto com `creditsUsed`, que é 0 em toda a API porque consultar não consome nada. Os dois sobram do antigo modelo de créditos de consulta. As vagas de monitoramento são outra cota e já saem em `GET /lawsuit-monitors/quota`. Preencher o campo com elas daria a ele um significado que nunca teve. Continua 0 e no contrato, com um comentário no código. | `MattersTest::test_instancias_recurso_manual_desdobramento_automatico_e_apensos` passa a fixar o 0, com o motivo; não há comportamento defeituoso para fazer falhar | `6e55370` |

**Mudanças de contrato** (todas em casos de erro): o 403 `NO_TENANT` em vez de 500 nas três rotas de dicas e onboarding sem escritório, e o 422 no campo `cycle` em vez de 500 na prévia do checkout (escritório e Super Admin). Mudou também o conteúdo de uma planilha: a coluna "Provisão (%)" fica vazia, e não mais 0, quando não há percentual. Nada muda na interface, que só chama dicas e onboarding com escritório e não monta preço negociado fora do catálogo.

**Documentação.** Os itens saíram das "Pendências" de `docs/modulos/acesso.md`, `planos.md` e `processos.md`, e o texto de "Divergências" desses módulos foi atualizado. `processos.md` ficou sem pendências abertas.

### Resultado das suítes

| Suíte | Resultado |
| --- | --- |
| Backend (`php artisan test`) | **1289 passam, 0 falhas** (14.200 asserções, 1.202 s), com o `engine` ligado e na `main` já com os commits que outras sessões publicaram durante esta rodada (§14, §15 e outros). Desta rodada são 2 testes novos (`SubscriptionTest` e `Revisao/FkDiferidaTest`); o teste de `MeTest` que fixava o 500 foi substituído, e os de `MattersFlowsTest` e `MattersTest` foram atualizados. `review/rodada-pendencias/herdados/suite_backend.clean.txt` |
| Suítes dos módulos, depois de cada item | `MeTest`, `AuthTest` e `OfficeTest`: 76. Assinatura, planos, cupons e faturamento: 76. `FkDiferidaTest`, `MattersTest` e `IsolamentoBancoTest`: 44. `MattersTest` e `MonitorsTest`: 64. Todos passam. |
| Pint e PHPStan nos arquivos alterados | Pint passa no arquivo novo. Nos arquivos existentes, os fixers acusados são os mesmos da versão anterior, então não vêm desta rodada. O PHPStan acusa um único erro, em `SubscriptionService::withLock` (linha 272), que já existia. |

O primeiro run completo, com o `engine` desligado como pedia a tarefa, teve 28 falhas: todas eram 503 de PDF e assinatura (`SignaturesTest`, `CalculationsTest`, `ReportsTest` e um caso de `ActivitiesTest`), e as duas de `ReportsTest` também falhavam na `main` sem estas mudanças. Ao contrário do que a tarefa supunha, esses testes chamam o `engine` de verdade. Com o `engine` ligado (imagem local sobre Ubuntu 25.10 com Node 22, como na §10.1), as 112 dessas suítes passam, e o número acima é dessa configuração.

Só o backend mudou nesta rodada. Relay e frontend não foram tocados, então vitest e `tsc` não foram rodados.

---

## 14. Comportamentos críticos sem teste (10/11/2026, noite)

Item 3 da última revisão. Para cada grupo, o teste novo foi rodado, depois o comportamento protegido foi quebrado de propósito (trava removida, ordem invertida, limpeza desligada etc.) para mostrar que o teste falha, e a quebra foi desfeita; cada commit descreve a sua prova. Ambiente igual ao da §10.1, com o `engine` ligado. Trabalho feito direto na `main`, em paralelo com outras sessões, sem tocar nos pontos delas. Esta seção substitui o que a §10.4 dizia sobre `auth-session-locks` ("não portado") e sobre a troca, a transferência e a cópia reais do `superadmin/database` ("sem teste").

### 14.1 Como a concorrência real foi testada

O trait novo `tests/Feature/ConcorrenciaReal.php` sobe um servidor `php -S` com vários workers (o mesmo php.ini do PHP-FPM e o banco de testes), segura um bloqueio do Postgres numa transação do próprio teste e só libera depois de conferir quem espera por quem, por `pg_blocking_pids` e `pg_locks` (inclusive o tipo da trava não concedida: `advisory` ou `transactionid`). Sempre que o código tem duas travas em sequência, o teste segura a segunda: a primeira requisição fica parada **dentro da transação, já com a primeira trava**, e a segunda requisição espera essa trava. É o que pega a troca da ordem dos bloqueios, e não só a remoção. A troca de banco usa outro desenho: o job roda num processo PHP separado (`tests/Support/database-transfer-worker.php`), como o worker.

### 14.2 Grupos cobertos

| Grupo | Casos | Prova de regressão (cada quebra desfeita) | Defeitos | Commit |
| --- | --- | --- | --- | --- |
| 3a. Sessões e login (`AcessoConcorrenciaTest`, 5) | três falhas de login simultâneas sobre 3 anteriores (contador 6, bloqueio progressivo de 5 min); dois convites pela última vaga (201 e 402, a segunda espera a trava dos vínculos da primeira); duas confirmações do mesmo código de login (200 e 422, uma sessão); duas do mesmo código de cadastro (um usuário, um escritório, uma sessão); desativação pelo Super Admin e login simultâneos (401, nenhuma sessão aberta) | login sem `lockIdentity` na falha (contador 4); sem a trava consultiva dos vínculos; sem reconferir a vaga sob a trava (201 e 201); ordem User → LoginChallenge invertida ou sem o `FOR UPDATE` da identidade; sem o `FOR UPDATE` do pré-cadastro; `startSession` sem `lockIdentity` (login 200 depois da desativação) | nenhum | `25a8206` |
| 3a. Baixa do Asaas (`AsaasConcorrenciaTest`, 1) | `PAYMENT_CONFIRMED` e `PAYMENT_RECEIVED` do mesmo pagamento ao mesmo tempo: o segundo espera a trava consultiva do primeiro; uma baixa, uma tarifa, um alerta | sem o `pg_advisory_xact_lock` do pagamento | nenhum | `565a69e` |
| 3a. Checkout (`AssinaturaConcorrenciaTest`, 1) | dois checkouts simultâneos do mesmo escritório: o segundo responde 409 `SUBSCRIPTION_BUSY` enquanto o primeiro está parado no banco; uma assinatura e uma fatura; repetir depois retoma a mesma fatura | trava do Redis sempre concedida (o segundo fica preso atrás do primeiro) | nenhum (ver 14.4) | `5a7c7c2` |
| 3a. Monitoramento (`MonitorsConcorrenciaTest`, 3) | duas importações do mesmo resultado (200 e 409, um processo); duas de resultados diferentes da mesma busca (as duas marcas gravadas); duas ativações com cota 1 (200 e 402) | sem a trava do número; sem o `FOR UPDATE` da busca (uma marca se perde); sem a trava da cota (a segunda ultrapassa) | nenhum | `8c98ee5` |
| 3b. Troca e transferência de banco (`DatabaseTransferTest`, 5; `DatabaseAdminTest`, +1) | banco descartável `orvya_xfer_<uid>` (dono `orvya`, `pg_trgm` e `unaccent`) cadastrado pelo painel, `pg_dump`/`pg_restore` do contêiner: troca com cópia (barreira 503 durante a cópia, dados copiados, origem preservada, sessões do destino revogadas menos a do operador, seleção nova, `DONE` na volta do worker); falha no meio por restauração recusada e por trava da origem fora do `lock_timeout` (seleção intacta, fila retomada, destino vazio, origem gravando); `recover` depois de `SIGKILL` no worker (recusado com o worker presente e, à parte, com o job ativo); edição, remoção da inativa, recusa de remover ou mudar a ativa e certificado de CA (válido, ilegível, texto e `"0"`) | middleware sem a barreira; falha sem retomar a fila; sem `resetSessions`; cópia sem reaplicar o `rls.sql`; `recover` sem cada uma das duas guardas; CA sem `openssl_x509_read`; remoção sem proteger a ativa; edição levando as senhas para outro banco; a barreira ainda valendo para `probe_*` | **1, corrigido** (14.3) | `4aa0104`, `a5a026a` |
| 3c. Comandos de recuperação (`MonitorsCliTest`, 2) | `monitoring:round <tenant>` simula sem gravar, `--apply` agenda e audita, repetir não agenda de novo; `monitoring:recover-alerts` numa janela própria simula sem avisar, `--apply` cria um aviso agrupado, repetir não duplica; argumentos inválidos mostram o uso | simulação da rodada gravando; rodada sem reconhecer o já pendente; simulação da recuperação avisando; `AlertsService` sem descartar andamentos já avisados | nenhum | `ab4f909` |
| 3c. `PUT /me/photo` (`MeFotoPutTest`, 1) | multipart montado à mão pelo servidor `php -S` (mesmo php.ini do PHP-FPM): grava, devolve os mesmos bytes, troca removendo o objeto anterior, recusa sem arquivo, formato inválido e acima de 5 MB | limite acima de 5 MB (422 em vez de 413); troca sem remover o objeto anterior | nenhum (ver 14.4) | `650d52c` |
| 3c. `GET /superadmin/dashboard` (`SuperadminDashboardTest`, 1) | `mrrSeries` com doze meses; mensal de 123,45, anual de 1.234,80 (102,90/mês) e PAST_DUE de 50,00 entram, cortesia, cancelada e excluída não; mês passado com dois snapshots próprios (vale o último); cache de 30 s | primeiro snapshot do mês; MRR com cortesia; anual sem dividir por 12; série de 11 meses | nenhum | `2842693` |
| 3c. Busca de documentos (`DocumentsTest`, +1) | `100%`, `%%`, `1_0%`, `o_s`, `_social_` e a barra invertida tratados como texto | sem `Db::likeEscape` | nenhum | `8775e28` |
| 3c. Composição do PDF (`compose.test.ts`, 11 → 13) | assinante que recusou e que não assinou: nada deles estampado, recusa com data e motivo na via e no relatório; documento de 15 páginas: rubrica (imagem ou iniciais) em todas, rodapé em todas, CPF, data e texto formatados, campo em página inexistente ignorado | carimbar quem não assinou; recusa sem motivo; rubrica com a imagem da assinatura; rodapé só na primeira folha; campo em página inexistente (TypeError) | nenhum | `d726cf1` |
| 3c. Efí em outras telas (`EfiTelasTest`, 4) | cancelamento e simulação pelo lançamento (homologação e produção); conciliação noturna `asaas.reconcile.tenants` (correção automática, divergência aberta e `APPLY_REMOTE` pelo painel); painel do carnê com o gateway real; contas Efí no Super Admin sem segredo | cancelamento sem ir à Efí; simulação sem aplicar o estado; conciliação sem correção automática; cancelar carnê sem parcelas em aberto; painel sem filtrar o provedor | nenhum | `909beab` |

Nenhum caso ficou com `markTestSkipped`: não apareceu defeito herdado nem que dependesse de decisão.

### 14.3 Defeito do porte corrigido

| Defeito | Causa | Correção | Teste (falhava antes) | Commit |
| --- | --- | --- | --- | --- |
| **A troca com cópia nunca terminava.** Toda operação `COPY_AND_SWITCH` real acabava `FAILED`. | Durante a cópia (status `COPYING`, manutenção ligada), `copyDatabase` reaplica o `rls.sql` no **destino** pela conexão `probe_owner_*` do `DatabaseProbe`. Essa conexão também é uma `PgConnection`, e a barreira de `assertDatabaseAvailable` só liberava a conexão chamada `owner`: os `ALTER`/`GRANT` no destino recebiam 503 `DATABASE_MAINTENANCE`. No original, o `database-probe.ts` usa clientes próprios, fora do `$use` do PrismaService, e a barreira só protege a origem. Os testes anteriores usavam `Process::fake` e não chegavam a essa etapa. | A barreira não vale para as conexões `probe_*` (verificação e cópia do destino), além da `owner`. A origem continua barrada (`pgsql`, `admin` e cópias como `admin_calculations_lock`). | `DatabaseAdminTest::test_barreira_nao_vale_para_as_conexoes_do_destino`; e a troca com cópia de `DatabaseTransferTest`, que terminava `FAILED` | `4aa0104` |

### 14.4 Observações (sem defeito)

- **Travas redundantes.** O `FOR UPDATE` do `LoginChallenge` fica atrás da trava da identidade, e o `FOR UPDATE` da busca de monitoramento, atrás da trava do número quando o resultado é o mesmo: removê-los sozinhos não muda o resultado. As provas usaram a trava que de fato serializa cada caso, e o teste de resultados diferentes cobre o `FOR UPDATE` da busca.
- **Checkout.** A contratação não usa `RequestIntent`: é serializada pela trava `lock:subscription:<tenantId>` no Redis (`SubscriptionService::withLock`), e o segundo pedido simultâneo recebe 409 na hora.
- **Corpo de PUT multipart.** Com `enable_post_data_reading = Off`, o PUT é lido por três caminhos redundantes: o `Request::createFromGlobals` do Symfony 7 (que chama `request_parse_body` em PUT, PATCH e DELETE), o `ParseRequest` com `Multipart` e o `request_parse_body` do `MeController`. Consequência latente: em PUT/PATCH o Symfony já preenche os arquivos, o `ParseRequest` não reinterpreta o corpo, e arquivos repetidos sem `[]` seguem a semântica do PHP (fica o último), não a do REV-003. Hoje nenhuma rota PUT/PATCH recebe vários arquivos (só `PUT /me/photo`, com um), então não há impacto.
- **Baixa manual da Efí.** A simulação de pagamento em homologação usa a baixa manual (`settle`), e o lançamento fica `RECEIVED_IN_CASH`, como a baixa em dinheiro do Asaas.

### 14.5 O que não deu para cobrir

| Ponto | Motivo |
| --- | --- |
| Prazo total da transferência (`TRANSFER_TIMEOUT_S`, 55 min) | Constante privada; simular exigiria mudar o código só para o teste. A falha por prazo coberta é a do `lock_timeout` da trava da origem, que passa pelo mesmo caminho de falha. |
| PHP-FPM propriamente dito no `PUT /me/photo` | O PHP-FPM do contêiner atende o banco do demo. O teste usa o servidor `php -S` com o mesmo php.ini, que lê o corpo pelo mesmo SAPI de entrada. |
| Efí, Asaas, PAdES e tribunais reais | Credenciais fora do escopo; tudo com `Http::fake`, `EfiFake` e gateways simulados. |

### 14.6 Resultado das suítes

| Suíte | Resultado |
| --- | --- |
| Backend (`php artisan test`) | **1270 passam, 0 falhas** (14.048 asserções, 539 s), com os commits das outras sessões publicados até `909beab`. São 25 testes novos desta seção (`AcessoConcorrenciaTest` 5, `AsaasConcorrenciaTest` 1, `AssinaturaConcorrenciaTest` 1, `MonitorsConcorrenciaTest` 3, `DatabaseTransferTest` 5, `DatabaseAdminTest` +1, `MonitorsCliTest` 2, `MeFotoPutTest` 1, `SuperadminDashboardTest` 1, `DocumentsTest` +1, `EfiTelasTest` 4). `review/rodada-pendencias/comportamentos-criticos/suite_backend.clean.txt` |
| Engine (`npm test` em `services/engine`, contêiner de build) | **21 arquivos, 124 testes, todos passam** (`compose.test.ts` com 13 casos); `tsc --noEmit` sem erros |

Relay e frontend não foram tocados. As saídas das provas de regressão estão em `review/rodada-pendencias/comportamentos-criticos/provas_de_regressao.txt`.

---

## 15. Suspeitas abertas: IP atrás de proxy, upload com campo inesperado e streams na manutenção (10/11/2026)

Item 4 da última revisão. Método igual ao das seções 10 a 12: cada suspeita confirmada ou descartada com evidência reproduzível; quando confirmada, teste que falhava sem a correção (comprovado antes de corrigir), suíte do módulo e suíte completa. Ambiente igual ao da §10.1, com o `engine` sobre Ubuntu 25.10 e o Node 22 do host. Os testes novos estão em arquivos próprios, para não colidir com as outras sessões. Evidências do demo em `review/rodada-pendencias/suspeitas/`.

| Suspeita | Evidência | Conclusão | O que mudou ou proposta | Teste | Commit |
| --- | --- | --- | --- | --- | --- |
| **4a. IP do cliente atrás de proxy ou CDN** | O nginx não mexe no `X-Forwarded-For` que vai ao PHP-FPM, mas no FastCGI o `REMOTE_ADDR` é quem conectou ao nginx (`fastcgi_param REMOTE_ADDR $remote_addr` do `fastcgi_params`), e o Symfony o acrescenta à cadeia. Dá o mesmo resultado do original (Node atrás de `proxy_pass` com `$proxy_add_x_forwarded_for` e `trust proxy 'loopback, linklocal, uniquelocal'`). No demo, com o curl do host (chega pelo gateway 172.18.0.1) e `X-Forwarded-For: 127.0.0.1`: com o padrão, a sessão grava `127.0.0.1` e 12 logins errados passam sem 429 (o IP é isento); com `TRUSTED_PROXIES=172.18.0.11/32`, o mesmo curl grava `172.18.0.1` e a 11ª tentativa recebe 429. O nginx repassou o cabeçalho sem mudança nos dois casos. | **Defeito do porte descartado.** O nginx do projeto não precisa sobrescrever o cabeçalho, e um cliente público direto no nginx não forja o IP. **Herdado e dependente da produção:** cliente de rede privada, ou proxy reverso que repasse o cabeçalho sem acrescentar, escolhe o IP; atrás de CDN pública, todos ficam com o IP da CDN. | `config/trustedproxy.php` lê `TRUSTED_PROXIES`; vazio, valem as mesmas faixas privadas de antes (padrão inalterado). Repassado pelo `docker-compose.yml` e documentado no README ("Outro servidor"): o proxy reverso precisa acrescentar ou sobrescrever o cabeçalho, como restringir à rede do Docker, como incluir as faixas da CDN, e por que não usar `*` (no Laravel, `*` confia em qualquer origem: vale a primeira entrada, que o cliente escolhe). **Decisão do responsável:** conferir a topologia da produção (há CDN? o nginx é alcançável por rede privada sem o proxy?) e definir `TRUSTED_PROXIES`. *Risco:* uma lista sem a rede do Docker faz o relay e o proxy do host aparecerem como cliente. | `Revisao/ProxyIpTest` (8): IP gravado na sessão em seis cadeias; limite de login com `127.0.0.1` forjado (público → 429, rede privada → isento, `TRUSTED_PROXIES` restrito → 429); faixas configuráveis com o padrão de antes (o último falhava antes) | `aafde4c` |
| **4b. Upload com nome de campo inesperado** | Mapa pelo inventário (`docs/historico/portabilidade/inventario/rotas.json`): `FileInterceptor('file')` em import de contatos e de índices, foto do perfil (POST e PUT), certificado do escritório e da Efí e imagem do terminal do Ops; `FilesInterceptor('files', 20)` nos anexos de lançamento; `FileFieldsInterceptor` (`files` até 5, `file` até 1) no upload de assinatura; `AnyFilesInterceptor` em documentos, despesas, atividades e modelos. Multipart montado à mão: as rotas dos três primeiros tipos respondiam 422 (sem arquivo no campo esperado) ou seguiam ignorando o arquivo do outro campo e o segundo arquivo. A interface sempre usa o campo esperado (`apps/web/src`, 13 envios) e não depende do 422. | **Confirmada**, divergência do porte. | `UploadFile::expect(request, [campo => maxCount], maxFiles)`: 400 antes de qualquer outra validação, como o multer, no envelope do projeto (`BAD_REQUEST`, "Requisição inválida."). Usado por `Controller::uploaded` (só rotas de `FileInterceptor`), pelos anexos de lançamento e pelo upload de assinatura (antes do `assertFeature`, como o interceptor antes do handler). A imagem do Ops, com `limits.files: 1`, responde "Too many files" no segundo arquivo, como o busboy. `nome[]` conta como `nome`, porque o cliente web envia assim os campos repetidos; o original recusaria. As rotas de `AnyFilesInterceptor` não mudam. Mudança de contrato só em erro (422 ou arquivo ignorado → 400). | `Revisao/UploadCampoTest` (5): quatro falhavam antes com 422 | `484e3d8` |
| **4c. Streams de tempo real na manutenção de banco** | (1) `events/authorize` e `internal/realtime/check` recebem o 503 `DATABASE_MAINTENANCE` (não estão nas exceções do middleware). (2) O relay fechava o stream sem `retry`, reconectava em 5 s e repassava o 503 da abertura; com status diferente de 200 o EventSource desiste de vez (`apps/web/src/modules/alerts/live.ts` não reabre), e a aba ficava sem tempo real até recarregar. (3) O stream PHP de contingência só passava pelo middleware na abertura: no teste, 12 s de eventos publicados durante a manutenção chegaram todos. Na prova no demo, já com as duas primeiras correções, o relay ainda entregou dois eventos publicados 1 s depois do início, pelo cache de 5 s da checagem, e o 503 guardado encerrou o primeiro stream aberto depois do fim. | **Confirmada** nos dois caminhos. | Relay: 503 na checagem fecha com `retry: <Retry-After>` (10 s); 503 na abertura responde 200 `text/event-stream` só com o `retry`; cada evento tem checagem própria (só aproveita uma em andamento; os heartbeats das abas seguem compartilhando a boa por 5 s), e recusa e 503 não ficam guardados. PHP: `DatabaseMaintenance::blocked()` expõe a barreira; o `EventStream` confere antes de cada evento e a cada volta do laço (até 5 s) e fecha com o mesmo `retry`; a abertura de `GET /events/stream` na manutenção responde 200 só com o `retry`. Prova no demo (stream pelo nginx, operação de manutenção num diretório de controle de teste só no `app`, volume do demo intacto): o evento publicado durante a manutenção não sai e o stream fecha em 1,0 s pelo relay e em 0,9 s pelo stream PHP (relay parado); a abertura recebe 200 com `retry: 10000`; as rotas comuns seguem com 503; depois da manutenção, stream e evento voltam. | `services/realtime/test.mjs` (relay com PHP e Redis falsos): 503 antes de um evento, no heartbeat e na abertura, sessão revogada sem retry, evento com o cache ligado e stream novo depois do 503 (cinco falhavam antes). `Revisao/RealtimeManutencaoTest` (3), com diretório de controle próprio: 503 nas rotas internas, abertura com 200 e só o retry, e servidor HTTP real com stream que fecha sem entregar os eventos e reconecta depois (os dois últimos falhavam antes) | `4e03025`, `0addc4a`, `5ca892b` |
| **Achado lateral: relay cheio respondia 503** | Com `MAX_STREAMS` atingido, o relay respondia 503 `STREAMS_BUSY`. O `error_page` do nginx não troca a resposta do relay pelo stream PHP (só vale para erros do próprio nginx), e o EventSource desistia de vez. | **Confirmado**, defeito do relay (não existe no original). | 200 com `retry` aleatório entre 10 e 20 s, como o pool PHP cheio (REV-001). | `services/realtime/test.mjs` (`MAX_STREAMS=1`; falhava com 503) | `0d12c5f` |

**Documentação.** README ("Outro servidor", `TRUSTED_PROXIES`), `docs/historico/portabilidade/DOCUMENTO_MESTRE.md` (tempo real na manutenção), `docs/historico/portabilidade/GUIA_DE_PORTABILIDADE.md` (interceptors de upload), `docs/modulos/superadmin.md` ("Processos residentes" e "Pendências") e `docs/modulos/acesso.md` (pendência do IP para decisão). A §6 aponta para esta seção.

### Resultado das suítes

| Suíte | Resultado |
| --- | --- |
| Backend (`php artisan test`) | **1272 passam, 0 falhas** (14.045 asserções, 434 s), com o `engine` ligado. Inclui os 16 testes novos desta rodada e os das outras sessões já na `main`. Depois do último rebase, os testes afetados (os três arquivos novos, `RealtimeTest`, `AlertsStreamTest`, `DatabaseAdminTest` e `MultipartTest`) foram rodados de novo: 40/40. `review/rodada-pendencias/suspeitas/suite_backend.clean.txt` |
| Relay (`node --test services/realtime/test.mjs`) | **11/11** (eram 3) |
| Frontend | não mudou nesta rodada (o teste de nginx planejado para o 4a ficou sem objeto com o defeito descartado) |

---

## 16. Decisões que deixavam o porte diferente do original (10/11/2026)

Item 5 da última revisão: decisões registradas nas fases anteriores que ainda deixavam o porte diferente do original. Método igual ao das seções 10 a 12: um item por vez, um commit por item, e toda mudança de código com um teste que falhava sem ela (comprovado antes de corrigir), a suíte do módulo e, no fim, as suítes completas. Ambiente igual ao da §10.1, com o `engine` ligado (imagem local sobre a do backend, porque o Docker Hub limitou o download do Ubuntu); sem fontes externas.

| Item | Decisão | O que mudou | Teste | Commit |
| --- | --- | --- | --- | --- |
| 5a. REV-022, lease do webhook do Asaas | Renovar, como o heartbeat de 30 s do original, com o desenho do `Core/Jobs/ReservationHeartbeat`. | Novo `Asaas/WebhookLease`: depois do claim, um processo-filho renova `lastAttemptAt` a cada 30 s por CAS no dono atual (`status` PROCESSING, `attempts` e o `lastAttemptAt` vigente), com conexão própria ao banco, e manda cada token gravado ao pai por um socket. O pai para o filho com SIGTERM, espera o fim da renovação em curso (até 10 s; depois, SIGKILL) e faz o CAS final com o último token. Pai morto: o filho é adotado, para de renovar e a lease vence. Outro worker no meio: a renovação não grava e o filho para. CAS e sweep de 10 min mantidos (`WebhooksService::LEASE_SECONDS`). Sem `pcntl` (PHP-FPM), sem renovação. | `Revisao/WebhookLeaseTest` (4, processos de verdade, renovação a cada 1 s e lease de 3 s): handler de 7 s não é retomado pelo sweep aos 5 s e conclui com o token renovado (falhava: o sweep retomava); dono morto por SIGKILL → o filho para e o sweep retoma; falha depois de renovar volta a `RECEIVED`. | `6e2a1cc` |
| 5b. Datas fora do ISO (`Js::date`) | Portar o `DateParser` do V8 inteiro (Node 22.23.4, a versão do original) em vez de um subconjunto. | Novo `Core/Support/V8DateParser`: unidades UTF-16, ISO do ES5 e parser legado (palavras antes do número, parênteses, `n:`, mês e fuso por nome, am/pm, ano de dois dígitos, MakeDay, limites de ±8,64e15 ms). Sem fuso é UTC, o fuso do servidor do original. `Js::date` usa o parser. Diferencial: 420 mil cadeias aleatórias contra o Node 22.23.4 com `TZ=UTC`, 0 divergências. | `tests/Unit/V8DateParserTest` (3; 1.296 casos de referência gerados por `scripts/tools/v8-date/generate.mjs`): com o `Js::date` antigo, 504 divergências e os 3 falhavam. | `c0c28fd` |
| 5c. Divergências aceitas da paridade | Datas: 5b. `{}` em número com `preprocess`: corrigir no núcleo. Assistente e REV-014: manter, com o motivo explícito. | `Schema::parseTransform`: depois de uma função de `Z::preprocess`, `JsonShape::restore` devolve a forma original onde a função não mexeu (`[]` vindo de `{}` volta a objeto, inclusive em chaves repassadas), e o `{}` chega ao número como `NaN`, como no zod. A função continua recebendo array; o `transform` comum não muda. | `Revisao/PreprocessObjetoVazioTest` (3): os dois casos de `{}` eram aceitos como 0 e passam a "esperado número, recebido NaN"; lista vazia continua 0. | `e480eca` |
| 5d. IPC-IBGE sem valores | Nenhuma fonte com formato já tratado pôde ser confirmada sem acesso externo: tornar o estado explícito e registrar a proposta. | `GET /calculations/indices` com `available` e `unavailableReason` (aditivo); o cálculo responde 422 `SERIES_UNAVAILABLE` ("O índice IPC-IBGE (extinto) está indisponível: não há fonte com a série histórica. Escolha outro índice.") em vez de `SERIES_LOADING`; a tela mostra "IPC-IBGE (extinto) — indisponível" desabilitado, com o motivo. Proposta de fonte em `docs/modulos/calculos.md`. `CalculationIndicesService` e o tick não foram tocados. | `CalculationsTest::test_ipc_ibge_sem_fonte_aparece_indisponivel_e_nao_fica_carregando` e `calculations/CalculationPage.test.tsx` (2), que falhavam. | `32954cd` |
| 5e. REV-019 e REV-020 (centavos) | Decisão definitiva; o código não muda. | `docs/modulos/asaas.md` e `planos.md` com os exemplos e o caminho para reverter: honorário de 10,10 com 5% retido grava 9,60 nos dois caminhos (o original, 9,59 no webhook e 9,60 na baixa manual); troca de mensal de 139,90 para anual de 249,00 com 21 de 28 dias cobra 144,08 (o original, 144,07, porque em float chega a `144.07499999999998863`). As 46 divergências em 43.904 combinações foram conferidas de novo. | — | `49899d8` |

### Divergências aceitas da paridade

| Categoria | Antes | Depois | Por quê |
| --- | ---: | ---: | --- |
| Campos do assistente no cupom | 181 | 176 | Mantidas por decisão do responsável (o assistente foi removido): o zod devolve os padrões `assistantEnabled: false` e `assistantGuidance: null` que o PHP não tem. As 5 que saíram eram `validUntil` com data legada (`"0"`, `"1"`, `"2"`, `"00000000000"`, `"Etc/GMT+3"`), classificadas por engano nesta categoria e resolvidas pelo 5b. |
| Limite de 12 dígitos (REV-014) | 6 | 6 | Mantidas, correção de defeito: o original aceitava e o banco respondia 500. |
| Datas não ISO aceitas pelo V8 | 6 | 0 | Resolvidas pelo 5b. |
| `{}` em número com `preprocess` | 6 | 0 | Resolvidas pelo 5c; nenhum outro caso de `schemas.json` passou a divergir. |
| `deathDate` ausente × `null` | 1 | 1 | Fora das quatro categorias, já registrada na §8: sem efeito, o serviço grava `null` nos dois casos. |
| **Total** | **200** | **183** | |

As fixtures de `schemas.json` não foram regeneradas (o gerador depende do código original, ausente aqui); só `accepted.json` mudou.

### Resultado das suítes

| Suíte | Resultado |
| --- | --- |
| Backend (`php artisan test`, com o `engine` ligado) | **1287 passam, 0 falhas** (14.167 asserções, 1.187 s), na `main` com as seções 14 e 15 das outras sessões. Antes desse rebase: 1271 passam, 0 falhas. Depois do rebase final, que trouxe a §13, os testes afetados (Subscription, Me, Matters, MattersFlows, FkDiferida, os quatro arquivos desta seção, Calculations e Asaas) foram rodados de novo: 167/167. Os 11 testes novos desta seção: `Revisao/WebhookLeaseTest` (4), `Unit/V8DateParserTest` (3), `Revisao/PreprocessObjetoVazioTest` (3) e um em `CalculationsTest`. O `WebhookLeaseTest` falhou uma vez em seis execuções seguidas (o sweep global pegava o evento que o teste de falha deixa em `RECEIVED`); corrigido no teste (`c9494ee`) e verde em quatro execuções seguidas e na suíte completa. |
| `ParidadeContratosTest` | 2 passam; **183** divergências aceitas (eram 200). |
| Frontend (vitest, contêiner com `--memory 3g`) | **98 arquivos, 550 testes, todos passam** (o arquivo novo é `calculations/CalculationPage.test.tsx`). |
| Frontend (`tsc --noEmit -p tsconfig.json`) | sem erros |

**Documentação.** `docs/modulos/asaas.md` (a divergência da lease deixou de existir; REV-019 definitivo), `planos.md` (REV-020 definitivo) e `calculos.md` (IPC-IBGE indisponível e proposta de fonte). A limitação "`Js::date` reconhece só ISO" da §8 foi retirada, com nota apontando para cá.
