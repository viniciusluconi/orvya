# Revisão de contratos de API: acesso e rotina jurídica (prefixo CTA)

> Status: concluído (revisão de 09/11/2026).

## 1. Escopo

Módulos: auth, me, office, tenants, workspace, contacts, matters, consultations, activities, kanban, workflows, alerts, dashboards, reports, search, ical, portal.

Feito:
- Cruzamento rota a rota de `bodySchema`/`querySchema` do inventário (`docs/inventario/rotas.json`) com o que cada método PHP passa a `body()`/`query()`/`zb()` (`review/contratos-rotina/schema_map.py`, saída em `schema_map.out`, 235 rotas). Todas as rotas com schema no original usam o schema equivalente no PHP. As rotas `raw` de matters usam `zb()` no original e `MattersUtil::zb()` no PHP (mesmo schema e caminho com colchetes). `tenants` não tem rotas HTTP próprias.
- Comparação **diferencial automatizada** dos schemas: os schemas Zod originais (cópia de `packages/shared/src`, empacotada com o esbuild e o zod@4.6.7 do lockfile, sem executar nada em `/root/orvya`) e os schemas PHP rodam sobre o mesmo corpus de casos de borda (campo ausente, null, vazio, espaços, número como string, datas inválidas, enums inválidos, campo extra, limites -1/=/+1 em ASCII e com caracteres astrais). Harness em `review/contratos-rotina/harness/`.

- Saídas conferidas no demo (coordenador@silva.demo e cliente@silva.demo) contra o mapeamento do serviço original: `/auth/me`, `/me/profile`, `/me/preferences` (o `icalToken` só sai fora em impersonação, igual ao original), `/me/ical-url`, `/office`, `/office/usage`, `/office/members`, `/contacts` (lista), `/consultations` (lista), `POST /matters/search`, `/search`, `/suggest`, `/alerts`, `/alerts/counts`, `/dashboards/*`, `/workspace/*`, `/dashboards/my-activities`, `/kanban/boards`, `/workflows`, `/holidays`, `/movements`, `/portal/*`, `/reports/:type/count`, `/ical/:token.ics` (CRLF, dobra em 75 octetos e escape iguais ao original). Paginação (`items`/`nextCursor`/`total`, cursor base64url `{"o":n}`), datas ISO com milissegundos e `Z`, datas puras `AAAA-MM-DD` (via `isoOf`), decimais como string (`Decimal.toString()`, ex.: `"195800"`), formato de erro `{error:{code,message,details:{fieldErrors},requestId}}`: sem divergência encontrada.
- Bordas de query conferidas com curl: `limit=0`, `limit=abc`, `limit` repetido, `types=FOO`, `q[]=a`, `period=abc`, `filters` inválido ou repetido em reports — todas com 422 e mensagem igual à do Zod.
- Chamadas do frontend com prefixo em variável nos meus módulos (`HearingSuggestions.tsx` `suggestionPath`, `TitleItemModal.tsx` `titleItemsPath`): rotas existem.

Não verificado (tempo/escopo): saída campo a campo de todas as ~235 rotas (fiz amostragem das principais listas e detalhes); exportações XLSX/PDF (só status); upload multipart de atividades e foto; fluxos de Google (provedor externo); `GET /events/stream` (SSE); escrita em membros/portal-clients (evitei mexer em contas compartilhadas).

## 2. Problemas

### CTA-01 — Limites de tamanho de texto contados em unidades UTF-16; o Zod 4.6.7 do original conta code points (média)

- Módulo: núcleo de validação, afeta **todos** os `min`/`max`/`length` de texto de todos os módulos.
- PHP: `backend/app/Core/Support/Js.php` (`Js::length`, usado por `backend/app/Core/Validation/Schema.php:647` em `checkLength`).
- Original: `zod@4.6.7` (versão travada em `/root/orvya/pnpm-lock.yaml` e no `frontend/pnpm-lock.yaml`), `v4/core/checks.js` `$ZodCheckMaxLength`/`$ZodCheckMinLength`/`$ZodCheckLengthEquals`: "Strings are measured in Unicode code points, not UTF-16 units".
- O que acontece: um texto com emoji (ou qualquer caractere fora do BMP) conta 2 por caractere no PHP e 1 no original/frontend. Ex.: `max(60)` com 31 emojis passa no frontend e no original e é recusado pelo Laravel com 422; `min(32)` com 16 emojis é recusado no original e aceito no PHP (tokens de login/cadastro).
- Evidência: `python3 review/contratos-rotina/harness/diff.py review/contratos-rotina/harness/cases_auth.json` → divergências em todos os campos com limite, p.ex. `loginCodeVerifySchema token="😀"*16`: TS `too_small`, PHP `success`. Teste mínimo: `node -e "const {z}=require('zod');console.log(z.string().max(16).safeParse('😀'.repeat(16)).success)"` → `true` (no PHP, `Schemas::...->max(16)` recusa).
- Confirmação no demo: `req POST /task-lists '{"name":"REV-😀…(30 emojis)"}'` (34 code points, 64 unidades UTF-16; `max(60)`) → `HTTP 422 {"path":"name","message":"Máximo de 60 caracteres"}`; o original e o frontend aceitam.
- Correção: `Js::length` deve contar code points (`mb_strlen($s, 'UTF-8')`), já que a semântica do Zod em uso é essa. Risco baixo; ajustar o comentário "contagem UTF-16" e testes que assumam UTF-16.

