# services/engine

Serviço em Node 22 + TypeScript que concentra o que depende de bibliotecas exclusivas do Node: PDF (`pdfkit`, `pdf-lib`), DOCX (`docxtemplater`, `docx`), LibreOffice, `sharp` e os conectores judiciais. Não tem estado de escritório: recebe dados prontos e devolve o resultado. As regras de negócio ficam no Laravel.

No Laravel, use `App\Core\Services\EngineClient`:

```php
$pdf  = app(EngineClient::class)->binary('/v1/reports/pdf', $options);        // corpo binário
$info = app(EngineClient::class)->json('/v1/documents/docx/inspect', [...]);  // JSON
```

## Convenções

- Porta 3300, rede interna do Compose (`http://engine:3300`). Autenticação por `Authorization: Bearer ${ENGINE_TOKEN}` em toda rota, exceto `GET /health`.
- Todas as rotas abaixo são `POST` com corpo JSON (limite de **64 MB**). Binários vão em **base64**, em campos com sufixo `Base64`.
- Sucesso: JSON, ou o binário com o `Content-Type` indicado (`application/pdf`, DOCX, `image/webp`).
- Erro: `{ "error": { "code": "...", "message": "...", "details": null | {...} } }` com o status HTTP correto. O `EngineClient` repassa `code`, `message`, `details` e o status como `AppError`.
- Mapas de primeiro nível (`values`, `parameters`, `options`, `context`, `data`) aceitam `[]` como objeto vazio, como o PHP os serializa. Dentro de `payload` de evidências, objeto vazio precisa ir como objeto (`new \stdClass`): faz diferença no hash.
- Datas em ISO 8601 (qualquer precisão). Campo opcional ausente ou `null` têm o mesmo efeito, salvo indicação.

| Status | `code` | Quando |
| --- | --- | --- |
| 400 | `INVALID_JSON` | Corpo que não é JSON |
| 401 | `UNAUTHENTICATED` | Token ausente ou incorreto |
| 404 | `NOT_FOUND` | Rota ou método inexistente |
| 405 | `METHOD_NOT_ALLOWED` | Método HTTP diferente de POST nas rotas `/v1/*` |
| 413 | `PAYLOAD_TOO_LARGE` | Corpo acima de 64 MB |
| 422 | `VALIDATION_ERROR` | Corpo inválido: `details.fieldErrors = [{ path, message }]` |
| 500 | `INTERNAL` | Falha inesperada |
| 503 | `DATABASE_BUSY` | Banco sem conexão disponível |

Os demais códigos são os do original (`AppError`), citados em cada rota. Erros de banco seguem o filtro de exceções do original: `P2025` → 404 `NOT_FOUND`, `P2002` → 409 `CONFLICT`, `P2003` → 409 `IN_USE`.

### `GET /health`

Sem token. `200 { "status": "ok", "service": "engine", "uptimeSeconds": 12 }`.

## Relatórios e cálculos

### `POST /v1/reports/pdf` → `application/pdf`

Corpo: `{ title, subtitle?, office?, blocks: Block[] }`, o mesmo de `Reports::buildPdf`.

```
Block = { kind: 'heading', text }
      | { kind: 'text', text, muted? }
      | { kind: 'fields', items: [rótulo, valor|null][] }
      | { kind: 'record', items: [rótulo, valor|null][] }
      | { kind: 'table', columns: [{ header, width, align?: 'left'|'right' }], rows: string[][] }
      | { kind: 'spacer' } | { kind: 'pageBreak' }
```

### `POST /v1/calculations/pdf` → `application/pdf`

Corpo: `{ sheet, user }`. `user` é o nome em "Gerado por". `sheet` é o `Sheet` de `packages/shared/src/calc/presentation/sheet.ts`:

```
{ title, description, headerLines: string[],
  columns: [{ key, label, numeric }],     // key: seq|description|date|value|updatedValue|interest|interestPeriod|penalty|total
  rows: [{ seq, isFuture, isPayment, cells: { <key>: string }, memo: string[] }],
  totals: { description?, value?, updatedValue?, interest?, penalty?, total? },
  summary: [{ label, sign: ''|'(+)'|'(−)', value, emphasis: 'normal'|'subtotal'|'total' }],
  vertical?: [...], notes: string[] }
```

## Documentos

| Rota | Corpo | Resposta | Erros |
| --- | --- | --- | --- |
| `POST /v1/documents/docx/inspect` | `{ fileBase64 }` | `{ variables: string[], custom: string[] }` | 422 `VALIDATION_ERROR` em `file` com a mensagem do original (arquivo ilegível ou variável inválida) |
| `POST /v1/documents/docx/fill` | `{ templateBase64, values: { nome: valor }, logo?: { base64, extension: 'png'\|'jpeg'\|'gif' } }` | DOCX (`application/vnd.openxmlformats-officedocument.wordprocessingml.document`) | 422 `INVALID_TEMPLATE` |
| `POST /v1/documents/docx/pdf` | `{ fileBase64 }` | `application/pdf` (LibreOffice) | 422 `INVALID_DOCUMENT`, `PDF_UNAVAILABLE`, `PDF_CONVERSION_FAILED`; 429 `RATE_LIMITED` (duas conversões em andamento) |
| `POST /v1/documents/capabilities` | `{}` | `{ pdf: boolean }` | |
| `POST /v1/documents/html/pdf` | `{ html, title }` (HTML já sanitizado) | `application/pdf` | |
| `POST /v1/documents/html/docx` | `{ html, title }` | DOCX | |
| `POST /v1/documents/piece` | `{ templateBase64?, values, logo?, markup, office: { name, city, dateLong, footer, signers } }`: peça do Assistente no timbrado do escritório | `{ docxBase64, warnings }` | 422 `INVALID_TEMPLATE` |

## PDFs simples

| Rota | Corpo | Resposta |
| --- | --- | --- |
| `POST /v1/pdf/efi-receipt` | `{ line, officeName, accountName }`; `line` = `{ sourceLabel, statusLabel, amount, dateOnly, date, occurredAt, direction: 'IN'\|'OUT', counterpartName, counterpartDoc, counterpartBank, description, endToEndId, txid, chargeId }` | `application/pdf` |
| `POST /v1/pdf/boletos` | `{ items: ({ id, pdfBase64 } \| { id, simulated: { payment: { id, value, dueDate, description? }, customer, line } })[] }`, na ordem do arquivo final | `{ pdfBase64, failed: string[] }`. 422 `BOLETO_UNAVAILABLE` sem nenhuma página |
| `POST /v1/pdf/split` | `{ pdfBase64, ranges: { from, to }[] }`, até 60 intervalos de páginas | `{ totalPages, segments: { from, to, pages, pdfBase64 }[] }` |

Em `/v1/pdf/boletos`, o Laravel consulta o provedor e baixa os PDFs; item que falhar ao baixar entra no `failed` do Laravel, e o que falhar ao ser lido volta no `failed` da resposta.

## Conectores judiciais

Código de `modules/search-api` rodando aqui, com o Prisma administrativo (`DATABASE_ADMIN_URL`) e a mesma chave e formato de criptografia (`v1:`). O esquema pertence ao Laravel (sem migrations). Sem credenciais, nenhuma fonte produz resultado fictício.

Todas as rotas aceitam `context`, usado no `Ctx` do original (`Ctx.tenantId()`, auditoria, limites):

```json
{ "context": { "tenantId": "...", "userId": "...", "requestId": "...", "ip": "...", "userAgent": "...", "platformRole": "SUPER_ADMIN" } }
```

`context.tenantId` é obrigatório em `/v1/court/provider/*` (cota do JUS.BR e consultas por escritório). Campos ausentes ficam ausentes no `Ctx`; um cron sem escritório não envia `tenantId`.

Tempo das chamadas: passe um `timeout` alto no `EngineClient` (busca por OAB e jobs podem levar vários minutos). Se o cliente desistir da conexão, as rotas de busca param no próximo ponto de checagem.

### `POST /v1/court/provider/<método>` (`RealCourtDataProvider`)

| Método | Corpo | Resposta |
| --- | --- | --- |
| `searchByCnj` | `{ context, cnj, courtCode?, options? }` | `{ result: CourtLawsuit \| null }` |
| `searchByOab` | `{ context, oabNumber, uf, courtCode?, since?, options?, stream? }` | `{ result: CourtLawsuit[], gaps: { incomplete, withoutParties } \| null }` |
| `fetchMovements` | `{ context, cnj, courtCode?, since?, options? }` | `{ result: CourtMovement[], snapshot: CourtLawsuit \| null }` |