### CTA-02 — Objeto JSON vazio `{}` e lista vazia `[]` são indistinguíveis na validação (baixa)

- PHP: `backend/app/Core/Http/Middleware/ParseRequest.php:28` (`json_decode(..., true)`) + `Schema::parseObject`/`parseRecord` (aceitam `[]` como objeto) e `parseArray`.
- O que acontece: `{"attribution": []}`, `{"fieldChoices": []}`, `{"bankAccount": []}` etc. são aceitos como objeto vazio (o original responde 422 "expected object, received array"); `{"name": {}}` gera "received array" e um segundo erro de tamanho ("expected array to have >=N items") que o original não gera.
- Evidência: harness, `signupSchema attribution=[]`: TS `attribution: expected object, received array`; PHP `attribution.sources: expected array, received undefined`.
- Correção: decodificar o corpo preservando objetos (`json_decode` sem `assoc` e converter `stdClass` recursivamente com marcação), ou aceitar a divergência. Risco médio (toca todo o parsing); impacto real pequeno.

### CTA-03 — Criar atividade com `startAt`/`endAt` inválido devolve 500 em vez de 422 (média)

- Módulo: activities. Rota: `POST /activities` (formulário de atividade; também afeta qualquer cliente de API).
- PHP: `backend/app/Core/Shared/Schemas/Activities.php` `validateActivityByType()` (`Carbon::parse($a['endAt'])->lt(Carbon::parse($a['startAt']))`), chamado pelo `superRefine` de `activityCreate()`.
- Original: `packages/shared/src/schemas/activities.ts` `validateActivityByType`: `new Date(a.endAt) < new Date(a.startAt)`; com texto inválido o `Date` é `Invalid Date`, a comparação é `false` e a resposta é 422 só com `startAt: Data/hora inválida`.
- Por quê: o erro de formato do `datetime()` não aborta (no Zod e no port), então o `superRefine` roda com a string bruta; `Carbon::parse('abc')` lança `InvalidFormatException`.
- Evidência:
  ```
  req POST /activities '{"type":"EVENT","title":"REV-x","startAt":"abc","endAt":"2026-03-10T11:00:00-03:00","responsibleId":"<id>"}'
  → HTTP 500 {"error":{"code":"INTERNAL",...}}
  req POST /activities '{"type":"TASK",...,"startAt":"2026-03-10T10:00:00Z","endAt":"amanha"}'  → HTTP 500
  log: Carbon\Exceptions\InvalidFormatException: Could not parse 'amanha'
  ```
  Com `" x "` o Carbon interpreta como fuso e o PHP devolve um erro a mais (`endAt: O término deve ser após o início`) que o original não devolve. No harness: 73 casos de `startAt` e 73 de `endAt` com exceção.
- Correção: na comparação, só parsear quando ambos passam em `Dates`/regex de datetime (ou `try { } catch` tratando como `Invalid Date` = sem erro). Risco baixo.

### CTA-04 — Datas e data/hora com `\n` no final são aceitas (baixa)

- Núcleo: `backend/app/Core/Shared/Dates.php:23` (`isValidISODate`, regex sem `D`) e `Schema::datetimeRegex()`/`email()` em `backend/app/Core/Validation/Schema.php:158,792` (sem `D`). Em PCRE, `$` casa antes de um `\n` final; em JS não.
- Afeta todo `isoDate`/`optIsoDate`/`isoDateTime`/`datetime()` (contatos, atividades, consultas, feriados, fluxos, andamentos, filtros de processos, alertas…). O original recusa com 422 "Data inválida".
- Evidência: `req POST /contacts '{"name":"REV-nl-birth","birthDate":"1990-01-02\n"}'` → 201 (criado; o Carbon descarta o `\n`); `req POST /workflows/preview '{"baseDate":"2026-03-10\n","steps":[{"days":2}]}'` → 200 com `"baseDate":"2026-03-10\n"` ecoado; `GET /activities?from=2026-03-10%0A` → 200 (original: 422). Harness: `holidaySchema date`, `movementSchema date`, `consultationNoteSchema occurredAt` etc.
- Correção: acrescentar `D` nas três regex. Risco nulo.

### CTA-05 — Mensagens de erro diferentes do original em alguns campos (baixa)