`options` (`CourtSearchOptions`/`CourtCollectionOptions`, sem as funções): `idempotencyKey`, `selectedSource`, `modalityId`, `parameters`, `resumeSearchId`, `grade`, `automatic`. As funções do original foram trocadas assim:

- `assertActive`: `options.assertActive = { lawsuitMonitorId, attempt }` confere o `LawsuitMonitor` no banco a cada etapa e encerra com 409 `SEARCH_STOPPED`, como `assertSearchActive`.
- `onSnapshot`: a última capa volta em `snapshot`.
- `onResults` (lotes prontos de `searchByOab`): com `"stream": true`, a resposta é NDJSON (`application/x-ndjson`), uma linha por evento: `{"event":"results","lawsuits":[...]}`, e por último `{"event":"result","result":[...],"gaps":...}` ou `{"event":"error","error":{...}}`. Consumir com `Http::withOptions(['stream' => true])`. Sem `stream`, os lotes não são emitidos e o resultado completo vem no fim.
- `onGaps`: volta em `gaps`, só quando a busca por OAB terminou com algo de fora (fonte que falhou, prazo ou processo sem as duas partes).
- `onAccepted`: não é chamado pelo provedor real.

Erros relevantes do original: 422 `SEARCH_NOT_CONFIGURED`, `SEARCH_INVALID`, `SEARCH_SOURCE_UNAVAILABLE`, `JUSBR_QUOTA`; 429 `COURT_CAPACITY`, `RATE_LIMITED`; 502 `UPSTREAM_ERROR`.

### `POST /v1/court/publications/<método>`

| Método | Corpo | Resposta |
| --- | --- | --- |
| `fetchNew` | `{ context?, search: { id, kind, name, oabNumber, oabUf, scope, states, personKind? }, since? }` | `{ result: RawPublication[] }` |
| `oabPreview` | `{ oabNumber, uf, since, until, maxPages }` (datas `AAAA-MM-DD`) | `{ result: { publications, matters, complete, pagesRead } }`: só contagens, para a busca pública pela OAB, na prioridade baixa do limitador do DJEN |

A captura do DJEN roda pelo cron `searchApi.publications` (`POST /v1/court/jobs/searchApi.publications`, abaixo) e devolve
`{ result: { searches, added, synced, failed } }`. O aviso das publicações novas não vem na resposta: a captura grava, no
mesmo commit, `Publication.alertPending` e quem deve saber dela (`alertUserIds`), e o Laravel entrega a partir do banco,
mesmo que a rodada caia (`PublicationCaptureAlerts`). A comunicação que o DJEN devolve sem identificador ou data segue o
mesmo caminho: `PublicationSearch.unreadableKeys` guarda as já contadas e `unreadablePending`, quantas falta avisar.
A comunicação que o DJEN cancela depois de capturada (vista na releitura dos últimos 7 dias) não é excluída: ganha
`canceledAt` e `cancelReason` e volta à fila de avisos.
`synced` e `failed` são os ids das pesquisas lidas e das que falharam (pesquisa ocupada por outra captura, `BUSY`, não
entra em nenhuma): o Laravel grava `PublicationSearch.lastError`/`lastErrorAt` nas que falharam e limpa nas lidas
(`SearchApiJobs::capturePublications`). A falha não avança `lastSyncAt`, então o período é lido de novo na rodada
seguinte. Depois que as publicações e o `lastSyncAt` são gravados, uma falha no vínculo automático, no aviso da ilegível ou na
auditoria só vai ao log: a pesquisa conta como lida (`synced`), não como falha do DJEN. Na abrangência por estado (`ONE_STATE`, `MANY_STATES`), a consulta inclui os tribunais superiores
(`Court.kind = 'SUPERIOR'`, sem o STF, que não é consultado no DJEN) e os TRTs e TRFs que atendem o estado, mesmo com a sede em outro.

### `POST /v1/court/admin/<método>` (`SearchApiService`, painel API Buscas)

Corpo: `{ context, args: [...] }`, com os parâmetros do método do original, na mesma ordem. Resposta: `{ result: ... }`.