O frontend mostra `fieldErrors[].message` ao lado do campo; nestes casos o texto difere:
- Schemas com erro no construtor (`z.string({ error: 'Obrigatório' })`, `z.coerce.number({ error: 'Obrigatório' })`): no Zod 4 essa mensagem vale para **todas** as falhas do schema sem mensagem própria, inclusive `max`. O PHP (`Schema::issue()` usa só o erro do check) devolve a mensagem padrão em inglês. Ex.: `PUT /me/profile` com `name` de 121 caracteres → original "Obrigatório", PHP "Too big: expected string to have <=120 characters"; idem `certificateSchema.label` (>100), `demandSchema.subject` (>300), `kanbanColumn.position` (>99).
- `holidaySchema.uf` (`length(2)`): original "…exactly 2 characters", PHP "…>=2 characters" (`Messages::size` ignora `exact`).
- `rescheduleSchema` com `date:"0"`: PHP acrescenta "Obrigatório" (`empty("0")`).
- União com `undefined` em `activityUpdateSchema.dueDate` inválido: original "Invalid input", PHP "Data inválida".
- Regex: mensagem padrão inclui o modificador (`…/^[A-Za-z0-9_-]{43}$/D`).
- Correção: em `Schema::issue()`, cair em `$this->error` antes de `Messages::for`; tratar `exact` em `Messages::size`. Risco baixo.

### CTA-06 — `timezone` com deslocamento (`+03:00`) é recusado em `PUT /me/preferences` (baixa)

- PHP: `backend/app/Core/Shared/Schemas/Office.php` `isValidTimeZone()` aceita só identificadores IANA; o original usa `new Intl.DateTimeFormat('pt-BR', { timeZone })`, que no Node 22 aceita deslocamentos (`+03:00`). O seletor do frontend só oferece IANA, então o impacto é só para clientes de API. Harness: `preferencesSchema timezone="+03:00"` TS ok, PHP 422.

## 3. Divergências de contrato

| Rota | Campo | Original/frontend | Laravel |
|---|---|---|---|
| todas com limite de texto | `min`/`max`/`length` | code points | unidades UTF-16 (CTA-01) |
| `POST /task-lists` | `name` = "REV-"+30 emojis | 201 (34 code points ≤ 60) | 422 "Máximo de 60 caracteres" |
| `POST /activities` | `startAt`/`endAt` texto inválido | 422 | 500 (CTA-03) |
| todas com data | `"AAAA-MM-DD\n"` | 422 | aceito (CTA-04) |
| `POST /contacts/merge`, `PUT /me/preferences`, `POST /matters/bulk`… | objeto enviado como `[]` | 422 | aceito/erro diferente (CTA-02) |

## 4. Suspeitas a confirmar

- `ContactsService::where()` usa `! empty($q['notificationType'])`; com `notificationType=0` o original filtra (`'0'` é truthy em JS, resultado vazio) e o PHP ignora o filtro. Caso irrelevante na prática (o frontend envia enums).
- `Schema::parseUnion` reproduz a regra do Zod de devolver os erros da única opção não abortada; em uniões aninhadas (`partialObject` + `dateOrNull`) a mensagem já diverge (CTA-05), outras uniões aninhadas podem divergir também.


## 5. Dívidas de teste

- Não há teste que compare os schemas PHP com os Zod originais. O harness desta revisão (52.190 casos, 17 módulos, ~95 schemas) mostrou que o port é quase todo fiel, e pode virar teste de contrato no CI (rodar `diff.py` e exigir zero divergências fora de uma lista de exceções).
- Faltam testes de `POST /activities` com `startAt`/`endAt` malformados (CTA-03), de limites com caracteres astrais (CTA-01) e de datas com `\n` final (CTA-04).

## 6. Arquivos criados

- `review/contratos-rotina/schema_map.py`, `schema_map.out`
- `review/contratos-rotina/env.sh` (sessões curl com jar próprio em `review/contratos-rotina/.jars/`, para não sobrescrever os jars compartilhados)
- `review/contratos-rotina/harness/`: `run_ts.cjs` (schemas Zod originais), `run_php.php` (schemas PHP, executado com `php -r` no container), `diff.py` (compara), `gen_cases.py` (corpus), `filt.py` (filtra divergências já explicadas), `cases_*.json`, `out_all.txt`, `out_all_filtered.txt`; cópias de `zod@4.6.7`, `decimal.js`, binário `esbuild` e `packages/shared/src` (lidos de `/root/orvya`, nada executado lá).
- Uso: `python3 review/contratos-rotina/harness/gen_cases.py review/contratos-rotina/harness/cases_all.json && python3 review/contratos-rotina/harness/diff.py review/contratos-rotina/harness/cases_all.json > out_all.txt && python3 review/contratos-rotina/harness/filt.py out_all.txt`
- Dados criados no demo: contato `REV-nl-birth` (Silva). Nenhum teste PHPUnit criado.