| Método | `args` |
| --- | --- |
| `availability`, `credentials`, `coverage`, `publicStatus`, `publicCoverage`, `egress`, `catalog`, `weeklyOabRerun`, `testCaptcha`, `clearCaptcha`, `dailyRun` | `[]` |
| `overview`, `board`, `captcha`, `trts` | `[period]` (`'24h'\|'7d'\|'30d'\|'all'`) |
| `detail` | `[slug, period]` |
| `events` | `[slug, page, limit]` |
| `captchaSolves` | `[page, limit]` |
| `saveCaptcha`, `saveTrts` | `[input]` |
| `saveCourt` | `[slug, input]` |
| `testCourt` | `[slug, grade?]` |
| `account` | `[slug, 'save'\|'delete'\|'test', input?]` |
| `source`, `testSource`, `removeSource`, `restart` | `[kind]` |
| `saveSource` | `[kind, input]` |
| `jobStatus` | `[id]`, de `dailyRun` |

`saveCaptcha`, `saveCourt`, `account` e `saveSource` validam `input` com os mesmos esquemas do `search-api.controller.ts`. `context.userId` é obrigatório nos métodos que auditam ou limitam por usuário (`saveCourt`, `testCourt`, `account`, `saveCaptcha`, `testCaptcha`, `saveSource`, `testSource`, `jobStatus`). `dailyRun` roda a lista diária em segundo plano, neste processo; o estado de `jobStatus` fica em memória.

### `POST /v1/court/documents/<método>`

Documentos dos andamentos no Projudi e no eproc. `ref` = `{ system: 'PROJUDI'|'EPROC', grade: 'G1'|'G2', digits, sequence }`.

| Método | Corpo | Resposta |
| --- | --- | --- |
| `list` | `{ ref }` | `{ items }` |
| `list-many` | `{ batch }`: o `ref` com `sequences` (até 100) no lugar de `sequence` | `{ items }` |
| `open` | `{ ref, id }` | O arquivo, com o nome em `X-Document-Name` |

Erro do tribunal sai como `COURT_<código>`: 404 sem o documento, 422 quando o tribunal não oferece e 503 nos demais.

### `POST /v1/court/jobs/<nome>` (crons `searchApi.*`)

Corpo: `{ context?, data? }`. Resposta: `{ result }`. Quem agenda é o Laravel, no fuso `America/Sao_Paulo`:

| Job | Cron | Efeito |
| --- | --- | --- |
| `searchApi.sessions` | `* * * * *` | Mantém as sessões do JUS.BR e dos tribunais |
| `searchApi.captcha.balance` | `0 */6 * * *` | Confere o saldo do provedor de CAPTCHA |
| `searchApi.dailyList` | `35 * * * *` | Lê a lista diária do CNJ |
| `searchApi.probes` | `0 4 * * 1` | Testa os conectores ativos |
| `searchApi.probes.retry` | `0 11,15 * * 1-5` | Testa de novo os que estão em vermelho no painel |
| `searchApi.metrics` | `15 3 * * *` | Grava métricas diárias |
| `searchApi.cleanup` | `30 3 * * *` | Limpa eventos antigos |
| `searchApi.publications` | `0 */2 * * *` | Captura publicações no DJEN e as põe na fila de avisos; devolve `synced` e `failed` (situação por pesquisa, gravada pelo Laravel) |

## Build e desenvolvimento

- Imagem: `infra/docker/engine.Dockerfile` (contexto na raiz de `orvya-php`). O lockfile é `package-lock.json`.
- `npm run build` (esbuild) gera `dist/main.js`; `@orvya/shared` entra no bundle a partir de `frontend/packages/shared`. `flat.json` é gerado de `frontend/packages/tokens` no build da imagem.
- Bibliotecas pesadas carregam na primeira chamada do seu grupo de rotas: `sharp`, como no original, e o Prisma só com `/v1/court/*`.
- `npm test` (vitest) e `npm run typecheck` rodam na imagem de build: `docker build --target build -f infra/docker/engine.Dockerfile -t orvya-engine-build .`.
- `src/` segue a organização de `apps/api/src` do original. Arquivos copiados sem alteração ficam nos mesmos caminhos; os demais estão descritos no topo de cada arquivo.
